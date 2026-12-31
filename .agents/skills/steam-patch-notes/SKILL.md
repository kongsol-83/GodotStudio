---
name: steam-patch-notes
description: Steam 새 빌드 업로드 시 Git 커밋과 push-log.md를 읽어 한국어·영어 Steam BBCode 패치노트를 자동 작성·아카이빙·클립보드 복사하고 릴리스 태그로 GitHub Actions까지 연동하는 워크플로.
---

# Steam Patch Notes Workflow

Steamworks 새 빌드(데모/본편) 업로드 전후로 Git 이력에서 플레이어 친화적인 Steam BBCode 패치노트(`ko`/`en`)를 자동 생성한다.

## 1. 로컬 원클릭 실행 (권장)

1. 변경사항 커밋 완료 확인(`git -C projects/<slug> status --short`).
2. 패치노트 자동 생성 + 클립보드 복사 (+ `demo-build` 브랜치 한 세트 전달):
   - 데모 빌드 + `demo-build` 브랜치(ZIP + `README.md` + `PATCH_NOTES_KO.txt` + `PATCH_NOTES_EN.txt`) 원격 푸시까지 한 번에:
     `npm run patchnotes -- <slug> --demo --tag demo-v0.1.x --push-demo-branch`
   - 로컬 패치노트만 미리 생성: `npm run patchnotes -- <slug> --demo`
   - 본편 빌드: `npm run patchnotes -- <slug>`
   - 영어 BBCode 복사 필요 시: `--copy en` (기본 `ko`, 오프라인 강제 시 `--no-ai`)
3. 결과물 위치:
   - 아카이브: `projects/<slug>/docs/patch-notes/<YYYY-MM-DD>-<version>.md`
   - Steam 붙여넣기용: `projects/<slug>/docs/patch-notes/latest-steam-ko.txt`, `latest-steam-en.txt`
   - `demo-build` 브랜치(퍼블리셔 전달용): `<slug>-demo-win64.zip`, `README.md`, `PATCH_NOTES_KO.txt`, `PATCH_NOTES_EN.txt`
   - 기준 커밋 상태: `projects/<slug>/docs/patch-notes/.state.json` (`--tag` 또는 `--mark-released` 시 갱신)

## 2. Git 태그 푸시 → GitHub Actions 자동 연동

- `projects/<slug>` 저장소에 태그를 푸시하면 `.github/workflows/patch-notes.yml`이 자동 실행된다.
  - 데모: `git -C projects/<slug> push origin demo-v0.1.x`
  - 본편: `git -C projects/<slug> push origin v0.1.x`
- Actions가 직전 태그~현재 태그 커밋 + `docs/push-log.md`를 Gemini(미설정 시 규칙 기반 폴백)로 다듬어 **GitHub Release Draft**와 `steam-patchnotes-ko/en.txt` 아티팩트를 자동 생성한다.

## 3. Steamworks 게시 마감 (10초)

1. Steamworks → SteamPipe → 빌드(Builds)에서 새 빌드를 `default` 브랜치에 라이브 설정(Set Build Live).
2. 직후 노출되는 **패치 노트 게시(Post Patch Notes)** 클릭 → 클립보드에 복사된 한국어 BBCode 붙여넣기(`Ctrl+V`), 영어 탭에 `latest-steam-en.txt` 붙여넣기 후 게시(Publish).
