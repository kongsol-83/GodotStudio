---
name: studio-assets
description: 일관된 아트 디렉션과 오디오 에셋 파이프라인. 스타일 앵커 확정, Oklab 팔레트·픽셀 격자 정리, 유료 지출 상한 보호, 절차적 BGM/SFX 합성, 인게임 시각 확인을 다룬다. 에셋 생성·교체·스타일 통일 작업 시 읽는다.
---

# Studio Assets

단발성 에셋 생성이 아니라 **스타일 타깃 잠금 → 일관된 에셋군 제작 → 결정론적 정규화 → 인게임 캡처 검증** 순서로 작업한다.

## 1. 지출 상한과 폴백 원칙

- 유료 호출 전 `npm run spend -- status <slug>`로 잔여 상한을 확인한다. 상한 설정은 `npm run spend -- cap <slug> <USD>`.
- 상한 초과 또는 API 키 미설정 시 멈추지 않고 `ShapeSprite` 도형 폴백 또는 절차적 합성(`bgm-synth`, `sfx-synth`)으로 진행한다.
- 모든 에셋은 `game/data/assets.csv`에 `id,path,kind,source,license`를 등록하고, 코드에서는 `StudioData.asset("<id>")`로만 부른다.

## 2. 아트 스타일 잠금 (`style-anchor.png`)

1. `scratch/style-prompt.txt`에 팔레트 수, 외곽선 굵기, 명암 단계, 시점, 배경/실루엣 대비를 구체적 속성으로 적는다(작가/작품명 금지).
2. `npm run art -- style <slug> --prompt-file scratch/style-prompt.txt --count 3 --dry-run`으로 비용 확인 후 생성.
3. 후보 PNG를 직접 눈으로 비교하거나 CD에게 선택받아 확정:
   `npm run art -- pick <slug> <선택한 png>` → `design/gdd/art/style-anchor.png`.
4. 픽셀 아트 프로젝트는 팔레트 추출:
   `npm run art -- palette <slug> --colors 32` → `design/gdd/art/palette.hex` (필요 시 수동 보정) 및 `design/gdd/art/sprite-kinds.csv`(`kind,width,height,mode,anchor`) 작성.

## 3. 스프라이트 생성 및 결정론적 정리

- 비용 확인: `npm run art -- gen <slug> <id> --prompt-file <f> [--kind <종류>] [--transparent] --dry-run`
- 생성+정리: `npm run art -- gen <slug> <id> --prompt-file <f> --kind <종류> --transparent`
  - 원본은 `.studio/art-src/<id>.png`에 보존되고, Oklab 팔레트·격자 정규화 결과만 `game/assets/images/<id>.png`로 들어간다.
- 무료 재정리(유료 호출 없음): `npm run art -- prep <slug> <id> --kind <종류> [--cell <화소>]`
  - `prep`이 격자 크기를 의심해 멈추면 원본을 확대해 외곽선 화소 폭을 잰 뒤 `--cell`을 명시한다.

## 4. 절차적 오디오 (무비용 · 즉시 등록)

유료 오디오 API 없이도 완성도 높은 사운드를 만든다.

- **효과음**: 레시피 JSON 작성 → `node tools/dev/sfx-synth.mjs make <recipe.json> <out-dir> --register <slug>`
- **배경음(심리스 루프)**: 곡 JSON 작성 → `node tools/dev/bgm-synth.mjs <song.json> <out-dir> --register <slug>`
- **겹침 피크 검증**: `node tools/dev/sfx-mix.mjs <wav1>:100:0 <wav2>:80:60`
- 외부 라이선스 파일 등록: `npm run audio -- add <slug> <id> <file> --source "<출처>" --license "<라이선스>"`

## 5. 인게임 검증 (시각 확인 필요 시)

에셋을 넣은 뒤 `npm run data -- validate <slug>`로 등록·경로를 확인하고, 새 스프라이트·비율·배경 대비·스타일 일관성 확인이 필요할 때 `npm run capture -- <slug> --frames 60`을 돌려 PNG를 직접 점검한다.
