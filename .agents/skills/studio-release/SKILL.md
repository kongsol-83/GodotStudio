---
name: studio-release
description: Windows 출시 빌드 생성 및 최종 품질 점검. export 템플릿 확인, Windows 내보내기, .pck 미사용 에셋 감사, 다국어 문자열 점검, 최종 체크포인트를 다룬다. 출시 패키징 요청 시 읽는다.
---

# Studio Release

## 1. 사전 게이트

1. 전체 검증 및 다국어 엄격 게이트 통과 확인: `npm run check -- <slug> --strict-l10n` (`LINT`, `DATA`, `SCENES`, `ENGINE`, `TESTS` 전부 PASS + 미번역 다국어 공백 0건).
2. 다국어 지원 프로젝트라면 지원 언어별 로케일 점검: `node tools/dev/strings-locale.mjs <slug> en` (`ja`, `zh_cn`, `zh_tw` 등 전체 지원 언어의 누락 번역·포맷 자리표시자 불일치 검사 후 미번역 행을 일괄 채움).
3. 필요 시 최종 릴리즈 화면 확인용 `npm run capture -- <slug>` 실행.
4. `npm run export -- templates`로 Godot 4.7.2 Windows 내보내기 템플릿 설치 여부 확인.

## 2. Windows 빌드 및 감사

1. 빌드 생성: `npm run export -- windows <slug>`
   - `export-strip`이 `_mcp_game_helper`와 `godot_ai` 스튜디오 전용 애드온을 자동 제거한다.
   - 빌드 옆 `data/` 폴더 외부 데이터 핫리로드 동작과 실행 부팅을 검증한다.
2. 패키지 크기·고아 에셋 감사: `node tools/dev/build-size.mjs <slug>`
   - `assets.csv`에 등록되지 않은 파일이 `.pck`에 들어 있으면 정리한다.
3. 완료 후 `npm run checkpoint -- save <slug> "release-windows"`로 태그성 체크포인트를 남긴다.
