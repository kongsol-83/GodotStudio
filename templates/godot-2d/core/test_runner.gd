extends SceneTree

const TEST_DIR := "res://tests"
const PARSE_SKIP := ["res://addons", "res://.godot"]


class TestContext extends RefCounted:
	var tree: SceneTree
	var failures: PackedStringArray = []
	var _mounted: Array[Node] = []

	func _init(scene_tree: SceneTree) -> void:
		tree = scene_tree

	func ok(cond: bool, msg: String = "assertion failed") -> void:
		if not cond:
			failures.append(msg)

	func eq(actual: Variant, expected: Variant, msg: String = "") -> void:
		if actual != expected:
			var label := msg if msg != "" else "expected equal"
			failures.append("%s (got %s, expected %s)" % [label, str(actual), str(expected)])

	func ne(actual: Variant, unexpected: Variant, msg: String = "") -> void:
		if actual == unexpected:
			var label := msg if msg != "" else "expected not equal"
			failures.append("%s (got %s)" % [label, str(actual)])

	func approx(actual: float, expected: float, eps: float = 0.01, msg: String = "") -> void:
		if absf(actual - expected) > eps:
			var label := msg if msg != "" else "expected approx"
			failures.append("%s (got %s, expected %s +- %s)" % [label, str(actual), str(expected), str(eps)])

	func fail(msg: String) -> void:
		failures.append(msg)

	func mount(node: Node) -> Node:
		tree.root.add_child(node)
		_mounted.append(node)
		return node

	func frames(count: int = 1) -> void:
		var saved_fps := Engine.max_fps
		Engine.max_fps = 0
		for _i in maxi(1, count):
			await tree.process_frame
		if Engine.max_fps == 0:
			Engine.max_fps = saved_fps

	func physics_frames(count: int = 1) -> void:
		var saved_fps := Engine.max_fps
		Engine.max_fps = 0
		for _i in maxi(1, count):
			await tree.physics_frame
		if Engine.max_fps == 0:
			Engine.max_fps = saved_fps

	func cleanup() -> void:
		var had_nodes := false
		for n in _mounted:
			if is_instance_valid(n):
				n.queue_free()
				had_nodes = true
		_mounted.clear()
		Engine.max_fps = 0
		if had_nodes:
			await tree.process_frame
			await tree.process_frame


func _initialize() -> void:
	_run_all.call_deferred()


func _suppress_boot_drive(sd: Node) -> void:
	if sd != null and sd.has_method(&"has") and bool(sd.call(&"has", "studio.boot_drive.step_frames")):
		sd.call(&"override", "studio.boot_drive.step_frames", 0)


func _reset_runtime_state(sd: Node) -> void:
	var save_node := root.get_node_or_null("Save")
	if save_node != null and save_node.get(&"_memory") is Dictionary:
		save_node.set(&"_memory", {})
	var state_node := root.get_node_or_null("State")
	if state_node != null and state_node.has_method(&"reset"):
		state_node.call(&"reset")
	if sd != null and sd.has_method(&"reload_all"):
		sd.call(&"reload_all")
	_suppress_boot_drive(sd)
	Engine.max_fps = 0


func _run_all() -> void:
	var start_ms := Time.get_ticks_msec()
	Engine.max_fps = 0
	await process_frame
	var filter := ""
	var do_parse := false
	var boot_frames := 0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--filter="):
			filter = a.substr("--filter=".length())
		elif a == "--parse":
			do_parse = true
		elif a.begins_with("--boot-frames="):
			boot_frames = maxi(0, int(a.substr("--boot-frames=".length())))

	var sd := root.get_node_or_null("StudioData")
	_suppress_boot_drive(sd)

	var parse_failed := 0
	if do_parse:
		parse_failed = _run_parse_all()

	var boot_ok := true
	if boot_frames > 0:
		boot_ok = await _run_boot_check(boot_frames, sd)
		_reset_runtime_state(sd)

	var files := _collect_tests(TEST_DIR)
	var passed := 0
	var failed := 0
	var results := []

	for path in files:
		if filter != "" and not path.contains(filter) and not FileAccess.get_file_as_string(path).contains(filter):
			continue
		var script: Script = load(path)
		if script == null or not script.can_instantiate():
			failed += 1
			var err := "cannot load test script"
			print("STUDIO_TEST_FAIL ", path, " :: ", err)
			results.append({"file": path, "name": "<load>", "ok": false, "errors": [err]})
			continue
		var methods: Array[String] = []
		for m in script.get_script_method_list():
			var mname: String = str(m.get("name", ""))
			if mname.begins_with("test_"):
				if filter == "" or mname.contains(filter) or path.contains(filter):
					methods.append(mname)
		if methods.is_empty():
			continue
		methods.sort()
		var instance: Object = script.new()
		for mname in methods:
			Engine.max_fps = 0
			var ctx := TestContext.new(self)
			await instance.call(mname, ctx)
			await ctx.cleanup()
			if ctx.failures.is_empty():
				passed += 1
				print("STUDIO_TEST_PASS ", path, "::", mname)
				results.append({"file": path, "name": mname, "ok": true, "errors": []})
			else:
				failed += 1
				print("STUDIO_TEST_FAIL ", path, "::", mname, " :: ", "; ".join(ctx.failures))
				results.append({"file": path, "name": mname, "ok": false, "errors": Array(ctx.failures)})
		if instance.has_method(&"teardown_suite"):
			await instance.call(&"teardown_suite")
			Engine.max_fps = 0
			await process_frame
			await process_frame
		if instance is Node:
			(instance as Node).free()
		Engine.max_fps = 0

	var duration_ms := Time.get_ticks_msec() - start_ms
	print("STUDIO_TEST_SUMMARY ", JSON.stringify({
		"files": files.size(),
		"passed": passed,
		"failed": failed,
		"duration_ms": duration_ms,
		"results": results,
	}))
	quit(1 if (failed > 0 or parse_failed > 0 or not boot_ok) else 0)


