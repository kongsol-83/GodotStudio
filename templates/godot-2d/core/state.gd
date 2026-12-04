extends Node

signal changed(key: StringName, value: Variant)

var values := {}


func get_value(key: StringName, default: Variant = null) -> Variant:
	return values.get(key, default)


func set_value(key: StringName, value: Variant) -> void:
	if values.get(key) == value:
		return
	values[key] = value
	changed.emit(key, value)


func reset() -> void:
	values.clear()
