---
name: godot-core
description: Godot 4.7.2 핵심 패턴과 GodotStudio 런타임 규약. GDScript 2.0 정적 타입, 씬/신호, StudioData/StudioProbe, godot-ai MCP 사용법, API XML 검증, 실측 함정을 다룬다. Godot 코드나 씬을 작성·수정할 때 읽는다.
---

# Godot 4.7.2 Core

## 1. API 검증 (기억 금지)

확실하지 않은 클래스·메서드·속성·신호는 반드시 로컬 Godot 4.7.2 API XML에서 확인한다.
- 경로: `.cache/godot-api/4.7.2/classes/<ClassName>.xml`
- 에디터 실행 중이면 `godot-ai`의 `api_manage(op="get_class")`도 동일한 최신 4.7.2 문서를 반환한다.

## 2. GDScript 2.0 & 씬 규약

- **정적 타입 우선**: 변수·매개변수·반환형에 명시적 타입 표기(`var speed: float`, `func step(dt: float) -> void:`).
- **신호**: 타입이 붙은 `signal hit_landed(pos: Vector2, power: float)`와 `Callable` 연결(`sig.connect(_on_hit)`). 유닛 간 전역 이벤트는 `Bus.emit_event` / `Bus.subscribe`.
- **노드 참조**: `%UniqueName`(`unique_name_in_owner = true`), `@export var target_key: String`, 그룹, 신호만 사용한다. `../`와 깊은 노드 경로(`$A/B/C`)는 금지(`npm run lint`가 잡는다).
- **리소스 공유 함정**: 커스텀 `Resource`/`.tres` 인스턴스를 런타임에 변경할 때는 `duplicate(true)` 또는 `duplicate_deep()`을 써서 다른 인스턴스 오염을 막는다.

## 3. StudioData & StudioProbe

| 용도 | 호출 | 주의 |
| --- | --- | --- |
| 수치/불리언/색 | `StudioData.num("k")`, `integer`, `flag`, `color`, `get_string` | `_ready`에 복사하지 말고 **쓸 때 읽기**(핫리로드 보장) |
| 행 데이터 | `StudioData.rows("enemies")`, `StudioData.row("enemies", id)` | 행 표에는 `<표>.schema.csv` 유지 |
| 문구/에셋/씬 | `StudioData.text("id", [args])`, `StudioData.asset("id")`, `StudioData.scene("id")` | 에셋이 `null`이면 `ShapeSprite` 폴백 |
| 입력 맵 | `game/data/input.csv` (`id,keys`, 예: `jump,Space|W`) | 시작 시 자동 `InputMap` 등록 |
| 핫리로드 반영 | `StudioData.changed.connect(func(_keys): _apply())` | 타이머·충돌 크기처럼 캐시되는 속성에 연결 |
| 상태 노출 | `StudioProbe.expose("player.hp", func(): return hp)` | 테스트·CD 메모·디버깅에 사용 |

새 수치 키는 `key,value,type,min,max,step,desc`를 모두 채운다(`min`/`max`는 초기값의 절반~2배 이상 확보).

## 4. godot-ai MCP vs 직접 편집

- **에디터가 실행 중일 때**: `.tscn`, `.tres`, `project.godot`은 반드시 `godot-ai` MCP로 수정하고 `scene_save`한다(파일 도구 직접 쓰기는 훅이 거부).
  - 주요 도구: `editor_state`, `scene_manage`, `scene_open`, `scene_save`, `node_create`, `node_set_property`, `script_create`, `script_patch`, `script_attach`.
  - 세션에 MCP가 안 보이면 CLI 브리지 사용: `node tools/godot.mjs mcp-call <tool> --args scratch/args.json [--slug <slug>]` 또는 다중 호출 `node tools/dev/mcp-batch.mjs`.
  - 파일 도구로 `.gd`를 고쳤는데 에디터가 떠 있다면 `node tools/dev/editor-reload-scripts.mjs <slug>`로 동기화한다.
- **에디터가 꺼져 있을 때**: `.tscn`/`.tres`/`.gd`/`.csv`를 직접 편집한 뒤 `npm run check -- <slug>`로 `--import` 및 검증을 수행한다.

## 5. Godot 4.7.2 실측 함정

- **CSV 임포트**: Godot는 `.csv`를 번역 파일로 가져간다. 새 CSV 추가 후 `npm run data -- fix-imports <slug>`로 `importer="keep"`을 생성한다.
- **`uid_cache.bin` 잘림**: 에디터 실행 중 헤드리스 `--import`를 섞어 돌리면 `invalid UID ... using text path instead` 경고가 날 수 있다. `node tools/dev/uid-cache.mjs <slug> --fix`로 복구한다.
- **Node2D 아래 Control**: `Control` 앵커는 `Node2D` 아래에서 크기를 못 받는다. HUD/UI는 반드시 `CanvasLayer` 아래에 둔다.
- **헤드리스 렌더링**: `--headless`는 화면을 그리지 않는다. 스크린샷 캡처는 `npm run capture -- <slug>`(오프스크린 창)를 사용한다.
- **`_mcp_game_helper`**: 에디터 플러그인이 `project.godot`에 넣는 오토로드는 지우지 않는다(`export` 시 자동 제거).
