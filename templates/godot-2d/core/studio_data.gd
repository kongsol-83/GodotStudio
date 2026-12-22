extends Node

signal changed(keys: PackedStringArray)
signal assets_reloaded(asset_ids: PackedStringArray)
signal warned(message: String)

const VALUE_COLUMNS := ["key", "value", "type", "min", "max", "step", "desc"]
const BOM := "\ufeff"

var data_dir := ""
var locale := "ko"
var hot_reload := true
var warnings: PackedStringArray = []

var _values := {}
var _meta := {}
var _tables := {}
var _mtimes := {}
var _live_textures := {}
var _art_reload_path := ""
var _art_reload_mtime := -1
var _art_override_dir := ""
var _poll_left := 0.0
var _poll_interval := 0.5


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	data_dir = _resolve_dir()
	locale = str(ProjectSettings.get_setting("studio/locale", "ko"))
	hot_reload = bool(ProjectSettings.get_setting("studio/hot_reload", true)) and not OS.has_feature("studio_release")
	_init_art_hot_reload()
	reload_all()
	if has("studio.hot_reload_interval"):
		_poll_interval = num("studio.hot_reload_interval")


func _init_art_hot_reload() -> void:
	if not hot_reload:
		return
	var studio_dir := studio_root_dir()
	if studio_dir != "":
		_art_reload_path = studio_dir.path_join("art-reload.json")
		if FileAccess.file_exists(_art_reload_path):
			_art_reload_mtime = FileAccess.get_modified_time(_art_reload_path)
	if OS.has_feature("template"):
		var beside := OS.get_executable_path().get_base_dir().path_join("art-override")
		if DirAccess.dir_exists_absolute(beside):
			_art_override_dir = beside


func studio_root_dir() -> String:
	if OS.has_feature("template"):
		var beside := OS.get_executable_path().get_base_dir().path_join(".studio")
		if DirAccess.dir_exists_absolute(beside):
			return beside
		return OS.get_executable_path().get_base_dir()
	return ProjectSettings.globalize_path("res://").path_join("../.studio").simplify_path()


func _resolve_dir() -> String:
	if OS.has_feature("template") and bool(ProjectSettings.get_setting("studio/external_data", true)):
		var beside := OS.get_executable_path().get_base_dir().path_join("data")
		if DirAccess.dir_exists_absolute(beside):
			return beside
	return str(ProjectSettings.get_setting("studio/data_dir"))


func _process(delta: float) -> void:
	if not hot_reload:
		return
	_poll_left -= delta
	if _poll_left > 0.0:
		return
	_poll_left = _poll_interval
	_poll_art_reload()
	for file in _list_tables():
		if FileAccess.get_modified_time(file) != int(_mtimes.get(file, -1)):
			reload_all()
			return


func _poll_art_reload() -> void:
	if _art_reload_path == "" or not FileAccess.file_exists(_art_reload_path):
		return
	var mt := FileAccess.get_modified_time(_art_reload_path)
	if mt == _art_reload_mtime:
		return
	_art_reload_mtime = mt
	var raw := FileAccess.get_file_as_string(_art_reload_path)
	var parsed: Variant = JSON.parse_string(raw)
	var ids: PackedStringArray = []
	if parsed is Dictionary:
		var list: Variant = (parsed as Dictionary).get("assets", [])
		if list is Array:
			for item in list:
				var s := str(item).strip_edges()
				if s != "":
					ids.append(s)
	reload_assets(ids)


func _list_tables() -> PackedStringArray:
	var out: PackedStringArray = []
	var dir := DirAccess.open(data_dir)
	if dir == null:
		return out
	for f in dir.get_files():
		if f.ends_with(".csv") and not f.ends_with(".schema.csv"):
			out.append(data_dir.path_join(f))
	out.sort()
	return out


func reload_all() -> void:
	var before := _values.duplicate()
	var before_rows := {}
	for t in _tables:
		before_rows[t] = _tables[t].rows
	for file in _list_tables():
		_load_table(file)
		_mtimes[file] = FileAccess.get_modified_time(file)
	var keys: PackedStringArray = []
	for k in _values:
		if not before.has(k) or before[k] != _values[k]:
			keys.append(k)
	for t in _tables:
		if before_rows.get(t) != _tables[t].rows:
			keys.append("table:" + t)
	if "table:input" in keys:
		_apply_input_table()
	if not keys.is_empty():
		changed.emit(keys)


