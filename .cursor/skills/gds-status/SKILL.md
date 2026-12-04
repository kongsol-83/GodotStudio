---
name: gds-status
description: 모든 게임 프로젝트의 잠금, 실행, 유닛 상태, 막힌 것, 디렉터가 CD 영역에서 정한 결정, 지출, 쓰이지 않은 역할을 읽어서 보고한다. 아무것도 바꾸지 않는다. CD 가 "남은 작업 뭐야", "다음 작업은 뭐야", "구현 다 끝난 거야", "그 계획 다 작업된 거야", "이어서 하면 되는지 확인만 해봐", "얼마 썼어" 처럼 진행 상태나 다음 할 일을 물을 때 읽는다. 사용법 /gds-status [slug]
---

# /gds-status [slug]

읽기만 한다.

1. 슬러그가 없으면 `projects/` 아래의 폴더마다 한다
2. `npm run ledger -- status <slug>` 와 `npm run ledger -- verify <slug>`
3. `npm run report -- notes <slug>` 의 `cdZone`(디렉터가 CD 영역에서 정한 결정)과 `decisions`(최근 가정)
4. `npm run validate` 의 결과에서 쓰이지 않은 역할. 유닛의 `needs` 로 한 번도 불리지 않은 제작 역할이다. 디렉터는 세지 않는다
5. `npm run report -- gates <slug>` 로 정적 검사가 실제로 잡은 것(`caughtByGate`), 마일스톤별 수정 유닛 수(`fixByMilestone` 의 `fix` 와 `defect`), 역할별 맡은 유닛 수(`unitsByRole`)와 실제로 불린 횟수(`callsByRole`), 인계 없이 끝낸 횟수(`handoffMissing`, 훅이 다시 쓰게 한 것도 센다), 데이터화 실패 수, 조사(`research`: 브리프 수, 리서처가 적은 호출 수 `calls`, 예산을 넘긴 브리프 `overBudget`, 걸린 시간 `minutes`, 훅이 고쳐 쓰게 한 브리프 `rewritten`)
6. `npm run research -- list <slug>` 로 브리프 목록과 계약이 요구하지만 아직 없는 브리프(`wanted`)

## 읽는 법

- **`passed` 는 정적 검사 통과다.** 아무도 게임을 띄워 완료 조건을 확인하지 않았다. 보고에서 `passed` 를 "검증됨"으로 옮기지 않는다
- `next.action` 이 `plan` 이면 지금 마일스톤의 유닛이 다 통과했고 다음 마일스톤의 계약을 쓸 차례다. `/gds-run <slug>` 으로 잇는다고 적는다. CD 가 할 일은 없다
- `next.action` 이 `stop` 이고 `done` 이 true 면 사다리 끝까지 통과한 것이다
- `blocked` 는 새 접근이 없어 멈춘 유닛이다. 그 유닛에 기대는 유닛도 함께 선다(`waitingOnDeps`)
- `cdZone` 은 실행이 CD 를 기다리지 않고 정한 결정이다. 뒤집으려면 지시를 주면 된다고 적는다
- `fixByMilestone` 의 `defect` 는 계약대로 돌지 않아서 생긴 수정 유닛의 수다. 정적 검사를 지나 새어 나간 결함이 CD 의 플레이에서 드러난 횟수다. `change` 로 적힌 수정 유닛은 설계 변경이라 세지 않는다. `defect` 가 마일스톤을 거치며 늘면 정적 검사만으로는 모자란다는 표시이므로, 게임을 띄워 확인하는 평가 단계를 다시 둘지 CD 에게 정해 달라고 보고한다. 스스로 더하지 않는다

## 하네스 다이어트

마일스톤이 몇 번 돈 뒤 `gates` 결과로 정리 후보를 보고한다. 한 번도 아무것도 잡지 못한 검사 항목, 유닛을 맡았는데도 불린 적이 없는 역할(`unitsByRole` 에 있고 `callsByRole` 에 없다), 어느 유닛도 맡지 않은 역할이 후보다. 조사는 걸린 시간(`research.minutes`), 예산을 넘긴 브리프(`research.overBudget`), 고쳐 쓴 브리프(`research.rewritten`)를 보고한다. 넘긴 브리프가 많으면 질문이 넓었다는 표시다. 빼고 다시 돌려 보는 실험은 하지 않는다. 지우는 것은 CD 가 정한다. 반복된 교훈은 `.cursor/skills/gds-godot/SKILL.md` 의 함정이나 `.cursor/skills/gds-kickoff/questions.md` 의 환류된 질문으로 옮기라고 제안한다.

## 보고 순서

1. 지금 막혀 있는 것: `blocked`, 원장 검사 문제
2. 진행: 마일스톤, 유닛 상태 수, 다음 할 일(`next.action`)
3. 디렉터가 CD 영역에서 정한 결정(`cdZone`)
4. 지출: 누적과 상한
5. 쓰이지 않은 역할
