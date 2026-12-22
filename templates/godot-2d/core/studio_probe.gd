extends Node

var args := {}
var _getters := {}
var _commands := {}
var _cmd_path := ""
var _ack_path := ""
var _shot_path := ""
var _last_cmd_id := ""
var _cmd_poll_left := 0.0
var _cmd_poll_interval := 0.15


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--") and "=" in a:
			var parts := a.substr(2).split("=", true, 1)
			args[parts[0]] = parts[1]
	if args.has("seed"):
		Rng.reseed(int(args.seed))
	_init_command_bridge()
	if args.has("studio-dump"):
		_dump.call_deferred(str(args["studio-dump"]))
	if args.has("capture"):
		_capture.call_deferred(str(args.capture))


func _init_command_bridge() -> void:
	expose_command("ping", func(_p: Dictionary) -> Dictionary:
		return {"ok": true, "commands": Array(command_names()), "snapshot": snapshot()}
	)
	expose_command("reload_assets", func(p: Dictionary) -> Dictionary:
		var ids: PackedStringArray = []
		var raw: Variant = p.get("assets", [])
		if raw is Array:
			for x in raw:
				ids.append(str(x))
		var reloaded := StudioData.reload_assets(ids)
		return {"ok": true, "reloaded": Array(reloaded)}
	)
	if not StudioData.hot_reload or OS.has_feature("studio_release"):
		return
	var root := StudioData.studio_root_dir()
	if root == "":
		return
	_cmd_path = root.path_join("art-studio-cmd.json")
	_ack_path = root.path_join("art-studio-ack.json")
	_shot_path = root.path_join("art-studio-shot.png")
	if FileAccess.file_exists(_cmd_path):
		var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(_cmd_path))
		if parsed is Dictionary:
			_last_cmd_id = str((parsed as Dictionary).get("id", ""))


func _process(delta: float) -> void:
	if _cmd_path == "" or not StudioData.hot_reload or DisplayServer.get_name() == "headless":
		return
	_cmd_poll_left -= delta
	if _cmd_poll_left > 0.0:
		return
	_cmd_poll_left = _cmd_poll_interval
	if not FileAccess.file_exists(_cmd_path):
		return
	var raw := FileAccess.get_file_as_string(_cmd_path)
	if raw.is_empty():
		return
	var parsed: Variant = JSON.parse_string(raw)
	if not (parsed is Dictionary):
		return
	var req := parsed as Dictionary
	var cid := str(req.get("id", ""))
	if cid == "" or cid == _last_cmd_id:
		return
	_last_cmd_id = cid
	var cmd := str(req.get("cmd", ""))
	var params: Dictionary = req.get("args", {}) if req.get("args", {}) is Dictionary else {}
	if cmd == "screenshot":
		_handle_screenshot.call_deferred(cid)
		return
	var res := run_command(cmd, params)
	res["id"] = cid
	res["cmd"] = cmd
	res["commands"] = Array(command_names())
	res["snapshot"] = snapshot()
	_write_ack(res)


func _handle_screenshot(cid: String) -> void:
	await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	var ok := false
	if img != null and not img.is_empty():
		ok = img.save_png(_shot_path) == OK
	_write_ack({
		"id": cid,
		"cmd": "screenshot",
		"ok": ok,
		"file": _shot_path,
		"commands": Array(command_names()),
		"snapshot": snapshot(),
	})


func _write_ack(payload: Dictionary) -> void:
	if _ack_path == "":
		return
	var f := FileAccess.open(_ack_path, FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(payload, "  "))
		f.close()


func expose(key: String, getter: Callable) -> void:
	_getters[key] = getter


func expose_command(cmd_name: String, handler: Callable) -> void:
	_commands[cmd_name] = handler


func command_names() -> PackedStringArray:
	var out: PackedStringArray = []
	for k in _commands:
		out.append(str(k))
	out.append("screenshot")
	out.sort()
	return out


func run_command(cmd_name: String, params: Dictionary = {}) -> Dictionary:
	var h: Variant = _commands.get(cmd_name)
	if h == null or not (h as Callable).is_valid():
		return {"ok": false, "error": "알 수 없는 명령: %s" % cmd_name}
	var out: Variant = (h as Callable).call(params)
	if out is Dictionary:
		return out as Dictionary
	return {"ok": true, "value": out}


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
