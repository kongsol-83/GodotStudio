extends Node


func _path() -> String:
	return str(ProjectSettings.get_setting("studio/save_path", "user://save.json"))


func store(data: Dictionary) -> bool:
	var f := FileAccess.open(_path(), FileAccess.WRITE)
	if f == null:
		return false
	f.store_string(JSON.stringify(data))
	return true


func restore() -> Dictionary:
	if not FileAccess.file_exists(_path()):
		return {}
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(_path()))
	return parsed if parsed is Dictionary else {}
