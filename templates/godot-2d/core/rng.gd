extends Node

var seed_value := 0
var _rng := RandomNumberGenerator.new()


func _ready() -> void:
	if seed_value == 0:
		_rng.randomize()
		seed_value = _rng.seed


func reseed(value: int) -> void:
	seed_value = value
	_rng.seed = value


func next_float() -> float:
	return _rng.randf()


func range_float(from: float, to: float) -> float:
	return _rng.randf_range(from, to)


func range_int(from: int, to: int) -> int:
	return _rng.randi_range(from, to)


func pick(items: Array) -> Variant:
	return items[_rng.randi_range(0, items.size() - 1)] if not items.is_empty() else null
