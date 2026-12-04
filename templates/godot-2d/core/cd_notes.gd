extends CanvasLayer

var _box: PanelContainer
var _edit: LineEdit
var _pending_shot: Image


func _ready() -> void:
	layer = 101
	process_mode = Node.PROCESS_MODE_ALWAYS
	add_to_group("studio_tool")
	if OS.has_feature("studio_release") or not bool(ProjectSettings.get_setting("studio/cd_notes", true)):
		set_process_unhandled_input(false)
		return
	StudioKeys.ensure_action(&"studio_note", "studio.key.note")
	_box = PanelContainer.new()
	_box.visible = false
	_box.anchor_left = 0.1
	_box.anchor_right = 0.9
	_box.anchor_top = 0.85
	_box.anchor_bottom = 0.95
	add_child(_box)
	var row := HBoxContainer.new()
	_box.add_child(row)
	var label := Label.new()
	label.text = "CD 메모 (Enter 저장, Esc 취소)"
	row.add_child(label)
	_edit = LineEdit.new()
	_edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_edit.text_submitted.connect(_save)
	row.add_child(_edit)


func _unhandled_input(event: InputEvent) -> void:
	if _box.visible and event.is_action_pressed(&"ui_cancel"):
		_close()
		get_viewport().set_input_as_handled()
	elif not _box.visible and event.is_action_pressed(&"studio_note"):
		get_viewport().set_input_as_handled()
		_open()


func _open() -> void:
	await RenderingServer.frame_post_draw
	_pending_shot = get_viewport().get_texture().get_image()
	get_tree().paused = true
	_box.visible = true
	_edit.text = ""
	_edit.grab_focus()


func _close() -> void:
	_box.visible = false
	get_tree().paused = false


func notes_dir() -> String:
	if OS.has_feature("template"):
		return "user://cd-notes"
	var rel := str(ProjectSettings.get_setting("studio/notes_dir", ""))
	if rel == "":
		return "user://cd-notes"
	return ProjectSettings.globalize_path("res://").path_join(rel).simplify_path()


func _save(text: String) -> void:
	var stamp := Time.get_datetime_string_from_system().replace(":", "").replace("-", "").replace("T", "-")
	var dir := notes_dir().path_join(stamp)
	DirAccess.make_dir_recursive_absolute(dir)
	if _pending_shot:
		_pending_shot.save_png(dir.path_join("shot.png"))
	var scene := get_tree().current_scene
	var state := {
		"time": Time.get_datetime_string_from_system(),
		"scene": scene.scene_file_path if scene else "",
		"probe": StudioProbe.snapshot(),
		"data": StudioData.snapshot(),
		"data_dir": StudioData.data_dir,
	}
	var f := FileAccess.open(dir.path_join("state.json"), FileAccess.WRITE)
	if f:
		f.store_string(JSON.stringify(state, "  "))
	var m := FileAccess.open(dir.path_join("memo.md"), FileAccess.WRITE)
	if m:
		m.store_string(text + "\n")
	_close()