func _run_parse_all() -> int:
	var self_path: String = get_script().resource_path
	var failed := 0
	var files := _collect_gd("res://")
	for path in files:
		if path == self_path:
			continue
		var script: Script = load(path)
		if script == null or not script.can_instantiate():
			print("STUDIO_PARSE_FAIL ", path)
			failed += 1
	print("STUDIO_PARSE_DONE ", files.size(), " ", failed)
	return failed


func _run_boot_check(frame_count: int, sd: Node) -> bool:
	Engine.max_fps = 0
	var main_path := str(ProjectSettings.get_setting("application/run/main_scene", ""))
	var ok := false
	if not main_path.is_empty():
		var err := change_scene_to_file(main_path)
		if err != OK:
			print("STUDIO_BOOT_DONE 0 0")
			return false
		# main.gd 의 지연 change_scene_to_packed 전환까지 포함해 frame_count+2 프레임 검증
		for _i in frame_count + 2:
			Engine.max_fps = 0
			await process_frame
		ok = is_instance_valid(current_scene)
		unload_current_scene()
		Engine.max_fps = 0
		await process_frame
		await process_frame
		print("STUDIO_BOOT_DONE ", frame_count, " ", 1 if ok else 0)
		return ok

	var packed: PackedScene = null
	if sd != null and sd.has_method(&"has") and bool(sd.call(&"has", "game.first_scene")):
		var first := str(sd.call(&"get_string", "game.first_scene"))
		if not first.is_empty():
			packed = sd.call(&"scene", first) as PackedScene
	if packed == null:
		print("STUDIO_BOOT_DONE 0 0")
		return false
	var inst := packed.instantiate()
	if inst == null:
		print("STUDIO_BOOT_DONE 0 0")
		return false
	root.add_child(inst)
	for _i in frame_count:
		Engine.max_fps = 0
		await process_frame
	ok = is_instance_valid(inst)
	if ok:
		inst.queue_free()
		Engine.max_fps = 0
		await process_frame
		await process_frame
	print("STUDIO_BOOT_DONE ", frame_count, " ", 1 if ok else 0)
	return ok


func _collect_gd(dir: String) -> PackedStringArray:
	var out: PackedStringArray = []
	if dir in PARSE_SKIP:
		return out
	var d := DirAccess.open(dir)
	if d == null:
		return out
	var files := Array(d.get_files())
	files.sort()
	for f in files:
		if str(f).ends_with(".gd"):
			out.append(dir.path_join(str(f)))
	var dirs := Array(d.get_directories())
	dirs.sort()
	for sub in dirs:
		out.append_array(_collect_gd(dir.path_join(str(sub))))
	return out


func _collect_tests(dir: String) -> PackedStringArray:
	var out: PackedStringArray = []
	var d := DirAccess.open(dir)
	if d == null:
		return out
	var files := Array(d.get_files())
	files.sort()
	for f in files:
		var fname := str(f)
		if fname.begins_with("test_") and fname.ends_with(".gd"):
			out.append(dir.path_join(fname))
	var dirs := Array(d.get_directories())
	dirs.sort()
	for sub in dirs:
		out.append_array(_collect_tests(dir.path_join(str(sub))))
	return out
