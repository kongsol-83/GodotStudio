---
name: godot-testing
description: Godot 4.7.2 헤드리스 GDScript 동작 테스트 작성법과 멀티모달 스크린샷 시각 비평 프로토콜. core/test_runner.gd 사용법, 물리/상태/핫리로드 검증, capture.mjs 시각 결함 체크리스트를 다룬다. 기능을 구현하거나 검증할 때 읽는다.
---

# Godot Headless Testing & Visual Critique

정적 린트와 부팅만으로는 게임 품질을 보장할 수 없다. 기본 검증은 **헤드리스 동작 테스트**로 수행하고, **시각 캡처 점검**은 실제 화면 확인이 필요할 때(새 아트·큰 UI/레이아웃 변경·시각 결함 확인·감독 검수·사용자 요청)만 선택적으로 실행한다.

## 1. 헤드리스 동작 테스트 (`game/tests/test_*.gd`)

`npm run check -- <slug>`(또는 빠른 반복 `npm run check -- <slug> --tests [--filter <패턴>]`)는 먼저 `godot --headless --path <game> --import`로 `class_name`과 리소스 캐시를 갱신한 뒤 `res://core/test_runner.gd`를 실행한다.

### 테스트 작성 규칙

- 파일 위치: `game/tests/test_<기능>.gd` (`lint` 제외 대상이므로 테스트용 숫자·`res://` 경로 사용 가능).
- **절대 GDScript 내장 `assert()`를 쓰지 않는다.** 디버그 빌드 헤드리스 실행에서 `quit()` 전에 프로세스가 멈춘다. 반드시 전달된 `t` 헬퍼를 쓴다.
- 모든 `test_*` 메서드는 동기·비동기(`await`) 모두 지원한다.
- 인자 `t`는 비타입(`Variant`)이므로 `t.*` 결과를 받을 때는 `:=` 대신 `var node: Node = ...`처럼 명시적 타입을 적는다.

```gdscript
extends RefCounted

func test_dash_moves_and_respects_data(t) -> void:
	var scene := StudioData.scene("arena").instantiate()
	t.mount(scene) # 테스트 종료 시 자동 해제
	await t.physics_frames(2)

	var before := float(StudioProbe.probe("player.x"))
	scene.trigger_dash(Vector2.RIGHT)
	await t.physics_frames(15)
	var after := float(StudioProbe.probe("player.x"))

	t.ok(after > before, "dash should advance player along +X")
```

### `t` 컨텍스트 API

- `t.ok(cond, msg)` / `t.eq(actual, expected, msg)` / `t.ne(actual, unexpected, msg)` / `t.approx(a, b, eps, msg)` / `t.fail(msg)`
- `t.mount(node)`: `tree.root`에 추가하고 테스트 종료 시 자동 `free()`.
- `await t.frames(n)` / `await t.physics_frames(n)`: 실제 렌더·물리 프레임 진행.

### 반드시 넣어야 할 테스트 유형

1. **핵심 규칙**: 입력/메서드 호출 → 기대 상태·위치·점수 변화.
2. **경계값 안전**: `StudioData` 값의 `min`/`max` 끝값이나 0 나눗셈 가능 조건에서 크래시 없음.
3. **데이터 핫리로드**: CSV 또는 `StudioData` 값 변경이 코드 재시작 없이 동작에 반영됨.
4. **회귀 테스트**: 발견된 버그를 고칠 때마다 재발 방지 테스트 1개 추가.

## 2. 멀티모달 시각 캡처 점검 (`npm run capture` — 필요 시 선택 실행)

매 작업마다 실행하지 않는다. 새 아트/스프라이트, 큰 UI/레이아웃 개편, 시각 버그 재현, 감독 검수, 사용자 명시 요청 등 실제 렌더링 확인이 필요할 때만 프레임을 뽑아 비평한다.

```powershell
npm run capture -- <slug> --frames 30,120 --seed 1
# 특정 씬만 캡처할 때:
npm run capture -- <slug> --scene title --frames 30
```

캡처된 PNG(`projects/<slug>/.studio/captures/<timestamp>/frame_*.png`)를 열어 아래 6가지를 엄격히 점검한다.

1. **시인성과 대비**: 플레이어·적·투사체·상호작용 물체가 배경과 1초 안에 구분되는가?
2. **HUD 레이아웃**: 텍스트 잘림, 컨테이너 겹침, 화면 밖 이탈, 폰트 크기 불균형이 없는가?
3. **시각 계층**: 시선이 핵심 플레이 영역과 중요 수치(체력·점수·목표)에 자연스럽게 모이는가?
4. **스타일 일관성**: `design/gdd/art/style-anchor.png`(있다면)와 팔레트·외곽선·픽셀 밀도가 맞는가?
5. **정렬과 스케일**: 픽셀 깨짐(비정수 스케일), 앵커 틀어짐, 발판/캐릭터 공중 부양·파고듦이 없는가?
6. **폴백 누락**: 완료된 마일스톤에 의도치 않은 임시 도형이나 빈 문자열 키가 남아 있지 않은가?

결함이 하나라도 보이면 수정 후 다시 캡처해 시각적으로 해결되었는지 확인한다.
