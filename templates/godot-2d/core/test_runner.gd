extends SceneTree

const TEST_DIR := "res://tests"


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
		for _i in maxi(1, count):
			await tree.process_frame

	func physics_frames(count: int = 1) -> void:
		for _i in maxi(1, count):
			await tree.physics_frame

	func cleanup() -> void:
		for n in _mounted:
			if is_instance_valid(n):
				if n.get_parent() != null:
					n.get_parent().remove_child(n)
				n.free()
		_mounted.clear()


func _initialize() -> void:
	_run_all.call_deferred()


func _run_all() -> void:
	await process_frame
	var filter := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--filter="):
			filter = a.substr("--filter=".length())

	var files := _collect(TEST_DIR)
	var passed := 0
	var failed := 0
	var results := []

	for path in files:
		var script: Script = load(path)
		if script == null or not script.can_instantiate():
			failed += 1
			var err := "cannot load test script"
			print("STUDIO_TEST_FAIL ", path, " :: ", err)
			results.append({"file": path, "name": "<load>", "ok": false, "errors": [err]})
			continue
		var instance: Object = script.new()
		var methods: Array[String] = []
		for m in script.get_script_method_list():
			var mname: String = str(m.get("name", ""))
			if mname.begins_with("test_"):
				if filter == "" or mname.contains(filter) or path.contains(filter):
					methods.append(mname)
		methods.sort()
		for mname in methods:
			var ctx := TestContext.new(self)
			await instance.call(mname, ctx)
			ctx.cleanup()
			if ctx.failures.is_empty():
				passed += 1
				print("STUDIO_TEST_PASS ", path, "::", mname)
				results.append({"file": path, "name": mname, "ok": true, "errors": []})
			else:
				failed += 1
				print("STUDIO_TEST_FAIL ", path, "::", mname, " :: ", "; ".join(ctx.failures))
				results.append({"file": path, "name": mname, "ok": false, "errors": Array(ctx.failures)})
		if instance is Node:
			(instance as Node).free()

	print("STUDIO_TEST_SUMMARY ", JSON.stringify({"files": files.size(), "passed": passed, "failed": failed, "results": results}))
	quit(1 if failed > 0 else 0)


func _collect(dir: String) -> PackedStringArray:
	var out: PackedStringArray = []
	var d := DirAccess.open(dir)
	if d == null:
		return out
	var files := Array(d.get_files())
	files.sort()
	for f in files:
		if f.begins_with("test_") and f.ends_with(".gd"):
			out.append(dir.path_join(f))
	var dirs := Array(d.get_directories())
	dirs.sort()
	for sub in dirs:
		out.append_array(_collect(dir.path_join(sub)))
	return out
