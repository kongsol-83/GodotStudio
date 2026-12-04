extends Node

signal event(event_name: StringName, payload: Dictionary)


func emit_event(event_name: StringName, payload: Dictionary = {}) -> void:
	event.emit(event_name, payload)
