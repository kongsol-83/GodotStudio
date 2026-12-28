# GodotStudio

Godot 4.7.2로 완성도 높은 2D 게임을 만드는 경량 에이전틱 스튜디오입니다. 한국어로 간결하고 명확하게 답합니다.

## 작업 시작: 스킬 라우팅

복잡한 규칙을 상시 적재하지 않습니다. 작업 성격에 따라 `.agents/skills/studio-router/SKILL.md`를 기준 삼아 필요한 스킬 **2~3개만** 선택적으로 읽고 실행합니다.

| 목적 | 진입 스킬 |
| --- | --- |
| 새 게임 기획 · 컨셉 정리 · 마일스톤 설계 | `.agents/skills/studio-kickoff/SKILL.md` |
| 수직 슬라이스 구현 · 테스트 · 시각 검증 · 폴리싱 | `.agents/skills/studio-build/SKILL.md` |
| 고도화 · S급/100점 · 깐깐한 전수 검수 · GOTY 평가 | `.agents/skills/studio-critic-loop/SKILL.md` |
| 프로젝트 종합/중간 평가 HTML 리포트 (`docs/reports/` 수집) | `.agents/skills/studio-report/SKILL.md` |
| 아트 스타일 앵커 · 픽셀 정리 · 절차적 BGM/SFX | `.agents/skills/studio-assets/SKILL.md` |
| CSV 수치 밸런싱 · CD 메모 반영 | `.agents/skills/studio-tune/SKILL.md` |
| Windows 출시 빌드 · 패키지 검증 | `.agents/skills/studio-release/SKILL.md` |

## 마지막 20% 핵심 불변식

1. **범위 잠금과 기존 자산 우선.** 새 코드를 쓰기 전에 `game/core/` 오토로드(`StudioData`, `StudioProbe`, `Bus`, `State`, `Rng`, `Save`, `ShapeSprite`)와 기존 `tools/`를 먼저 확인합니다. 요청 범위 밖의 주변 코드를 임의로 대규모 리팩터링하지 않습니다.
2. **데이터 드리븐.** 게임플레이 수치, 화면 문구, 색, 에셋·씬 경로는 `game/data/*.csv`에 두고 `StudioData`로 읽습니다. `game/units/` 코드에 `res://` 리터럴, 화면 한글 문자열, 매직 넘버, `../` 노드 경로를 쓰지 않습니다(`npm run lint`가 강제). 평소 기능 개발 시 `strings.csv`는 기준 언어(`ko`)만 작성하며(`StudioData.text()`가 미번역 언어를 `ko`로 폴백), 다국어(5개 언어) 일괄 번역은 현지화 패스·출시(`studio-release`)·명시 요청 시에만 진행합니다.
3. **에디터 안전 경계.** Godot 에디터가 실행 중일 때 `.tscn`, `.tres`, `project.godot`은 `godot-ai` MCP로만 수정합니다(에디터가 꺼져 있으면 텍스트 편집 후 `--import` 가능).
4. **API는 기억하지 않고 확인.** 확실하지 않은 Godot 4.7.2 메서드·속성·신호는 `.cache/godot-api/4.7.2/classes/<Class>.xml` 또는 `api_manage`로 확인합니다.
5. **품질 닫힌 루프(Closed Loop).** 정적 린트 통과만으로 완료 처리하지 않습니다. 슬라이스마다 **헤드리스 동작 테스트**(`game/tests/test_*.gd`, `npm run check -- <slug>`)로 동작을 검증합니다. **GPU 시각 캡처**(`npm run capture -- <slug>`)는 매번 돌리지 않고 새 아트/스프라이트 추가·큰 UI/레이아웃 개편·시각 버그 확인·감독 검수·사용자 요청 등 **필요할 때만** 실행합니다.
6. **유료 API 지출 상한.** 이미지 생성 등 유료 호출은 `npm run spend -- cap <slug> <USD>` 상한 안에서만 실행하며, 상한 초과나 키 미설정 시 `ShapeSprite` 폴백으로 진행합니다.
7. **Windows PowerShell 안전.** 파일 작성·수정은 편집 도구를 쓰고(UTF-8 BOM 및 `>` 리다이렉트 금지), 셸은 한 번에 한 명령씩 실행합니다.
8. **자연어 품질 게이트(독립 2인 감독 자동 발동).** 사용자가 스킬·에이전트 이름을 말하지 않아도 "S급/95+/100점/GOTY/냉정하게 채점/깐깐하게 검수/전수 검수/끝까지 고도화·디벨롭/전문가 검토" 같은 자연어로 높은 완성도를 지시하면 작성자 자체 채점을 금지하고 자동으로 `.agents/skills/studio-critic-loop/SKILL.md`와 직교 2인 감독(`.agents/plugins/studio-critics/`) 반려 루프·회귀 테스트 잠금을 실행합니다.

## 주요 CLI

| 명령 | 역할 |
| --- | --- |
| `npm run setup` / `npm run doctor` | `.cache/`에 Godot 4.7.2·uv·godot-ai·Steam MCP 설치 및 환경 점검 |
| `npm run scaffold -- <slug> [--name "이름"]` | 새 게임 프로젝트 생성(`projects/<slug>/`) |
| `npm run check -- <slug> [--fast \| --tests \| --strict-l10n]` | 린트·데이터·씬 참조·엔진(임포트/파싱/부팅)·헤드리스 동작 테스트(`--strict-l10n` 시 다국어 공백 금지) |
| `npm run capture -- <slug> [--frames 30,120]` | 오프스크린 고정 FPS GPU 스크린샷 캡처(시각 검증 필요 시에만 실행) |
| `npm run data -- <validate\|list\|get\|set> <slug>` | 데이터 표 조회·검증·핫리로드 값 수정 |
| `npm run art -- <style\|pick\|gen\|prep\|palette> <slug>` | 스타일 앵커 기반 아트 생성·Oklab 팔레트·격자 정리 |
| `npm run audio -- add <slug> ...` / `tools/dev/*-synth.mjs` | 오디오 등록 및 절차적 WAV(BGM/SFX) 합성 |
| `npm run spend -- <status\|cap> <slug>` | 유료 API 지출 조회 및 상한 설정 |
| `npm run checkpoint -- <create\|list\|diff\|restore> <slug>` | 프로젝트 전용 체크포인트 관리 |
| `npm run export -- <templates\|build\|check> <slug>` | Windows 출시 빌드 생성 및 출시 검사 |
| `npm run validate` / `npm test` | 스튜디오 컨텍스트 예산·스킬 형식 검증 및 도구 테스트 |

워크스페이스의 git 커밋·푸시는 요청이 있을 때만 실행합니다.
