extends SceneTree

const SKIP := ["res://addons", "res://.godot"]


func _initialize() -> void:
	var self_path: String = get_script().resource_path
	var failed := 0
	var files := _collect("res://")
	for path in files:
		if path == self_path:
			continue
		var script: Script = load(path)
		if script == null or not script.can_instantiate():
			print("STUDIO_PARSE_FAIL ", path)
			failed += 1
	print("STUDIO_PARSE_DONE ", files.size(), " ", failed)
	quit(1 if failed > 0 else 0)


func _collect(dir: String) -> PackedStringArray:
	var out: PackedStringArray = []
	if dir in SKIP:
		return out
	var d := DirAccess.open(dir)
	if d == null:
		return out
	for f in d.get_files():
		if f.ends_with(".gd"):
			out.append(dir.path_join(f))
	for sub in d.get_directories():
		out.append_array(_collect(dir.path_join(sub)))
	return out
