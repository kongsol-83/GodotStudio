@tool
class_name ShapeSprite
extends Node2D

@export var asset_id := ""
@export_enum("circle", "rect", "triangle") var shape := "circle"
@export var size_key := ""
@export var color_key := ""


func _ready() -> void:
	if not Engine.is_editor_hint():
		StudioData.changed.connect(func(_k): queue_redraw())
	queue_redraw()


func shape_size() -> float:
	if Engine.is_editor_hint() or size_key == "" or not StudioData.has(size_key):
		return 32.0
	return StudioData.num(size_key)


func shape_color() -> Color:
	if Engine.is_editor_hint() or color_key == "" or not StudioData.has(color_key):
		return Color.WHITE
	return StudioData.color(color_key)


func _draw() -> void:
	var s := shape_size()
	var tex: Texture2D = null
	if not Engine.is_editor_hint() and asset_id != "":
		tex = StudioData.asset(asset_id) as Texture2D
	if tex:
		draw_texture_rect(tex, Rect2(Vector2(-s, -s) / 2.0, Vector2(s, s)), false)
		return
	var c := shape_color()
	match shape:
		"rect":
			draw_rect(Rect2(Vector2(-s, -s) / 2.0, Vector2(s, s)), c)
		"triangle":
			var h := s / 2.0
			draw_colored_polygon(PackedVector2Array([Vector2(0, -h), Vector2(h, h), Vector2(-h, h)]), c)
		_:
			draw_circle(Vector2.ZERO, s / 2.0, c)
