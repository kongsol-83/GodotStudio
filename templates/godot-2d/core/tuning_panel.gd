extends CanvasLayer

var _panel: PanelContainer
var _list: VBoxContainer
var _warnings: Label
var _rows := {}
var _building := false


func _ready() -> void:
	layer = 100
	process_mode = Node.PROCESS_MODE_ALWAYS
	add_to_group("studio_tool")
	if OS.has_feature("studio_release") or not bool(ProjectSettings.get_setting("studio/tuning_panel", true)):
		set_process_unhandled_input(false)
		return
	StudioKeys.ensure_action(&"studio_tuning", "studio.key.tuning")
	_panel = PanelContainer.new()
	_panel.visible = false
	_panel.anchor_left = 0.6
	_panel.anchor_right = 1.0
	_panel.anchor_bottom = 1.0
	add_child(_panel)
	var scroll := ScrollContainer.new()
	_panel.add_child(scroll)
	var box := VBoxContainer.new()
	box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(box)
	var title := Label.new()
	title.text = "튜닝 (값을 바꾸면 CSV 에 바로 저장됩니다)"
	box.add_child(title)
	_warnings = Label.new()
	_warnings.autowrap_mode = TextServer.AUTOWRAP_WORD
	_warnings.modulate = Color.ORANGE
	box.add_child(_warnings)
	_list = VBoxContainer.new()
	_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	box.add_child(_list)
	StudioData.changed.connect(_on_changed)
	StudioData.warned.connect(func(_m): _refresh_warnings())


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed(&"studio_tuning"):
		_panel.visible = not _panel.visible
		if _panel.visible:
			_build()
		get_viewport().set_input_as_handled()


func _refresh_warnings() -> void:
	var recent := StudioData.warnings.slice(maxi(0, StudioData.warnings.size() - 5))
	_warnings.text = "\n".join(recent)
	_warnings.visible = not recent.is_empty()


func _on_changed(keys: PackedStringArray) -> void:
	if not _panel.visible or _building:
		return
	for k in keys:
		if _rows.has(k):
			_set_control_value(_rows[k], StudioData.value(k))


func _build() -> void:
	_building = true
	for c in _list.get_children():
		c.queue_free()
	_rows.clear()
	for table in StudioData.table_names():
		if StudioData.table_kind(table) != "values" or table == "studio":
			continue
		var header := Label.new()
		header.text = "[%s]" % table
		_list.add_child(header)
		for key in StudioData.keys_in(table):
			_list.add_child(_make_row(key))
	_refresh_warnings()
	_building = false


func _make_row(key: String) -> Control:
	var meta := StudioData.meta(key)
	var row := HBoxContainer.new()
	var label := Label.new()
	label.text = key
	label.tooltip_text = str(meta.get("desc", ""))
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	label.clip_text = true
	row.add_child(label)
	var control: Control
	match str(meta.get("type", "string")):
		"int", "float":
			var spin := SpinBox.new()
			spin.min_value = float(meta.min) if meta.min != "" else -1e9
			spin.max_value = float(meta.max) if meta.max != "" else 1e9
			spin.step = float(meta.step) if meta.step != "" else (1.0 if meta.type == "int" else 0.01)
			spin.value = StudioData.num(key)
			spin.value_changed.connect(func(v): if not _building: StudioData.set_value(key, int(v) if meta.type == "int" else v))
			control = spin
		"bool":
			var check := CheckBox.new()
			check.button_pressed = StudioData.flag(key)
			check.toggled.connect(func(v): if not _building: StudioData.set_value(key, v))
			control = check
		"color":
			var picker := ColorPickerButton.new()
			picker.color = StudioData.color(key)
			picker.custom_minimum_size.x = 64
			picker.color_changed.connect(func(v): if not _building: StudioData.set_value(key, v))
			control = picker
		_:
			var edit := LineEdit.new()
			edit.text = StudioData.get_string(key)
			edit.custom_minimum_size.x = 160
			edit.text_submitted.connect(func(v): StudioData.set_value(key, v))
			control = edit
	row.add_child(control)
	_rows[key] = control
	return row


func _set_control_value(control: Control, v: Variant) -> void:
	_building = true
	if control is SpinBox:
		control.value = float(v)
	elif control is CheckBox:
		control.button_pressed = bool(v)
	elif control is ColorPickerButton:
		control.color = v
	elif control is LineEdit:
		control.text = str(v)
	_building = false
