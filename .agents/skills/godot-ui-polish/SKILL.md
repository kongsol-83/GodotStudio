---
name: godot-ui-polish
description: Godot 4.7.2 2D UI, 주스(연출), 애니메이션, 셰이더, 카메라, 오디오 폴리싱. CanvasLayer Control 레이아웃, Theme/StyleBox, create_tween(), AnimationPlayer, canvas_item 셰이더, 카메라 흔들림, AudioServer 버스를 다룬다. 화면 품질과 타격감을 끌어올릴 때 읽는다.
---

# Godot 2D UI, Juice & Polish

## 1. UI / HUD 레이아웃 (`Control` + `CanvasLayer`)

- 모든 HUD·메뉴는 `CanvasLayer` 아래 `Control` 루트(Full Rect 앵커)에 배치한다. `Node2D` 아래에 직접 두지 않는다.
- 절대 좌표 픽셀 배치 대신 `MarginContainer`, `VBoxContainer`, `HBoxContainer`, `GridContainer`, `PanelContainer`와 `size_flags`로 반응형 배치한다.
- 색상·글자 크기·여백은 씬에 하드코딩하지 않고 `game/data/ui.csv` + 스크립트 내 `StyleBoxFlat` / `Theme` 적용(또는 `StudioData.changed` 핫리로드 연결).
- 모든 화면 문자열은 `game/data/strings.csv` → `StudioData.text("id", [args])`.
- 키보드/패드 포커스 이동(`focus_neighbor_*`, 초기 `grab_focus()`)과 최소 대비(배경 위 텍스트 시인성)를 챙긴다.

## 2. 주스 & 피드백 (`create_tween()` · 애니메이션)

규칙 신호(`hit_landed`, `dash_started`, `item_picked`)를 구독해 즉각적이고 과하지 않은 피드백을 붙인다.

- **스쿼시 & 스트레치**: 점프·착지·피격 시 `Sprite2D`/`ShapeSprite`의 `scale`만 `create_tween()`으로 0.08~0.15초 탄성 복원(충돌 셰이프 스케일은 절대 건드리지 않는다).
- **피격 플래시**: 짧은 화이트/틴트 플래시(`canvas_item` 셰이더 uniform `flash_amount` 또는 `modulate`) + 넉백 + 2~4틱 히트스톱 조합.
- **수치 변화 펀치**: 점수/콤보/체력 변경 시 HUD 라벨 `pivot_offset = size * 0.5` 기준 짧은 스케일 팝.
- 반복·복합 모션은 `AnimationPlayer` / `AnimatedSprite2D`, 1회성 반응은 `create_tween()`을 쓴다. 새 트윈 시작 전 기존 트윈은 `kill()`해 누적 왜곡을 막는다.

## 3. `canvas_item` 셰이더

- 2D 셰이더는 `shader_type canvas_item;`으로 작성하고, 빈번히 변하는 값은 `ShaderMaterial.set_shader_parameter(...)`로 제어한다.
- 여러 개체가 같은 셰이더를 다르게 점멸해야 하면 머티리얼 `resource_local_to_scene = true` 또는 인스턴스별 `duplicate()`를 사용한다.

## 4. 카메라 (`Camera2D`)

- 플레이어 추적은 `position_smoothing_enabled = true`, 맵 경계는 `limit_left/right/top/bottom`으로 고정.
- **카메라 흔들림**: 트라우마(`trauma` 0~1)를 감쇠시키며 제곱(`trauma * trauma`)으로 `offset`을 흔든다(선형보다 자연스러운 감쇠). 흔들림 강도는 CSV 키로 노출한다.
- 이동 방향 앞쪽을 살짝 비추는 룩어헤드(lookahead)는 보간 속도를 부드럽게 잡아 어지러움을 방지한다.

## 5. 오디오 (`AudioStreamPlayer` · 버스)

- 효과음은 동시 재생이 끊기지 않게 `max_polyphony`를 4~8로 설정하고, 반복음(발소리·타격)은 `pitch_scale`에 `Rng` 기반 미세 변주(±0.05~0.1)를 준다.
- 볼륨은 `AudioServer` 버스(`Master`, `BGM`, `SFX`)와 `linear_to_db()`로 분리 관리하며, BGM 전환은 트윈 페이드로 매끄럽게 잇는다.
- 픽셀 아트 프로젝트는 `texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST`를 일관 적용해 흐림을 방지한다.
