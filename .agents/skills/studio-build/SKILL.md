---
name: studio-build
description: 수직 슬라이스 자율 구현·검증·폴리싱 루프. PLAN.md의 슬라이스를 구현하고, 헤드리스 GDScript 동작 테스트(npm run check)와 필요 시 시각 캡처(npm run capture)로 품질을 검증하며 마일스톤을 완성한다. 게임 기능 구현·버그 수정·마일스톤 진행 요청 시 읽는다.
---

# Studio Build

정적 린트 통과만으로 작업을 끝내지 않는다. **구현 → 헤드리스 동작 테스트 → (필요 시) 시각 캡처 비평 → 폴리싱 → 체크포인트**의 닫힌 루프로 실제 플레이 품질을 끌어올린다.

## 1. 슬라이스 착수

1. `projects/<slug>/design/GDD.md`, `design/PLAN.md`, `projects/<slug>/AGENTS.md`를 읽는다.
2. 이번 슬라이스에 필요한 기법 스킬 **1~2개만** 연다(`godot-core`, `godot-2d-gameplay`, `godot-ui-polish`, `godot-testing`).
3. **기존 코드 우선 확인**: `game/core/` 오토로드와 기존 `game/units/`를 먼저 훑어 재사용하고, 이번 슬라이스 범위 밖의 코드는 임의로 대규모 리팩터링하지 않는다.

## 2. 구현과 에디터 운용

- Godot 에디터가 필요하면 `node tools/godot.mjs editor <slug> --wait`로 띄우고 `godot-ai` MCP(또는 `node tools/godot.mjs mcp-call`)로 씬·노드·리소스를 수정한 뒤 `scene_save`한다.
- 에디터가 꺼져 있다면 `.gd`/`.csv`/`.tscn`을 직접 편집하고 `npm run check -- <slug>`의 `--import`로 엔진 상태를 동기화한다.
- **데이터 드리븐 엄수**: 게임플레이 수치·문구·색·경로는 `game/data/*.csv`에 추가하고 `StudioData`로 읽는다. 평소 개발 중 `strings.csv`는 기준 언어(`ko`)만 작성하고, 다국어 번역은 현지화 패스·출시·명시 요청 시 일괄 채운다. 빠른 피드백이 필요하면 `npm run check -- <slug> --fast`를 수시로 돌린다.

## 3. 닫힌 품질 검증 루프 (핵심)

슬라이스 구현 직후 기본으로 헤드리스 동작 테스트를 통과시키고, 시각 캡처는 필요할 때만 실행한다(`godot-testing` 상세 참조).

1. **헤드리스 동작 테스트 (`TESTS`)**:
   - `game/tests/test_<slice>.gd`에 핵심 규칙·충돌·상태 전이·데이터 핫리로드·경계값(0, min, max) 테스트를 작성한다.
   - `npm run check -- <slug> --tests`로 빠르게 반복 수정한 뒤, 최종 `npm run check -- <slug>` 전체 PASS를 확인한다(`LINT`, `DATA`, `SCENES`, `ENGINE`, `TESTS`).
2. **멀티모달 시각 검증 (`capture` — 필요 시에만)**:
   - 매 슬라이스마다 돌리지 않는다. **새 아트/스프라이트 추가·큰 UI/레이아웃 개편·시각 결함 확인·마일스톤/감독 검수·사용자 요청**처럼 실제 화면 확인이 꼭 필요할 때만 `npm run capture -- <slug> --frames 30,120 --seed 1`로 PNG를 뽑아 점검한다.
   - 점검 항목: 요소 겹침/잘림, 배경 대비 실루엣 가독성, HUD 여백·정렬, `style-anchor.png`와의 스타일 일관성, 도형 폴백 잔존 여부.
   - 결함이 보이면 원인을 고치고 다시 캡처해 확인한다.

## 4. 서브에이전트 병렬 활용 (격리가 유리할 때만)

역할극 인계 체인은 쓰지 않는다. 아래처럼 **독립 컨텍스트와 병렬성이 진짜 이득일 때만** 서브에이전트를 활용한다.

- **병렬 리서치**: 레퍼런스 게임 조사, Godot 4.7.2 API XML 조사.
- **비에디터 병렬 작업**: 절차적 SFX/BGM 합성, 픽셀그리드 에셋 정리, 독립 테스트 스크립트 초안.
- **마일스톤·고도화 독립 2인 비평(Review)**: M0/M1/M2 완료 또는 S급(95+)/100점 고도화 시 `studio-critic-loop` 절차에 따라 `.agents/plugins/studio-critics/`의 직교 2인 감독에게 실제 코드·CSV·테스트 결과·Godot 실기 캡처를 넘겨 **작성자 편향 없는 교차검증 반려 루프**를 완주한다.

## 5. 마무리

- `design/PLAN.md` 체크리스트를 갱신한다.
- 슬라이스·마일스톤 통과 시 `npm run checkpoint -- create <slug> --label "<요약>"`으로 안전 지점을 남긴다.
- 같은 오류가 두 번 연속 막히면 같은 패치를 되풀이하지 말고 원인을 다시 계측(`boot-log`, `StudioProbe.snapshot()`, API XML)해 접근을 바꾼다.