func _apply_input_table() -> void:
	for r in rows("input"):
		var action := StringName(str(r.get("id", "")))
		if not InputMap.has_action(action):
			InputMap.add_action(action)
		InputMap.action_erase_events(action)
		for label in str(r.get("keys", "")).split("|", false):
			var code := OS.find_keycode_from_string(label.strip_edges())
			if code == KEY_NONE:
				_warn("input.csv %s: 알 수 없는 키 %s" % [action, label])
				continue
			var ev := InputEventKey.new()
			ev.physical_keycode = code
			InputMap.action_add_event(action, ev)


func _warn(message: String) -> void:
	warnings.append(message)
	push_warning(message)
	warned.emit(message)


static func read_csv(file: String) -> Array:
	var rows := []
	var f := FileAccess.open(file, FileAccess.READ)
	if f == null:
		return rows
	while not f.eof_reached():
		var line := f.get_csv_line()
		if line.size() == 1 and line[0].strip_edges() == "":
			continue
		if rows.is_empty() and line.size() > 0:
			line[0] = line[0].trim_prefix(BOM)
		rows.append(Array(line))
	return rows


func _load_table(file: String) -> void:
	var name := file.get_file().get_basename()
	var rows := read_csv(file)
	if rows.is_empty():
		return
	var header: Array = rows[0].map(func(c): return str(c).strip_edges().to_lower())
	if header.slice(0, 3) == VALUE_COLUMNS.slice(0, 3):
		_load_values(name, header, rows.slice(1))
	else:
		_load_rows(name, file, header, rows.slice(1))


func _load_values(table: String, header: Array, rows: Array) -> void:
	var keys: PackedStringArray = []
	for i in rows.size():
		var cells: Dictionary = {}
		for c in header.size():
			cells[header[c]] = str(rows[i][c]).strip_edges() if c < rows[i].size() else ""
		var key: String = cells.get("key", "")
		if key == "":
			continue
		var meta := {
			"table": table, "type": cells.get("type", "string"), "min": cells.get("min", ""),
			"max": cells.get("max", ""), "step": cells.get("step", ""), "desc": cells.get("desc", ""),
		}
		var parsed := parse_value(cells.get("value", ""), meta)
		if not parsed.ok:
			var where := "%s.csv %d행 %s" % [table, i + 2, key]
			if _values.has(key):
				_warn("%s: %s. 이전 값을 유지합니다" % [where, parsed.error])
				parsed.value = _values[key]
			else:
				_warn("%s: %s" % [where, parsed.error])
				parsed.value = parsed.get("fallback")
		_values[key] = parsed.value
		_meta[key] = meta
		keys.append(key)
	_tables[table] = {"kind": "values", "keys": keys, "rows": keys}


func _load_rows(table: String, file: String, header: Array, rows: Array) -> void:
	var schema := {}
	var schema_file := file.get_basename() + ".schema.csv"
	var schema_rows := read_csv(schema_file)
	for r in schema_rows.slice(1):
		if r.size() > 0 and str(r[0]) != "":
			schema[str(r[0]).strip_edges()] = {
				"type": str(r[1]).strip_edges() if r.size() > 1 else "string",
				"min": str(r[2]).strip_edges() if r.size() > 2 else "",
				"max": str(r[3]).strip_edges() if r.size() > 3 else "",
			}
	var old_index: Dictionary = _tables.get(table, {}).get("index", {})
	var out := []
	var index := {}
	for i in rows.size():
		var row := {}
		for c in header.size():
			var col: String = header[c]
			var raw := str(rows[i][c]).strip_edges() if c < rows[i].size() else ""
			var meta: Dictionary = schema.get(col, {"type": "string", "min": "", "max": ""})
			var parsed := parse_value(raw, meta)
			if not parsed.ok:
				var prev: Dictionary = old_index.get(row.get("id", ""), {})
				_warn("%s.csv %d행 %s: %s" % [table, i + 2, col, parsed.error])
				parsed.value = prev.get(col, parsed.get("fallback"))
			row[col] = parsed.value
		var id := str(row.get("id", ""))
		if id == "":
			continue
		out.append(row)
		index[id] = row
	_tables[table] = {"kind": "rows", "columns": header, "rows": out, "index": index}


