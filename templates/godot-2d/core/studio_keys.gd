class_name StudioKeys
extends RefCounted


static func ensure_action(action: StringName, data_key: String) -> void:
	if InputMap.has_action(action):
		return
	InputMap.add_action(action)
	var label := StudioData.get_string(data_key) if StudioData.has(data_key) else ""
	var code := OS.find_keycode_from_string(label)
	if code == KEY_NONE:
		return
	var ev := InputEventKey.new()
	ev.physical_keycode = code
	InputMap.action_add_event(action, ev)
