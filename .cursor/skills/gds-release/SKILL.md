---
name: gds-release
description: Windows 빌드 내보내기와 출시 검사. 스튜디오 전용 애드온과 게임 헬퍼 제외, 외부 데이터 폴더, 용량 예산. 출시나 CD 배포용 빌드를 만들 때 읽는다.
---

# 출시

## 처음 한 번

`npm run export -- templates` — Godot 내보내기 템플릿(Windows)을 `.cache/` 에 받는다(약 1.3GB 내려받고 Windows 파일만 남긴다).

## 빌드

`npm run export -- build <slug> [--release]`

- 게임 폴더의 사본(`.studio/export/staging`)에서 내보낸다. 사본에서는 `addons/godot_ai` 를 빼고 project.godot 의 `_mcp_game_helper` 오토로드와 플러그인 등록을 지운다. 원본 게임 폴더는 바뀌지 않는다
- `--release` 는 `studio_release` 기능 태그를 켠다. 튜닝 패널, CD 메모, 핫리로드가 꺼진다
- 결과: `projects/<slug>/build/windows/<slug>.exe`, `.console.exe`, `.pck`, 그리고 실행 파일 옆 `data/`

## 외부 데이터 폴더

내보낸 빌드는 실행 파일 옆 `data/` 의 CSV 를 읽는다. 값, 문구, 콘텐츠 행, 이미 들어 있는 에셋으로의 교체는 이 폴더만 고치면 재내보내기 없이 반영된다. 새 에셋 파일은 다시 내보낸다. 웹 빌드에는 외부 데이터 폴더가 없다.

## 출시 검사

`npm run export -- check <slug>` — 결과는 `.studio/evidence/_release/<n>/result.json`

| 항목 | 보는 것 |
| --- | --- |
| BOOT | 내보낸 실행 파일이 헤드리스로 오류 없이 뜬다 |
| SIZE | 빌드 폴더가 `studio.config.json` 의 `release.budgetMB` 이하 |
| STUDIO_ONLY_EXCLUDED | .pck 에 godot_ai 와 `_mcp_game_helper` 가 없다 |
| EXTERNAL_DATA | 옆 `data/` 의 숫자 키 하나를 바꿔 실행하면 게임이 바뀐 값을 읽는다(검사 뒤 되돌린다) |

## 하지 않는 것

업로드, 배포, 푸시. 빌드 경로와 검사 결과만 보고한다.
