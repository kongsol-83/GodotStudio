---
name: studio-router
description: GodotStudio 작업 라우터. 프로젝트 상태와 요청 성격을 판별해 최소 2~3개 스킬만 점진적으로 적재하고, godot-ai MCP 및 외부 awesome-gamedev-agent-skills 확장과의 경계를 정한다. 작업 방향이 모호하거나 여러 영역이 섞인 요청에서 먼저 읽는다.
---

# Studio Router

모든 스킬을 한꺼번에 읽지 않는다. 요청과 프로젝트 상태를 확인한 뒤 **필요한 스킬 2~3개만** 선택적으로 연다.

## 1. 상태와 버전 확인

1. `projects/<slug>/`가 있는지 확인한다.
   - 없으면 새 게임 기획(`studio-kickoff`) 또는 스캐폴드(`npm run scaffold -- <slug>`).
   - 있으면 `projects/<slug>/design/GDD.md`, `design/PLAN.md`, `game/project.godot`를 확인한다.
2. 엔진 버전은 `studio.config.json`의 `godot.version`(현재 **4.7.2**)과 `.cache/godot-api/4.7.2/classes/`를 진실 원천으로 삼는다.

## 2. 최소 스킬 조합표

조합 순서는 항상 **워크플로 1개 → 엔진/도메인 기법 1~2개**다.

| 작업 유형 | 로드할 스킬 |
| --- | --- |
| 새 게임 컨셉·GDD·마일스톤 설계 | `studio-kickoff` (+ 레퍼런스 조사 시 `steam` MCP) |
| 게임플레이 기능·물리·전투·타일맵 구현 | `studio-build` + `godot-core` + `godot-2d-gameplay` + `godot-testing` |
| UI·HUD·연출·셰이더·카메라·사운드 폴리싱 | `studio-build` + `godot-core` + `godot-ui-polish` + `godot-testing` |
| "100점/S급/고도화/전수 검수/GOTY 채점" 등 자연어 고품질 요청 | `studio-critic-loop` + 도메인 맞는 직교 2인 감독 자동 배치 + `godot-testing` |
| 종합·중간 평가 HTML 리포트 (`docs/reports/` 누적 수집) | `studio-report` + 4인 감독 병렬 평가 |
| 아트 스타일 앵커·스프라이트 정리·BGM/SFX 제작 | `studio-assets` + `godot-ui-polish`(필요 시) |
| 밸런스 수치 조정·CD 메모 반영 | `studio-tune` |
| Windows 패키징·용량/번역 점검 | `studio-release` |

## 3. 영역 소유권 규칙 (중복 방지)

- **엔진 API·StudioData·MCP 호출 규칙**: `godot-core` 소유.
- **이동·충돌·상태기계·입력 관용(코요테/버퍼/히트스톱)**: `godot-2d-gameplay` 소유.
- **HUD 레이아웃·트윈·셰이더·카메라·오디오 믹스**: `godot-ui-polish` 소유.
- **헤드리스 동작 테스트·스크린샷 시각 비평**: `godot-testing` 소유.
- **직교 2인 감독 적대적 교차검증·100점 반려 루프**: `studio-critic-loop` + `.agents/plugins/studio-critics/`(`studio-craft-director`, `studio-pixel-director`, `studio-systems-auditor`, `studio-goty-critic`) 소유.
- **실행 중인 에디터 조작**: 연결된 `godot-ai` MCP(또는 `node tools/godot.mjs mcp-call`) 소유. 에디터가 떠 있을 때 `.tscn`/`.tres`/`project.godot`을 파일 도구로 덮지 않는다.

## 4. 외부 게임개발 스킬 확장 (`awesome-gamedev-agent-skills`)

특정 장르(예: `platformer`, `roguelike`, `card-game`, `tower-defense`, `rpg`)나 심화 분야(`procedural-gen`, `dialogue-systems`, `game-ai`, `shader-programming`, `level-design`)의 검증된 패턴이 추가로 필요하면, 전체 79개를 받지 말고 **해당 스킬만 선별 설치**해 `.agents/skills/`에 추가한다.

```bash
npx skills add gamedev-skills/awesome-gamedev-agent-skills --list
npx skills add gamedev-skills/awesome-gamedev-agent-skills -s <skill-name>
```

컨텍스트 예산 보호를 위해 프로젝트에 실제로 쓰는 장르·분야 스킬만 두고, 쓰지 않는 스킬은 과감히 제거한다.
