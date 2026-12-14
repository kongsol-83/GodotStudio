# {{NAME}}

스튜디오 공통 불변식은 루트 `AGENTS.md`를 따릅니다. 이 파일에는 `projects/{{SLUG}}/` 고유 규칙만 적습니다.

- 설계/계획: `design/GDD.md`, `design/PLAN.md`
- 데이터 표: `game/data/*.csv` (`StudioData` 핫리로드)
- 게임 코드: `game/units/<기능>/`, 헤드리스 테스트: `game/tests/test_*.gd`
- 오토로드(`game/core/`): `Bus`, `State`, `Rng`, `Save`, `StudioData`, `StudioProbe`
- 실행: `play.cmd` (F10 튜닝 패널, F9 CD 메모)
- 검증: `npm run check -- {{SLUG}}` (린트·데이터·씬 참조·엔진·헤드리스 테스트), `npm run capture -- {{SLUG}}` (시각 캡처)
