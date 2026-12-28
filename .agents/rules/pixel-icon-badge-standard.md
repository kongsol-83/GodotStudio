---
trigger: always_on
description: 전봇대 장식·골목 동료·아이템·상점 품목·배지·UI 카드 등 신규 항목을 추가할 때 단순 색깔 네모(ColorRect) 대신 반드시 22x22 픽셀 아트 도트 아이콘 배지와 자동 커버리지 테스트·GPU 실렌더링 검수까지 함께 적용하도록 강제하는 영구 규약.
---

# Pixel Icon Badge Standard: 신규 항목 도트 아이콘 배지 필수 규약

`crow-hoard`에 **새로운 전봇대 장식, 골목 동료, 상점 품목, 보물, 업그레이드, 업적·배지, UI 카드/목록 항목**을 추가할 때는 **단순 색깔 네모(`ColorRect`) 스와치·임시 사각형 폴백을 절대 사용하지 않고**, 반드시 전용 **픽셀 아트 도트 아이콘 배지**와 **회귀 테스트·GPU 실렌더링 확인**까지 한 묶음으로 처리한다.

## 1. 아이콘 제작·배치 기준

- **`ColorRect` 아이콘 전면 금지**: `ColorRect`는 1px 구분선, 셰이더 오버레이, 배경판에만 허용한다. 목록 카드·슬롯·버튼의 대표 아이콘으로 단색 네모를 두지 않는다.
- **표준 22×22 도트 아이콘 배지 규격**:
  - `design/gdd/art/palette.hex` 공식 팔레트와 1px 외곽선(`#0d0c27`), 이진 알파(`TEXTURE_FILTER_NEAREST`), 밤하늘 배지 프레임(`#12112a` + 테마 테두리)을 일관 적용한다.
  - 미해금 히든 항목은 `?` 픽셀 엠블럼(`PoleDecorArt.GRID_MYSTERY`) 등 명확한 봉인 아이콘으로 처리한다.

## 2. 유형별 필수 등록 체크리스트

| 추가 대상 | 필수 등록 위치 (SSOT) |
| --- | --- |
| **신규 전봇대 장식** | `pole_decor.csv` + `PoleDecorArt.draw_decor()` + `PoleDecorArt.ICON_OFFSETS` (`has_decor_icon()` 통과) |
| **신규 골목 동료** | `Companions.ROSTER` + `PoleDecorArt.COMPANION_ICON_IDS` + 12×12 도트 격자 & `draw_companion_icon_badge()` (`has_companion_icon()` 통과) |
| **신규 보물·간식·도구·UI 아이콘** | `assets.csv` 전용 픽셀 PNG 등록 또는 `PoleDecorArt` 계열 전용 픽셀 배지 렌더러 구현 |

## 3. 자동 검증 및 GPU 시각 검수 의무

신규 아이콘이 추가되면 아래 2가지를 반드시 완료한 뒤 마감한다.
1. **헤드리스 자동 커버리지 검증** (`npm run check -- crow-hoard`): `test_pole_decor_and_companion_pixel_icons_replace_color_squares`에서 신규 ID의 아이콘 등록 여부(`has_decor_icon` / `has_companion_icon`) 및 UI 카드 내 `ColorRect` 스와치 **0건** 확인.
2. **GPU 실렌더링 검수** (`npm run capture -- crow-hoard`): 새 아이콘이 실제로 들어간 탭/창을 GPU로 캡처해 잘림·쏠림·배경 대비·픽셀 깨짐을 육안 확인한다.
