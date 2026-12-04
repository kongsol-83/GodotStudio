extends Node

var args := {}
var _getters := {}


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--") and "=" in a:
			var parts := a.substr(2).split("=", true, 1)
			args[parts[0]] = parts[1]
	if args.has("seed"):
		Rng.reseed(int(args.seed))
	if args.has("studio-dump"):
		_dump.call_deferred(str(args["studio-dump"]))
	if args.has("capture"):
		_capture.call_deferred(str(args.capture))


func expose(key: String, getter: Callable) -> void:
	_getters[key] = getter


func probe(key: String) -> Variant:
	var g: Variant = _getters.get(key)
	if g == null or not (g as Callable).is_valid():
		return null
	return (g as Callable).call()


func keys() -> PackedStringArray:
	var out: PackedStringArray = []
	for k in _getters:
		out.append(k)
	out.sort()
	return out


func snapshot() -> Dictionary:
	var out := {}
	for k in keys():
		var v: Variant = probe(k)
		out[k] = v if typeof(v) in [TYPE_NIL, TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_STRING] else str(v)
	return out


func _capture(out_dir: String) -> void:
	if DisplayServer.get_name() == "headless":
		push_error("헤드리스에서는 캡처하지 못합니다")
		get_tree().quit(1)
		return
	DirAccess.make_dir_recursive_absolute(out_dir)
	await get_tree().process_frame
	await get_tree().process_frame
	var scene_id := str(args.get("capture_scene", ""))
	if scene_id != "":
		var packed := StudioData.scene(scene_id)
		if packed == null:
			push_error("씬을 찾을 수 없습니다: %s" % scene_id)
			get_tree().quit(1)
			return
		get_tree().change_scene_to_packed(packed)
		await get_tree().process_frame
		await get_tree().process_frame
	var done := 0
	for f in str(args.get("capture_frames", "60")).split(",", false):
		var target := int(f)
		for i in maxi(0, target - done):
			await get_tree().process_frame
		done = target
		await RenderingServer.frame_post_draw
		get_viewport().get_texture().get_image().save_png(out_dir.path_join("frame_%d.png" % target))
	get_tree().quit(0)


func _dump(path: String) -> void:
	for i in 10:
		await get_tree().process_frame
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f:
		f.store_string(JSON.stringify({"data_dir": StudioData.data_dir, "data": StudioData.snapshot(), "warnings": Array(StudioData.warnings)}, "  "))
		f.close()
	get_tree().quit(0)
