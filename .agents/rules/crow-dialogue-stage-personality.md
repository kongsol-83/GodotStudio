---
trigger: always_on
description: 까마귀 관련 모든 대사·말풍선·반응·추억 문구를 작성하거나 수정할 때 반드시 진화 4단계(미각성/유체/성장체/완전체)와 성격(4기질/7분화/16 MBTI)에 맞춰 분화하도록 강제하는 영구 규약.
---

# Crow Dialogue Standard: 진화 단계 × 성격 분화 필수 규약

`crow-hoard`에서 까마귀가 말하거나 까마귀의 반응·추억·장난·상호작용을 표현하는 **모든 신규·수정 대사**(말풍선, 돌발 이벤트, 4번째 벽 소품/돌멩이/포스트잇, 트레이 메뉴, 구역 인프라, 모먼트, 튜토리얼/안내 등)는 **단일 공용 문장으로 두지 않고 반드시 진화 단계와 성격에 맞춰 분화**한다.

## 1. 진화 4단계 화법 기준 (`CrowGrowth.speech_stage()`)

| 단계 | 대상 형태 | 화법 규칙 | 키 규약 |
| --- | --- | --- | --- |
| **Lv.1~2 `raw`** | `evo_01_crow`, `evo_02_chip` | **자연어(사람 말) 0건 엄수.** 순수 조류 울음(`까악`, `깍`, `꾸르륵`, `끼륵`) + 조류 생태 바디랭귀지 지문`(...)`만 허용 | `*.<quad>.pre` / `CrowSpeech.RAW_POOLS` |
| **Lv.3 `juvenile`** | `t1_*` (10종) | 어눌한 짧은 단어·끊어 말하기 + 새 울음(`까악`, `꾸륵`, `깍`) 혼용 | `*.<quad>.juv` / `CrowSpeech.JUV_QUAD_POOLS` |
| **Lv.4~7 `teen`** | `t2_*` (10종) | 자연스러운 사춘기 구어체 + 4기질 성격 개성 반영 | `*.<quad>.teen` / `CrowSpeech.TEEN_QUAD_POOLS` |
| **Lv.8~10 `mbti`** | `t3_*` (10종) | 완성된 성격 화법(**7분화 `ef/if/etj/etp/intj/itj/itp`** 또는 **16 MBTI**) | `*.<subquad>.mbti` / `CrowSpeech.MBTI_SUBQUAD_POOLS` |

## 2. 성격 분화 기준 (`CrowSpeech.voice_quad()` / `voice_subquad()`)

- **4기질 (`raw` / `juvenile` / `teen`)**:
  - `ef` (발랄·다정): 밝고 즉각적인 애정·신남
  - `if` (온화·섬세): 조용하고 다정한 여운·수줍음
  - `et` (당돌·주도): 자신감·으쓱함·추진력
  - `it` (냉철·관찰): 차분한 분석·간결한 관찰
- **완전체 7분화 (`mbti`)**:
  - `ef` / `if` / `etj`(단호·지휘) / `etp`(장난·위트) / `intj`(전략·냉철 반말) / **`itj`(ISTJ — 반드시 정중한 하십시오체 `~입니다/습니다`)** / `itp`(느긋·탐구)
- **단일 정적 키 직접 출력 금지**: `StudioData.text("...")`나 `show_at("...")`에 고정 키를 바로 넘기지 말고 반드시 `CrowSpeech.pick(...)`, `FourthWall.speech_key(...)`, `OddEvents.text_key(...)` 등 **단계×성격 리졸버**를 경유한다.

## 3. 회귀 테스트 의무

신규 까마귀 대사/상호작용 추가 시 `game/tests/test_*.gd`에 아래 3가지를 반드시 잠근다.
1. `Lv.1~2 raw`에서 자연어 누수 0건(`.pre` 통과 및 `CrowBubble.sanitize_pre_evo_line` 일치)
2. 4단계(`raw` ≠ `juvenile` ≠ `teen` ≠ `mbti`) 및 기질(`ef`/`if`/`et`/`it`)·완전체(`ISTJ` 하십시오체) 간 실제 분화 확인
3. 치환 포맷(`%d`, `%s`)이 있으면 모든 분화 키에서 동일한 포맷 유지
