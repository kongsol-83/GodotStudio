# GodoStudio

Godot 4 로 2D 게임을 만드는 에이전틱 스튜디오다. CD(크리에이티브 디렉터)가 비전을 주면
초도설계 인터뷰로 GDD 를 잠그고, 스페셜리스트 에이전트들이 묻지 않고 마일스톤까지 만든다.

## 두 구간

| 구간 | 명령 | 묻는가 |
| --- | --- | --- |
| 결정 | `/gds-kickoff <slug>` | 게임 하나에 한 번. `AskQuestion` 으로 끝까지 묻는다. 첫 마일스톤 몫의 미결 질문이 0 이고 CD 가 확정하면 잠근다. 이후에는 CD 가 지시를 줄 때만 변경분 인터뷰로 연다 |
| 실행 | `/gds-run <slug>` | 묻지 않고 기다리지 않는다. 마일스톤 사다리 끝까지 가고, 다음 마일스톤의 계약은 디렉터가 써서 `advance` 로 잠근다. CD 영역의 결정도 디렉터가 정해 `decisions.md` 에 `[CD 영역]` 으로 남긴다 |
| 값 수정 | `/gds-tune <slug> "<바꿀 것>"` | 묻지 않는다. 데이터만 고친다 |
| 조사 | `/gds-research <slug> "<알아낼 것>"` | 묻지 않는다. 출처가 붙은 브리프를 `design/research/` 에 남긴다. 조사한 뒤 만들라는 요청이면 값 수정이나 결정 구간으로 잇는다 |
| 상태 | `/gds-status` | 읽기만 한다 |

## 지키는 것

- **데이터 드리븐.** 수치, 문구, 콘텐츠, 에셋과 씬의 경로는 `game/data/*.csv` 에 있다. 코드는 ID 와 키로만 부른다. `res://` 리터럴, 절대 경로, 매직 넘버, 화면 문자열 리터럴을 코드에 쓰지 않는다. `npm run lint -- <slug>` 가 잡는다.
- **작은 수정은 빌드를 요구하지 않는다.** 값 변경은 CSV 수정이고 켜져 있는 게임에 핫리로드된다.
- **씬, 리소스, `project.godot` 은 에디터 MCP(godot-ai)로만 고친다.** 파일 도구로 쓰면 훅이 거부한다. 에디터가 꺼진 스캐폴드 단계만 CLI 가 쓴다.
- **유닛 통과는 정적 검사가 정한다.** `npm run check -- <slug>` 가 하드코딩 린트, 데이터 검증, 계약 인터페이스 대조, 임포트, 스크립트 파싱, 부팅을 본다.
- **유닛 통과 뒤에 테스트를 돌리지 않는다.** `npm run check` 가 PASS 면 그 유닛은 끝이다. 게임을 띄워 완료 조건을 확인하지 않고, 마일스톤 게이트, 인계 카드, 검증 역할, QA 역할을 두지 않는다. 시나리오 테스트 파일도 쓰지 않는다. CD 는 언제든 플레이하고 메모와 튜닝을 남기며, 다르게 도는 것은 지시로 고친다.
- **사람은 병목이 아니다.** CD 가 끼는 자리는 최초 킥오프와 CD 가 먼저 준 지시뿐이다. 실행은 CD 의 확인, 플레이, 답을 기다리지 않는다.
- **원장은 `tools/ledger.mjs` 만 쓴다.** `projects/<slug>/.studio/ledger.json` 을 직접 고치지 않는다.
- **완료 조건은 낮추지 않는다.** 막히면 접근을 바꾼다.
- **API 는 기억으로 쓰지 않는다.** `.cache/godot-api/<버전>/classes/<클래스>.xml` 을 검색해 확인한다.
- **조사는 정해진 자리에서만 돈다.** 킥오프의 레퍼런스, 계약에 `## 조사` 가 적힌 유닛, 접근 전환 앞, CD 의 요청이다. `gds-researcher` 가 맡고, 유닛마다 돌리지 않는다.
- **재미는 판정하지 않는다.** 재미는 CD 가 플레이해서 판단한다.

## 도구

| 명령 | 하는 일 |
| --- | --- |
| `npm run setup` | Godot, uv, godot-ai, Steam MCP 를 `.cache/` 에 받는다. 시스템에 설치하지 않는다 |
| `npm run doctor` | 환경 점검. `-- --mcp` 를 붙이면 에디터 연결까지 본다 |
| `node tools/godot.mjs editor <slug>` | 에디터를 띄운다 |
| `npm run scaffold -- <slug>` | 새 게임 프로젝트 |
| `npm run data -- <slug> ...` | 데이터 표 조회, 검증, 값 변경 |
| `npm run check -- <slug>` | 정적 검사. 린트, 데이터 검증, 계약 인터페이스 대조, 임포트, 스크립트 파싱, 부팅 |
| `npm run ledger -- <명령> <slug>` | 원장 상태 전이 |
| `npm run checkpoint -- <명령> <slug>` | 체크포인트 만들기, 목록, 차이, 되돌리기 |
| `npm run design -- check <slug>` | GDD, 유닛 계약, 데이터 표의 참조 검사 |
| `npm run research -- <명령> <slug>` | 조사 브리프 목록(list)과 형식 검사(check) |
| `npm run report -- <명령> <slug>` | 다음 마일스톤 계획과 변경분 인터뷰의 입력(notes), 정적 검사 기록(gates) |
| `npm run art -- ...`, `npm run audio -- ...` | 에셋 생성과 등록. 유료 호출은 원장의 지출 상한 안에서만 |
| `npm run export -- <명령>` | 내보내기 템플릿, Windows 빌드, 출시 검사 |
| `npm run validate` | 스킬, 에이전트, 명단 표 검사 |
| `npm test` | 도구 테스트 |

## 폴더

```
.cursor/       agents/ skills/ rules/ hooks/ hooks.json mcp.json permissions.json
tools/         CLI 와 lib/
templates/     godot-2d/ (새 게임의 뼈대), role-card.md (새 역할의 형식)
projects/<slug>/  design/gdd/ design/units/ design/research/ game/ cd-notes/ play.cmd .studio/
tests/         도구 테스트
scratch/       시험과 확인을 하는 자리. 쓰고 나면 지우고, 또 쓸 스크립트는 tools/dev/ 로 옮긴다
.cache/        엔진, uv, 애드온, API 레퍼런스 (내려받은 것)
```

게임별 규칙은 `projects/<slug>/AGENTS.md` 에 둔다.

## 셸

Windows PowerShell 이다. `.cursor/rules/shell.mdc` 를 따른다. 파일은 편집 도구로 쓰고, 출력을 리다이렉트하지 않고, 한 번에 한 명령을 낸다.

## 커밋

워크스페이스의 git 초기화, 커밋, 푸시는 CD 가 요청할 때만 한다. 체크포인트는 `projects/<slug>/.studio/checkpoints.git` 의 전용 저장소에 남고 이것과 무관하다.
