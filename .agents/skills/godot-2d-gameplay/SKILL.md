---
name: godot-2d-gameplay
description: Godot 4.7.2 2D 게임플레이·물리·조작감 패턴. CharacterBody2D 이동, Area2D 히트/허트박스, TileMapLayer, 결정론적 정수 틱, 상태 기계, 입력 버퍼·코요테 타임·히트스톱을 다룬다. 게임플레이 규칙과 액션을 구현할 때 읽는다.
---

# Godot 2D Gameplay & Game Feel

## 1. 결정론적 물리 루프

- 모든 게임플레이 규칙은 `_physics_process(delta)`에서 돌린다.
- 쿨다운·지속시간·무적 시간은 `float` 누적 대신 **정수 틱 카운터**로 센다(부동소수 누적 오차 방지).
- 난수는 `Rng` 오토로드만 사용해 같은 시드에서 동일한 결과를 재현한다.
- 틱 내부 실행 순서를 고정한다: **① 입력 읽기/버퍼 갱신 → ② 상태 전이 → ③ 이동(`move_and_slide()` 1회) → ④ 충돌/판정 결과 처리**.

## 2. CharacterBody2D 이동

- **플랫포머**: `motion_mode = CharacterBody2D.MOTION_MODE_GROUNDED`, 경사면은 `floor_max_angle`·`floor_snap_length`, 원웨이 플랫폼은 충돌 셰이프 `one_way_collision = true`.
- **탑다운 8방향**: `motion_mode = CharacterBody2D.MOTION_MODE_FLOATING`, 대각선 이동은 `Input.get_vector(...)`로 정규화.
- `move_and_slide()`는 물리 프레임당 정확히 **1번만** 호출한다.
- 가속과 감속을 별도 CSV 키로 둔다. 감속을 가속보다 크게 잡으면 정지가 또렷해진다.

## 3. 조작감과 입력 관용 (모두 CSV 키로 노출)

- **입력 버퍼 (Input Buffer)**: 행동 가능 시점보다 4~8틱 일찍 누른 입력을 기억해 가능해지는 순간 즉시 발동. 사용하거나 만료되면 0으로 비운다.
- **코요테 타임 (Coyote Time)**: 발판을 떠난 뒤 4~7틱(약 0.08~0.12초) 동안 점프 허용. 점프 직후 즉시 0으로 리셋. 버퍼와 코요테 카운터는 분리해 이중 점프 누수를 막는다.
- **가변 점프**: 상승 중 점프 버튼을 떼면 상승 속도에 감쇠 계수를 곱해 높이를 조절한다.
- **히트스톱 (Hitstop)**: `Engine.time_scale`을 건드리지 않는다(전체 입력·UI까지 멈춤). 타격자와 피격자의 규칙 틱만 2~5틱 건너뛰는 개별 카운터로 구현한다.

## 4. 상태 기계 & 전투 판정

- 상태가 3개 이상이면 `bool` 플래그를 쌓지 말고 `enum State` + 단일 `_enter_state(next)` / `_exit_state(prev)` 전이 함수로 관리한다. 나갈 때 정리(히트박스 끄기 등)를 짝으로 둔다.
- 공격은 **준비(startup) → 판정(active) → 회수(recovery)** 3구간으로 나누고, 판정 구간에만 `Area2D.monitoring`을 켠다(물리 콜백 안에서는 `set_deferred("monitoring", false)`).
- 히트박스(공격)와 허트박스(피격)의 `collision_layer` / `collision_mask` 비트를 명확히 분리한다(플레이어·적·지형·획득물).

## 5. TileMapLayer (Godot 4.3+ 표준)

- 구식 `TileMap` 대신 `TileMapLayer`를 레이어별(바닥·벽·장식)로 분리해 구성한다.
- 좌표 변환은 `local_to_map(to_local(world_pos))` / `to_global(map_to_local(cell))`, 타일 속성 조회는 `get_cell_tile_data(cell)`의 커스텀 데이터 레이어를 사용한다.

## 6. 규칙과 표현의 분리

- 게임플레이 스크립트는 파티클·카메라 흔들림·효과음·HUD 라벨을 직접 만지지 않는다.
- 사건과 맥락(위치·방향·강도)을 타입 신호나 `Bus.emit_event`로 내보내 표현 계층이 구독하게 한다.
- 주요 런타임 상태(위치, 속도, 상태명, 체력, 점수)는 `StudioProbe.expose(...)`로 열어 헤드리스 테스트와 CD 메모가 읽을 수 있게 한다.