static func parse_value(raw: String, meta: Dictionary) -> Dictionary:
	var type: String = meta.get("type", "string")
	var value: Variant = raw
	match type:
		"int":
			if not raw.is_valid_int():
				return {"ok": false, "error": "정수가 아닙니다(%s)" % raw, "fallback": 0}
			value = raw.to_int()
		"float":
			if not raw.is_valid_float():
				return {"ok": false, "error": "숫자가 아닙니다(%s)" % raw, "fallback": 0.0}
			value = raw.to_float()
		"bool":
			var lower := raw.to_lower()
			if not lower in ["true", "false", "1", "0"]:
				return {"ok": false, "error": "true/false 가 아닙니다(%s)" % raw, "fallback": false}
			value = lower in ["true", "1"]
		"color":
			if not Color.html_is_valid(raw):
				return {"ok": false, "error": "색 형식이 아닙니다(%s)" % raw, "fallback": Color.MAGENTA}
			value = Color.html(raw)
		_:
			value = raw
	if type in ["int", "float"]:
		var lo: String = meta.get("min", "")
		var hi: String = meta.get("max", "")
		if lo != "" and float(value) < lo.to_float():
			return {"ok": false, "error": "%s 이 최소 %s 보다 작습니다" % [raw, lo], "fallback": lo.to_float() if type == "float" else lo.to_int()}
		if hi != "" and float(value) > hi.to_float():
			return {"ok": false, "error": "%s 이 최대 %s 보다 큽니다" % [raw, hi], "fallback": hi.to_float() if type == "float" else hi.to_int()}
	return {"ok": true, "value": value}


func has(key: String) -> bool:
	return _values.has(key)


func value(key: String) -> Variant:
	if not _values.has(key):
		push_error("데이터 키가 없습니다: %s" % key)
		return null
	return _values[key]


func num(key: String) -> float:
	var v: Variant = value(key)
	return float(v) if v != null else 0.0


func integer(key: String) -> int:
	var v: Variant = value(key)
	return int(v) if v != null else 0


func flag(key: String) -> bool:
	return bool(value(key)) if has(key) else false


func color(key: String) -> Color:
	var v: Variant = value(key)
	return v if v is Color else Color.MAGENTA


func get_string(key: String) -> String:
	var v: Variant = value(key)
	return str(v) if v != null else ""


func meta(key: String) -> Dictionary:
	return _meta.get(key, {})


func table_names() -> PackedStringArray:
	var names: PackedStringArray = []
	for t in _tables:
		names.append(t)
	names.sort()
	return names


func table_kind(table: String) -> String:
	return str(_tables.get(table, {}).get("kind", ""))


func keys_in(table: String) -> PackedStringArray:
	return _tables.get(table, {}).get("keys", PackedStringArray())


func rows(table: String) -> Array:
	return _tables.get(table, {}).get("rows", [])


func row(table: String, id: String) -> Dictionary:
	var r: Variant = _tables.get(table, {}).get("index", {}).get(id)
	if r == null:
		push_error("%s 표에 %s 행이 없습니다" % [table, id])
		return {}
	return r


func text(id: String, args: Array = []) -> String:
	var r: Dictionary = _tables.get("strings", {}).get("index", {}).get(id, {})
	if r.is_empty():
		push_error("strings 표에 %s 가 없습니다" % id)
		return id
	var s := str(r.get(locale, ""))
	if s == "":
		s = str(r.get("ko", id))
	return s % args if not args.is_empty() else s


func asset_path(id: String) -> String:
	return str(_tables.get("assets", {}).get("index", {}).get(id, {}).get("path", ""))


func _asset_disk_path(id: String) -> String:
	if _art_override_dir != "":
		var ov := _art_override_dir.path_join(id + ".png")
		if FileAccess.file_exists(ov):
			return ov
	var path := asset_path(id)
	if path == "" or not path.ends_with(".png"):
		return ""
	if OS.has_feature("template") and path.begins_with("res://"):
		return ""
	var abs_path := ProjectSettings.globalize_path(path)
	return abs_path if FileAccess.file_exists(abs_path) else ""


func reload_assets(asset_ids: PackedStringArray = PackedStringArray()) -> PackedStringArray:
	if not hot_reload:
		return PackedStringArray()
	var targets: PackedStringArray = asset_ids
	if targets.is_empty():
		for k in _live_textures:
			targets.append(str(k))
	var reloaded: PackedStringArray = []
	var changed_keys: PackedStringArray = []
	for id in targets:
		var disk := _asset_disk_path(id)
		if disk == "":
			continue
		var img := Image.load_from_file(disk)
		if img == null or img.is_empty():
			continue
		if _live_textures.has(id) and _live_textures[id] is ImageTexture:
			var existing := _live_textures[id] as ImageTexture
			if existing.get_size() == Vector2(img.get_size()) and existing.get_format() == img.get_format():
				existing.update(img)
			else:
				_live_textures[id] = ImageTexture.create_from_image(img)
		else:
			_live_textures[id] = ImageTexture.create_from_image(img)
		reloaded.append(id)
		changed_keys.append("asset:" + id)
	if not reloaded.is_empty():
		changed_keys.append("assets")
		assets_reloaded.emit(reloaded)
		changed.emit(changed_keys)
	return reloaded


