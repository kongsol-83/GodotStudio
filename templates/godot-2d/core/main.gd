extends Node


func _ready() -> void:
	var first := StudioData.get_string("game.first_scene")
	var packed := StudioData.scene(first)
	if packed:
		get_tree().change_scene_to_packed.call_deferred(packed)
