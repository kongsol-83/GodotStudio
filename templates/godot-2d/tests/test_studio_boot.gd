extends RefCounted


func test_autoloads_and_data_ready(t) -> void:
	var data: Node = t.tree.root.get_node_or_null("StudioData")
	var probe: Node = t.tree.root.get_node_or_null("StudioProbe")
	var rng: Node = t.tree.root.get_node_or_null("Rng")
	var bus: Node = t.tree.root.get_node_or_null("Bus")
	t.ok(data != null, "StudioData autoload must exist")
	t.ok(probe != null, "StudioProbe autoload must exist")
	t.ok(rng != null, "Rng autoload must exist")
	t.ok(bus != null, "Bus autoload must exist")
	if data != null:
		t.ok(data.warnings.is_empty(), "StudioData should load without warnings: %s" % str(data.warnings))


func test_rng_is_deterministic(t) -> void:
	var rng: Node = t.tree.root.get_node_or_null("Rng")
	t.ok(rng != null, "Rng autoload must exist")
	if rng == null:
		return
	rng.reseed(42)
	var a := [rng.range_int(0, 10000), rng.range_int(0, 10000), rng.next_float()]
	rng.reseed(42)
	var b := [rng.range_int(0, 10000), rng.range_int(0, 10000), rng.next_float()]
	t.eq(a, b, "same seed should produce identical sequence")