func asset(id: String) -> Resource:
	if hot_reload:
		if _live_textures.has(id):
			return _live_textures[id] as Resource
		if _art_override_dir != "":
			var ov := _art_override_dir.path_join(id + ".png")
			if FileAccess.file_exists(ov):
				var img := Image.load_from_file(ov)
				if img != null and not img.is_empty():
					var tex := ImageTexture.create_from_image(img)
					_live_textures[id] = tex
					return tex
	var path := asset_path(id)
	if path == "" or not ResourceLoader.exists(path):
		return null
	return load(path)


func scene(id: String) -> PackedScene:
	var path := str(row("scenes", id).get("path", ""))
	if path == "" or not ResourceLoader.exists(path):
		push_error("씬 %s 의 경로가 없습니다(%s)" % [id, path])
		return null
	return load(path)


func snapshot() -> Dictionary:
	var out := {}
	for k in _values:
		var v: Variant = _values[k]
		out[k] = v.to_html() if v is Color else v
	return out


func set_value(key: String, new_value: Variant, source := "panel") -> bool:
	if not _meta.has(key):
		_warn("없는 키라 바꿀 수 없습니다: %s" % key)
		return false
	var meta: Dictionary = _meta[key]
	var raw: String = new_value.to_html() if new_value is Color else str(new_value)
	if meta.type == "float" and meta.step != "":
		raw = str(snappedf(float(new_value), meta.step.to_float()))
	var parsed := parse_value(raw, meta)
	if not parsed.ok:
		_warn("%s: %s" % [key, parsed.error])
		return false
	var file := data_dir.path_join(meta.table + ".csv")
	var rows_now := read_csv(file)
	if rows_now.is_empty():
		_warn("%s 를 읽을 수 없습니다" % file)
		return false
	var header: Array = rows_now[0].map(func(c): return str(c).strip_edges().to_lower())
	var key_col := header.find("key")
	var value_col := header.find("value")
	var found := false
	for r in rows_now.slice(1):
		if r.size() > key_col and str(r[key_col]).strip_edges() == key:
			r[value_col] = raw
			found = true
	if not found:
		return false
	var f := FileAccess.open(file, FileAccess.WRITE)
	if f == null:
		_warn("%s 에 쓸 수 없습니다(다른 프로그램이 열고 있을 수 있습니다). 값은 버리지 않고 화면에만 반영합니다" % file.get_file())
		_apply(key, parsed.value)
		return false
	f.store_string(BOM)
	for r in rows_now:
		f.store_csv_line(PackedStringArray(r.map(func(c): return str(c))))
	f.close()
	_mtimes[file] = FileAccess.get_modified_time(file)
	var old: Variant = _values.get(key)
	_apply(key, parsed.value)
	_log_tuning(key, old, parsed.value, source)
	return true


func _apply(key: String, v: Variant) -> void:
	_values[key] = v
	changed.emit(PackedStringArray([key]))


func _log_tuning(key: String, old: Variant, new_value: Variant, source: String) -> void:
	var path := tuning_log_path()
	var exists := FileAccess.file_exists(path)
	var f := FileAccess.open(path, FileAccess.READ_WRITE if exists else FileAccess.WRITE)
	if f == null:
		return
	if not exists:
		f.store_string(BOM)
		f.store_csv_line(PackedStringArray(["time", "key", "old", "new", "source"]))
	f.seek_end()
	var fmt := func(v): return v.to_html() if v is Color else str(v)
	f.store_csv_line(PackedStringArray([Time.get_datetime_string_from_system(), key, fmt.call(old), fmt.call(new_value), source]))
	f.close()


func tuning_log_path() -> String:
	if OS.has_feature("template"):
		return "user://tuning-log.csv"
	var rel := str(ProjectSettings.get_setting("studio/tuning_log", ""))
	if rel == "":
		return "user://tuning-log.csv"
	var full := ProjectSettings.globalize_path("res://").path_join(rel).simplify_path()
	DirAccess.make_dir_recursive_absolute(full.get_base_dir())
	return full
