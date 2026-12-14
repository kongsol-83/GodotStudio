---
name: studio-tune
description: 코드 빌드 없이 CSV 데이터 표만으로 게임 밸런스·조작감·문구·색상을 조정한다. CD의 F9 메모(cd-notes/)와 F10 튜닝 이력(tuning-log.csv)을 해석해 반영할 때 읽는다.
---

# Studio Tune

값 수정으로 해결되는 요청은 코드를 건드리지 않는다. CSV 수정은 실행 중인 게임에 `StudioData`가 즉시 핫리로드한다.

## 1. 현황 읽기

- 표와 키 확인: `npm run data -- list <slug>` / `npm run data -- list <slug> <표>` / `npm run data -- get <slug> <key>`
- CD 피드백 확인: `projects/<slug>/cd-notes/`(스크린샷 + 당시 `StudioProbe` 상태)와 `projects/<slug>/.studio/tuning-log.csv`.
  - 값이 `min`/`max` 끝에 붙어 있다면 CD가 범위를 더 넓히고 싶어 한다는 신호다.

## 2. 값 수정과 검증

1. 단일 값 수정: `npm run data -- set <slug> <key> <value>`
   - `#ff0000`처럼 `#`으로 시작하는 색상은 PowerShell 주석 방지를 위해 `"#ff0000"`으로 감싼다.
   - `set`은 범위 검증 + `tuning-log.csv` 기록 + 데이터 검증을 함께 수행한다.
2. 행 표(적, 무기, 카드, 문구 등) 대량 수정은 편집 도구로 `game/data/*.csv`를 직접 수정한 뒤 `npm run data -- validate <slug>` 실행.
3. 변경 후 `npm run check -- <slug> --fast` (필요 시 `--tests`)로 참조·범위·밸런스 불변식이 깨지지 않았는지 확인한다.

## 3. 튠 레인의 경계

- 새 규칙, 새 입력, 새 UI 요소가 필요하면 튠 레인이 아니다. `studio-build`로 전환해 구현·테스트한다.
