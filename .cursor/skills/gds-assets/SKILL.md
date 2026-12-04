---
name: gds-assets
description: 아트와 오디오 에셋을 만들고 등록하는 방법. 스타일 기준 이미지 확정, 유료 이미지 API 의 지출 상한, assets.csv 등록과 출처, 도형 대체. 에셋을 만들거나 고를 때 읽는다.
---

# 에셋

## 원칙

- 에셋은 `assets.csv` 의 ID 로 부른다. 코드에 경로를 쓰지 않는다
- 파일이 없거나 유료 호출이 거부되면 `ShapeSprite` 가 도형으로 그린다. 에셋이 없다고 일을 멈추지 않는다
- 유료 호출은 원장의 지출 상한(`design/gdd/scope.md` 의 `- 유료 에셋 예산: $N`, 잠글 때 원장에 들어간다) 안에서만 한다. 상한이 없으면 유료 호출은 0 이다
- 출처와 라이선스를 `assets.csv` 의 source, license 에 남긴다

## 스타일 기준 이미지

킥오프에서 CD 가 고른다. 킥오프에서 고르지 않았는데 아트가 처음 들어가는 마일스톤에 닿으면, 실행 구간의 "다음 마일스톤 계획"에서 `gds-game-director` 가 `art.md` 의 방향에 가장 가까운 후보를 고르고 `decisions.md` 에 `[CD 영역]` 으로 고른 이유와 뒤집는 방법(`art pick` 을 다른 후보로 다시 돌린다)을 남긴다. 실행은 CD 를 기다리지 않는다.

1. 프롬프트를 편집 도구로 `scratch/style-prompt.txt` 에 쓴다. `design/gdd/art.md` 의 방향을 따른다. 아트 레퍼런스 브리프(`design/research/` 의 `kind: art-reference`)가 있으면 `[확인]` 과 `[인용]` 발견의 "가져올 것"을 속성 문장(팔레트의 색 수, 외곽선, 명암 단계, 스프라이트 크기)으로 옮긴다. 작가나 작품 이름은 프롬프트에 넣지 않는다. CD 가 화풍을 말로만 줬고 브리프가 없으면 후보를 뽑기 전에 `gds-researcher` 에게 `art-reference` 조사를 맡긴다(`.cursor/skills/gds-research/SKILL.md`). 후보 한 벌이 유료 호출 세 번이라 조사 한 번이 더 싸다
2. `npm run art -- style <slug> --prompt-file scratch/style-prompt.txt --count 3` — 후보가 `.studio/style-candidates/<시각>/` 에 생긴다
3. 킥오프에서는 후보 이미지를 보여 주고 AskQuestion 으로 고르게 한다. 실행 구간에서는 디렉터가 고른다
4. `npm run art -- pick <slug> <고른 파일>` → `design/gdd/art/style-anchor.png`. `art.md` 에 경로와 고른 이유를 적는다. 킥오프에서는 다시 잠그고, 실행 구간에서는 `advance` 가 잠근다

## 에셋 만들기 (gds-asset-artist)

1. 비용 확인: `npm run art -- gen <slug> <id> --prompt-file <f> --dry-run`
2. 생성: `npm run art -- gen <slug> <id> --prompt-file <f> [--transparent]` — 기준 이미지를 앵커로 넘겨 화풍을 맞춘다. `game/assets/images/<id>.png` 에 저장하고 `assets.csv` 에 등록하고 지출을 원장에 기록한다
3. `npm run data -- validate <slug>`
4. 쓰는 쪽은 `ShapeSprite.asset_id` 또는 `StudioData.asset("<id>")`

## 오디오 (gds-audio-designer)

- `npm run audio -- add <slug> <id> <파일> --source "<출처>" --license "<라이선스>"` — `game/assets/audio/` 로 복사하고 등록한다
- 유료 오디오 생성기는 `studio.config.json` 의 `paid.audio.provider` 가 설정된 경우에만 쓴다(기본 없음)
- 볼륨과 재생 조건은 데이터 키로 읽는다

## 이미 들어간 에셋 교체

- 이미 있는 에셋 ID 로 바꿔 끼우는 것은 `assets.csv` 의 path 수정이다(튠 레인, 빌드 없음)
- 새 파일로 교체하면 개발 중에는 에디터가 자동으로 가져오고, 내보낸 빌드는 다시 내보낸다
