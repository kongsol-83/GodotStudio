---
name: crow-bug-triage
description: 까마-디(crow-hoard) 버그·크래시 리포트(`CR-....crowdiag.txt`, Google Drive 링크, GitHub Issue) 자동 다운로드·E2E 복호화·원인 분석 및 주간 합산 리포트 워크플로. 사용자가 `CR-*.crowdiag.txt` 링크를 던지거나 새 버그 리포트 확인·주간 집계를 요청할 때 읽는다.
---

# Crow Bug Triage (`crow-hoard`)

## 1. 시스템 구성 (SSOT)

- **Google Drive 아카이브 폴더**: `CrowHoard_BugReports` (암호화 번들 `CR-*.crowdiag.txt` + 스크린샷 `CR-*.png`)
- **개발자 전용 개인키(비공개)**: `projects/crow-hoard/.studio/secrets/feedback_private.pem` (`.gitignore` 보호)
- **게임 공개키·엔드포인트 설정**: `projects/crow-hoard/game/data/feedback.csv` (`feedback.endpoint`, `feedback.public_key_b64`)
- **GAS 중계기 / GitHub Actions**: `tools/feedback/gas-relay.gs` → `.github/workflows/bug-report-triage.yml` (실시간 이슈 + Gemini) & `.github/workflows/weekly-bug-digest.yml` (매주 금요일 18:00 KST 자동 주간 합산 이슈)
- **처리 상태 기록**: `projects/crow-hoard/.studio/bug-triage-state.json` (`seen_ids`, `last_digest_utc`)
- **저장소 이전**: 게임 재빌드 없이 GAS 스크립트 속성 `GITHUB_REPO`만 변경하고 워크플로 파일만 새 저장소로 복사.

## 2. 단건 리포트 즉시 복호화·분석 (`CR-*.crowdiag.txt` 또는 Drive 링크)

1. Google Drive URL(`/d/<FILE_ID>/`)이면 먼저 내려받는다:
   ```bash
   gdrive readonly download <FILE_ID> --out projects/crow-hoard/.studio/reports-inbox/<FILE_ID>.crowdiag.txt
   ```
2. 1줄 복호화로 원본 파일 6~7종 복원:
   ```bash
   npm run bugreport -- unpack crow-hoard <파일경로>
   ```
   - 출력 폴더(`projects/crow-hoard/.studio/reports-unpacked/<report_id>/`):
     - `report_summary.txt`, `meta.json`, `save.json`, `settings.json`, `godot.log`, `screenshot.png`, (크래시 시) `crash_report.json`
3. 복원된 `report_summary.txt`, `crash_report.json`, `godot.log`, `save.json`, `screenshot.png`를 직접 열어 원인을 진단하고 코드 수정·회귀 테스트로 이어간다.

## 3. 신규 리포트 일괄 수집 & 주간 합산 리포트

1. Google Drive `CrowHoard_BugReports` 폴더 ID 조회 및 목록 확인:
   ```bash
   gdrive readonly search --name-contains "CrowHoard_BugReports"
   gdrive readonly ls <FOLDER_ID>
   ```
2. `projects/crow-hoard/.studio/bug-triage-state.json`의 `seen_ids`에 없는 신규 `CR-*.crowdiag.txt` 파일만 내려받아 각각 `npm run bugreport -- unpack crow-hoard <파일>` 실행.
3. 주간 합산 마크다운 생성 및 처리 완료 표시:
   ```bash
   npm run bugreport -- digest crow-hoard --write-md --mark-seen
   ```
   - 결과 저장 경로: `projects/crow-hoard/docs/reports/weekly-bugs-YYYY-MM-DD.md`
4. 크래시(`crash`) → 버그(`bug`) → 번역(`l10n`) → 건의(`suggestion`) 우선순위로 묶어 핵심 원인·반복 패턴·추천 수정 순서를 한국어로 보고한다.
