# {{NAME}}

이 게임만의 규칙을 적는다. 스튜디오 공통 규칙은 저장소 루트의 `AGENTS.md` 다. 아래 경로는 이 폴더(`projects/{{SLUG}}/`)를 기준으로 적었다.

- 설계: `design/gdd/` (잠금 대상), 유닛 계약: `design/units/`
- 조사 브리프: `design/research/<id>.md`. `gds-researcher` 가 쓴다. `[확인]` 과 `[인용]` 만 사실로 쓰고 `[추정]` 은 쓰기 전에 직접 확인한다
- 데이터: `game/data/*.csv`. 값 표는 `key,value,type,min,max,step,desc`, 행 표는 `id` 열과 `<표>.schema.csv`
- 유닛 코드: `game/units/<id>/`. 노드는 `%고유이름`, `@export var <이름>_key: String`, 그룹, 신호로 잇는다
- 오토로드(`game/core/`): `Bus`(유닛 사이의 소식), `State`(여러 유닛이 읽는 상태), `Rng`(난수), `Save`(저장), `StudioData`(데이터 표), `StudioProbe`(게임 안 상태를 밖에서 읽는 창)
- 실행: `play.cmd`. 튜닝 패널과 CD 메모를 여는 키는 `game/data/studio.csv` 에 있다
- 유닛 통과: `npm run check -- {{SLUG}}` 가 PASS 일 때다. 통과한 뒤 게임을 띄워 확인하지 않는다
- 기록(`.studio/`): `handoff.md`(지금 역할의 인계), `handoff-log.md`(지난 인계), `decisions.md`(가정. CD 영역에서 정한 것은 `[CD 영역]` 표시), `lessons.md`(데이터화 실패). `ledger.json`, `check.json`, `research-log.jsonl` 은 도구와 훅만 쓴다
