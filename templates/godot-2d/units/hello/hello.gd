extends Node2D

@onready var _title: Label = %Title
@onready var _background: ColorRect = %Background


func _ready() -> void:
	StudioData.changed.connect(func(_k): _apply())
	_apply()


func _apply() -> void:
	_background.color = StudioData.color("ui.color.background")
	_background.size = get_viewport_rect().size
	_title.text = StudioData.text("hello.title")
	_title.add_theme_font_size_override("font_size", StudioData.integer("ui.font.title"))
	_title.add_theme_color_override("font_color", StudioData.color("ui.color.text"))
	_title.position = Vector2.ONE * StudioData.num("ui.margin")
