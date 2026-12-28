---
trigger: model_decision
description: 사용자가 "종합 평가 리포트", "중간 리포트", "프로젝트 평가 리포트", "마일스톤 리포트", "현황 분석 HTML 리포트" 등을 요청하면 자동으로 `studio-report` 스킬을 적용해 정량 실측·독립 4인 에이전트 평가·컴팩트 시각화 단독 HTML을 작성하고 `projects/<slug>/docs/reports/`에 수집한다.
---

# Project Evaluation Report Standard (자동 발동)

사용자가 프로젝트의 중간·마일스톤·종합 평가 리포트를 요청하면 `.agents/skills/studio-report/SKILL.md`를 즉시 읽고 아래 불변식을 따른다.

1. **수집 경로 고정**: 결과 HTML은 반드시 `projects/<slug>/docs/reports/YYYY-MM-DD-<kind>-report.html`에 저장한다(`docs/reports/` 자동 생성).
2. **실측 + 독립 4인 평가**: 작업시간·비용·어셋·코드(자체 vs 외부 `addons/` 분리)·게임 분량은 스크립트로 디스크 실측하고, `npm run check -- <slug>`와 4인 감독(`studio-craft-director`, `studio-systems-auditor`, `studio-goty-critic`, `studio-pixel-director`) 병렬 평가(자체 채점 금지)를 반영한다.
3. **컴팩트 시각화 단독 HTML**: 외부 CDN 없는 오프라인 단일 파일(인라인 SVG 차트 + base64 실물 캡처/어셋 다크 스테이지 + 필터 탭 + `word-break: keep-all` + 인쇄 대응)로 제작하며, AI식 서론·찬사·과한 번역투를 제거한다.
4. **브라우저 실렌더링 검수 필수**: 임시 로컬 서버 + `browser` 서브에이전트로 클리핑·오버플로·말줄임·탭 동작을 실검수한 뒤 서버를 종료하고 보고한다.
