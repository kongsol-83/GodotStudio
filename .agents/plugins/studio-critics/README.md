# GodotStudio Dual-Critic Directors (`studio-critics`)

GodotStudio의 **직교 2인 감독 적대적 교차검증(Dual-Critic Adversarial Craft Loop)**을 모든 프로젝트에서 재사용하기 위한 상설 서브에이전트 번들입니다.

## 포함된 서브에이전트

| 에이전트 (`TypeName`) | 직교 축 | 역할 |
| --- | --- | --- |
| `studio-craft-director` | Axis A (감성·경험) | 캐릭터 대사·비언어 교감·귀여움·게임필·흥정/UI 주스 감독 |
| `studio-pixel-director` | Axis A (시각·도트) | 도트 아트·스프라이트 스트립·명암 배경 가독성·팔레트·연기력 감독 |
| `studio-systems-auditor` | Axis B (구조·QA) | 아키텍처·상태 인과·CSV 무결성·캐시/성능·헤드리스 회귀 테스트 감사관 |
| `studio-goty-critic` | 상용·GOTY 기준 | 레퍼런스 게임 대비 냉혹 스팀/GOTY 마일스톤 비평가 |

워크플로 실행 절차는 `.agents/skills/studio-critic-loop/SKILL.md`를 참조하세요.
