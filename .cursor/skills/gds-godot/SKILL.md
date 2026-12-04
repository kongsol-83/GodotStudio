---
name: gds-godot
description: 이 스튜디오에서 Godot 4.7 을 다루는 방법. 에디터 MCP(godot-ai)와 CLI 의 역할, 데이터 드리븐 패턴, 실측한 함정. 게임 코드나 씬을 만들 때 먼저 읽는다.
---

# Godot 다루기

## API 는 기억으로 쓰지 않는다

설치된 버전의 레퍼런스가 `.cache/godot-api/<버전>/classes/<클래스>.xml` 에 있다(`node tools/godot.mjs paths` 의 `api`). 메서드, 속성, 신호 이름이 확실하지 않으면 이 파일을 검색해서 확인한다. godot-ai 의 `api_manage(op="get_class")` 도 같은 정보를 준다.

## 두 경로

| 경로 | 쓰는 일 |
| --- | --- |
| 에디터 MCP (godot-ai) | 씬, 노드, 스크립트, 리소스, 입력 맵을 엔진 API 로 만든다. `ENGINE` 이 떨어졌을 때 게임을 띄워 로그와 상태를 읽는다 |
| CLI (`tools/*.mjs`) | 설치, 에디터 띄우기, `npm run check`(정적 검사), 내보내기 |

**유닛 통과는 `npm run check -- <slug>` 가 정한다.** 하드코딩 린트, 데이터 검증, 계약 인터페이스 대조(`IFACE`), 임포트, 스크립트 파싱, 부팅만 본다. `IFACE` 는 계약 frontmatter 의 `signals`, `probes` 가 유닛 코드에 문자열로 있는지, `scenes`, `inputs` 가 `scenes.csv`, `input.csv` 에 있는지 본다. 이벤트 버스는 이름이 틀려도 파싱과 부팅이 통과하므로 이 대조가 이름 어긋남을 잡는다. PASS 면 끝이다. 구현한 뒤 게임을 띄워 완료 조건을 확인하지 않는다. 게임을 띄우는 것은 `ENGINE` 이 떨어져 원인을 찾을 때뿐이다.

### MCP 가 이 세션에 없을 때

Cursor 는 MCP 서버 목록을 세션 시작 때 정한다. godot-ai 도구가 안 보이면 같은 도구를 CLI 브리지로 부른다.

```
node tools/godot.mjs mcp-call scene_open --args scratch/args.json
```

`scratch/args.json` 은 편집 도구로 쓴다. 예: `{"path":"res://units/arena/arena.tscn"}`

### 자주 쓰는 도구 (godot-ai 4.4.2, 실측)

| 하려는 것 | 도구와 인자 |
| --- | --- |
| 에디터 상태 | `editor_state` |
| 새 씬 | `scene_manage` `{"op":"create","params":{"path":"res://units/x/x.tscn","root_type":"Node2D","root_name":"X"}}` |
| 씬 열기, 저장 | `scene_open {"path":...}`, `scene_save {}` |
| 노드 추가 | `node_create {"type":"Label","name":"Score","parent_path":"/Hud"}` |
| 속성 | `node_set_property {"path":"/Hud/Score","property":"unique_name_in_owner","value":true}` |
| 스크립트 | `script_create {"path":"res://units/x/x.gd","content":"..."}` (파싱 진단이 응답에 온다), `script_attach {"path":"/X","script_path":"res://units/x/x.gd"}` |

아래 셋은 `ENGINE` 의 원인을 찾을 때만 쓴다. 완료 조건을 확인하려고 띄우지 않는다.

| 하려는 것 | 도구와 인자 |
| --- | --- |
| 실행, 정지 | `project_run {}` 또는 `{"mode":"custom","scene":"res://..."}`, `project_manage {"op":"stop","params":{}}` |
| 게임 안 값 읽기 | `editor_manage {"op":"game_eval","params":{"code":"return StudioProbe.snapshot()"}}` |
| 로그 | `logs_read {"source":"game"}` |

## 에디터 규칙

- **에디터 좌석은 하나.** 에디터와 실행 중인 게임은 프로젝트당 하나다
- **씬(.tscn), 리소스(.tres), project.godot 은 MCP 로만 고친다.** 파일 도구로 쓰면 훅이 거부한다. 에디터의 메모리 상태와 디스크가 어긋나기 때문이다
- 정적 검사 전에는 `scene_save` 로 저장한다. 검사는 디스크를 읽는다
- 스크립트(.gd)와 데이터(.csv)는 파일로 고쳐도 된다. 에디터가 열려 있으면 `script_create`/`script_patch` 를 쓰면 진단이 바로 온다
- 에디터가 죽었으면 `node tools/godot.mjs editor <slug> --wait`

## 데이터 드리븐

| 필요한 것 | 쓰는 법 |
| --- | --- |
| 수치 | `StudioData.num("player.speed")`, `integer`, `flag`, `color`, `get_string` — 쓸 때 읽는다. 상수로 복사하지 않는다 |
| 문구 | `StudioData.text("hud.score", [score])` (`strings.csv`, 열 ko/en) |
| 에셋 | `StudioData.asset("hero")` (`assets.csv`). 없으면 null → `ShapeSprite` 가 도형으로 그린다 |
| 씬 | `StudioData.scene("hazard").instantiate()` (`scenes.csv`) |
| 행 콘텐츠 | `StudioData.rows("enemies")`, `StudioData.row("enemies", "bat")` |
| 입력 | `input.csv` 의 `id,keys`(예: `move_left,Left|A`). 시작 때 InputMap 에 등록된다 |
| 값 변경 반영 | `StudioData.changed.connect(func(_keys): _apply())` |
| 노드 연결 | `%고유이름`(씬에서 `unique_name_in_owner`), `@export var x_key: String`, 그룹, 신호. `../` 와 깊은 경로는 린트가 잡는다 |

새 수치 키는 값 표에 `key,value,type,min,max,step,desc` 를 모두 채운다. min/max 는 튜닝 패널의 범위다.

## 실측한 함정

- 헤드리스(`--headless`)에서는 화면이 그려지지 않는다. 최소화한 창은 프레임이 멈춘다
- Godot 는 `.csv` 를 번역으로 가져간다. 데이터 CSV 마다 `<파일>.csv.import` 에 `importer="keep"` 이 있어야 한다(`npm run data -- fix-imports <slug>`)
- Node2D 아래의 Control 은 앵커가 크기를 주지 않는다. CanvasLayer 아래에 두거나 스크립트에서 `size` 를 정한다
- `float` 를 매 프레임 더해 점수를 내면 1 이 모자랄 수 있다. 프레임 수 같은 정수로 세고 나눈다
- `--check-only` 는 오토로드를 모른다. 스크립트 검사는 `npm run check` 가 `core/parse_all.gd` 로 한다
- 에디터 플러그인이 `_mcp_game_helper` 오토로드를 project.godot 에 넣는다. 지우지 않는다(출시 내보내기에서 뺀다)
