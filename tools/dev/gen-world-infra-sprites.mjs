// 사용법: node tools/dev/gen-world-infra-sprites.mjs
// 반짝 까마귀(Crow Hoard) 가로 파노라마 확장용 38색 잠금 픽셀 아트 15종(환경 구조물 8 + 평탄화 지평선 3 + 경계 브릿지 4)
// 및 명암 듀얼 배경 컨택트 시트 생성기. 모든 픽셀은 PAL(design/gdd/art/palette.hex) 38색과 이진 알파(0/255)만 사용한다.
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from '../lib/png.mjs';
import { PAL, VALID_HEX_SET, PixelCanvas } from './tray-sprites-lib.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const IMG_DIR = path.join(ROOT, 'projects', 'crow-hoard', 'game', 'assets', 'images');
const EVIDENCE_DIR = path.join(ROOT, 'projects', 'crow-hoard', '.studio', 'evidence');

function make(w, h) {
  return new PixelCanvas(w, h);
}

// 공통: 콘크리트/강철 하단 경고 띠 밑동
function drawPoleBase(c, cx, bottomY, halfW) {
  const bw = halfW * 2;
  c.fillRect(cx - halfW - 1, bottomY - 12, bw + 2, 12, PAL.OUTLINE);
  c.fillRect(cx - halfW, bottomY - 11, bw, 10, PAL.DARK3);
  c.fillRect(cx - halfW + 1, bottomY - 11, 2, 10, PAL.MID1);
  for (let y = bottomY - 9; y <= bottomY - 4; y++) {
    for (let x = cx - halfW + 1; x < cx + halfW - 1; x++) {
      if (((x + y) & 3) < 2) c.px(x, y, PAL.GOLD1);
    }
  }
  c.fillRect(cx - halfW - 2, bottomY - 2, bw + 4, 2, PAL.OUTLINE);
  c.fillRect(cx - halfW - 1, bottomY - 3, bw + 2, 1, PAL.MID2);
}

// 공통: 콘크리트 전봇대 기둥 + 상단 외곽선 캡 + 승주 볼트(발판) + 음영
function drawConcreteShaft(c, cx, topY, bottomY, width = 8) {
  const lx = cx - Math.floor(width / 2);
  c.fillRect(lx - 1, topY - 1, width + 2, bottomY - topY + 1, PAL.OUTLINE);
  c.fillRect(lx, topY, width, bottomY - topY, PAL.DARK4);
  c.fillRect(lx, topY, 2, bottomY - topY, PAL.MID1);
  c.fillRect(lx + 1, topY, 1, bottomY - topY, PAL.SILV1);
  c.fillRect(lx + width - 2, topY, 2, bottomY - topY, PAL.DARK2);
  for (let y = topY + 26; y < bottomY - 18; y += 22) {
    c.fillRect(lx - 1, y, width + 2, 2, PAL.DARK1);
    c.fillRect(lx, y, width, 1, PAL.MID2);
    const side = ((Math.floor(y / 22) & 1) === 0) ? -1 : 1;
    const bx = side < 0 ? lx - 3 : lx + width;
    c.fillRect(bx, y + 8, 3, 2, PAL.OUTLINE);
    c.fillRect(bx + (side < 0 ? 1 : 0), y + 8, 2, 1, PAL.SILV1);
  }
}

// 공통: 세라믹 애자(insulator) 1개 (꼭대기 y - 4 .. 바닥 y)
function drawInsulator(c, x, y, tint = PAL.CYAN3) {
  c.fillRect(x - 1, y - 4, 3, 5, PAL.OUTLINE);
  c.px(x, y - 3, PAL.SILV2);
  c.px(x, y - 2, PAL.MID2);
  c.px(x, y - 1, tint);
}

// 공통: 가로대(cross-arm) + 대각선 지지 버팀대 + 양쪽 애자 4개 (외측 ±(halfSpan-2), 내측 ±(halfSpan-7), 애자 중심 Y = y - 4)
function drawCrossArm(c, cx, y, halfSpan, tintL = PAL.PINK2, tintR = PAL.CYAN3) {
  const x0 = cx - halfSpan;
  const w = halfSpan * 2 + 1;
  c.line(cx - Math.floor(halfSpan * 0.62), y + 2, cx - 3, y + 12, PAL.OUTLINE, 2);
  c.line(cx + Math.floor(halfSpan * 0.62), y + 2, cx + 3, y + 12, PAL.OUTLINE, 2);
  c.line(cx - Math.floor(halfSpan * 0.62), y + 2, cx - 3, y + 11, PAL.MID1, 1);
  c.line(cx + Math.floor(halfSpan * 0.62), y + 2, cx + 3, y + 11, PAL.MID1, 1);
  c.fillRect(x0 - 1, y - 1, w + 2, 5, PAL.OUTLINE);
  c.fillRect(x0, y, w, 3, PAL.DARK4);
  c.fillRect(x0, y, w, 1, PAL.SILV1);
  c.fillRect(x0, y + 2, w, 1, PAL.DARK2);
  drawInsulator(c, x0 + 2, y - 1, tintL);
  drawInsulator(c, x0 + 7, y - 1, tintL);
  drawInsulator(c, x0 + w - 3, y - 1, tintR);
  drawInsulator(c, x0 + w - 8, y - 1, tintR);
}

// 1. alley: 표준 보조 전봇대 + 변압기통 + 따뜻한 호박색 골목 가로등 (44x316)
// 애자 앵커: 상단 외측 ±15(y=16), 상단 내측 ±10(y=16), 하단 외측 ±11(y=32)
function buildAlleyPole() {
  const w = 44, h = 316, cx = 22;
  const c = make(w, h);
  drawConcreteShaft(c, cx, 12, h - 10, 8);
  drawPoleBase(c, cx, h, 5);
  drawCrossArm(c, cx, 20, 17, PAL.PINK2, PAL.CYAN3);
  drawCrossArm(c, cx, 36, 13, PAL.MID2, PAL.CYAN2);
  // 꼭대기 피뢰침 (상단 외곽선 완결)
  c.fillRect(cx - 1, 4, 3, 9, PAL.OUTLINE);
  c.fillRect(cx, 5, 1, 7, PAL.SILV2);
  // 변압기 드럼(우측)
  c.fillRect(cx + 4, 48, 12, 18, PAL.OUTLINE);
  c.fillRect(cx + 5, 49, 10, 16, PAL.DARK4);
  c.fillRect(cx + 5, 49, 10, 2, PAL.SILV1);
  c.fillRect(cx + 6, 52, 2, 12, PAL.MID2);
  c.px(cx + 12, 55, PAL.CYAN3);
  c.fillRect(cx + 3, 52, 2, 2, PAL.SILV1);
  c.fillRect(cx + 3, 62, 2, 2, PAL.SILV1);
  // 중상단 골목 가로등 암(좌측)
  c.line(cx - 4, 138, cx - 15, 130, PAL.OUTLINE, 3);
  c.line(cx - 4, 138, cx - 15, 130, PAL.SILV1, 1);
  c.fillRect(cx - 20, 128, 9, 4, PAL.OUTLINE);
  c.fillRect(cx - 19, 129, 7, 2, PAL.MID2);
  c.fillRect(cx - 19, 131, 7, 4, PAL.OUTLINE);
  c.fillRect(cx - 18, 131, 5, 3, PAL.GOLD1);
  c.fillRect(cx - 17, 132, 3, 2, PAL.GOLD2);
  // 하단 분전함
  c.fillRect(cx - 10, 212, 7, 12, PAL.OUTLINE);
  c.fillRect(cx - 9, 213, 5, 10, PAL.DARK3);
  c.fillRect(cx - 8, 214, 3, 2, PAL.SILV1);
  c.px(cx - 7, 218, PAL.AMBER);
  return c;
}

// 2. bazaar: 시장통 네온 줄전구 상가 전주 + 현수막 등롱 (56x318)
// 애자 앵커: 상단 외측 ±21(y=18), 상단 내측 ±16(y=18), 하단 외측 ±15(y=44) — 초롱(y=29..37)과 6px 안전 이격
function buildBazaarPole() {
  const w = 56, h = 318, cx = 28;
  const c = make(w, h);
  // 따뜻한 목재-철제 혼합 기둥 (상단 1px OUTLINE 캡 마감)
  c.fillRect(cx - 5, 13, 10, h - 21, PAL.OUTLINE);
  c.fillRect(cx - 4, 14, 8, h - 22, PAL.WOOD1);
  c.fillRect(cx - 4, 14, 2, h - 22, PAL.WOOD2);
  c.fillRect(cx - 3, 14, 1, h - 22, PAL.WOOD3);
  c.fillRect(cx + 2, 14, 2, h - 22, PAL.WOOD0);
  for (let y = 58; y < h - 24; y += 26) {
    c.fillRect(cx - 5, y, 10, 3, PAL.DARK2);
    c.fillRect(cx - 4, y, 8, 1, PAL.AMBER);
  }
  drawPoleBase(c, cx, h, 6);
  // 상단 와이드 가로대(y=22) + 하단 가로대(y=48, 초롱과 충돌 ZERO)
  drawCrossArm(c, cx, 22, 23, PAL.GOLD2, PAL.PINK2);
  drawCrossArm(c, cx, 48, 17, PAL.PINK2, PAL.GOLD2);
  // 상단 붉은-황금 시장 초롱 등불 2개 (y=28..37, 하단 애자 y=43..47과 6px 안전 이격)
  for (const dx of [-19, 19]) {
    c.line(cx + dx, 25, cx + dx, 29, PAL.OUTLINE, 1);
    c.fillRect(cx + dx - 3, 29, 7, 8, PAL.OUTLINE);
    c.fillRect(cx + dx - 2, 30, 5, 6, PAL.PINK1);
    c.fillRect(cx + dx - 1, 31, 3, 4, PAL.PINK2);
    c.fillRect(cx + dx, 32, 1, 2, PAL.GOLD2);
    c.fillRect(cx + dx - 2, 30, 5, 1, PAL.GOLD1);
    c.fillRect(cx + dx - 2, 35, 5, 1, PAL.GOLD1);
  }
  // 중단 상가 세로 천막 현수막 (좌측)
  c.fillRect(cx - 17, 118, 13, 2, PAL.OUTLINE);
  c.fillRect(cx - 16, 118, 12, 1, PAL.AMBER);
  c.fillRect(cx - 16, 120, 10, 36, PAL.OUTLINE);
  c.fillRect(cx - 15, 121, 8, 34, PAL.PINK0);
  c.fillRect(cx - 14, 123, 6, 30, PAL.PINK1);
  for (const my of [128, 137, 146]) {
    c.px(cx - 11, my - 2, PAL.GOLD2);
    c.px(cx - 12, my - 1, PAL.GOLD2); c.px(cx - 10, my - 1, PAL.GOLD2);
    c.px(cx - 11, my, PAL.WHITE);
    c.px(cx - 12, my + 1, PAL.GOLD2); c.px(cx - 10, my + 1, PAL.GOLD2);
    c.px(cx - 11, my + 2, PAL.GOLD2);
  }
  // 우측 소형 찻집 네온 간판
  c.fillRect(cx + 5, 160, 14, 2, PAL.OUTLINE);
  c.fillRect(cx + 6, 162, 12, 18, PAL.OUTLINE);
  c.fillRect(cx + 7, 163, 10, 16, PAL.CYAN0);
  c.strokeRect(cx + 8, 165, 8, 12, PAL.CYAN3, 1);
  c.fillRect(cx + 10, 168, 4, 6, PAL.CYAN4);
  return c;
}

// 3. harbor: 항만 강철 송전 철탑 (High-Voltage Steel Lattice Pylon, 72x344)
// 애자 앵커: 1단 ±26(y=42), 2단 ±31(y=68), 3단 ±25(y=96) — 각 고압 현수 애자 하단 팁에 1px 정합
function buildHarborPylon() {
  const w = 72, h = 344, cx = 36;
  const c = make(w, h);
  const topY = 18;
  const botY = h - 4;
  const legHalf = (y) => {
    const t = Math.max(0, Math.min(1, (y - topY) / (botY - topY)));
    return Math.round(5 + t * t * 18 + t * 5);
  };
  const bHalf = legHalf(botY);
  c.fillRect(cx - bHalf - 4, h - 10, 11, 10, PAL.OUTLINE);
  c.fillRect(cx - bHalf - 3, h - 9, 9, 8, PAL.DARK4);
  c.fillRect(cx - bHalf - 3, h - 9, 9, 2, PAL.SILV1);
  c.fillRect(cx + bHalf - 7, h - 10, 11, 10, PAL.OUTLINE);
  c.fillRect(cx + bHalf - 6, h - 9, 9, 8, PAL.DARK4);
  c.fillRect(cx + bHalf - 6, h - 9, 9, 2, PAL.SILV1);
  const levels = [topY, 54, 94, 138, 184, 232, 282, botY - 8];
  for (let i = 0; i < levels.length - 1; i++) {
    const y0 = levels[i], y1 = levels[i + 1];
    const h0 = legHalf(y0), h1 = legHalf(y1);
    c.line(cx - h0, y0, cx + h1, y1, PAL.OUTLINE, 2);
    c.line(cx + h0, y0, cx - h1, y1, PAL.OUTLINE, 2);
    c.line(cx - h0, y0, cx + h1, y1, PAL.MID1, 1);
    c.line(cx + h0, y0, cx - h1, y1, PAL.MID2, 1);
    c.fillRect(cx - h0, y0 - 1, h0 * 2 + 1, 3, PAL.OUTLINE);
    c.fillRect(cx - h0, y0, h0 * 2 + 1, 1, PAL.SILV1);
    c.line(cx - h0, y0, cx - h1, y1, PAL.OUTLINE, 3);
    c.line(cx + h0, y0, cx + h1, y1, PAL.OUTLINE, 3);
    c.line(cx - h0, y0, cx - h1, y1, PAL.SILV2, 1);
    c.line(cx + h0, y0, cx + h1, y1, PAL.MID2, 1);
  }
  const arms = [
    { y: 34, span: 28, col: PAL.CYAN3 },
    { y: 60, span: 33, col: PAL.CYAN2 },
    { y: 88, span: 27, col: PAL.GOLD2 },
  ];
  for (const a of arms) {
    const lh = legHalf(a.y);
    c.line(cx - a.span, a.y, cx - lh, a.y - 8, PAL.OUTLINE, 2);
    c.line(cx + a.span, a.y, cx + lh, a.y - 8, PAL.OUTLINE, 2);
    c.line(cx - a.span, a.y, cx - lh, a.y - 8, PAL.SILV1, 1);
    c.line(cx + a.span, a.y, cx + lh, a.y - 8, PAL.MID2, 1);
    c.fillRect(cx - a.span - 1, a.y - 1, a.span * 2 + 3, 4, PAL.OUTLINE);
    c.fillRect(cx - a.span, a.y, a.span * 2 + 1, 2, PAL.DARK4);
    c.fillRect(cx - a.span, a.y, a.span * 2 + 1, 1, PAL.SILV1);
    for (const sx of [-a.span + 2, a.span - 2]) {
      c.fillRect(cx + sx - 1, a.y + 2, 3, 7, PAL.OUTLINE);
      c.px(cx + sx, a.y + 3, PAL.SILV2);
      c.px(cx + sx, a.y + 5, PAL.SILV2);
      c.px(cx + sx, a.y + 7, a.col);
    }
  }
  c.fillRect(cx - 11, 134, 23, 4, PAL.OUTLINE);
  c.fillRect(cx - 10, 135, 21, 2, PAL.CYAN1);
  c.fillRect(cx - 10, 135, 21, 1, PAL.CYAN3);
  c.fillRect(cx - 3, 8, 7, 10, PAL.OUTLINE);
  c.fillRect(cx - 2, 9, 5, 8, PAL.DARK4);
  c.fillRect(cx - 2, 10, 5, 4, PAL.GOLD1);
  c.fillRect(cx - 1, 11, 3, 2, PAL.GOLD2);
  c.fillRect(cx - 1, 2, 3, 7, PAL.OUTLINE);
  c.px(cx, 3, PAL.CYAN3);
  c.px(cx, 5, PAL.SILV2);
  return c;
}

// 4. neon_row: 네온 거리 홀로그램 중계주 + 세로 네온 간판 다발 (52x328)
// 애자 앵커: 상단 외측 ±19(y=18), 상단 내측 ±14(y=18), 하단 외측 ±15(y=34)
function buildNeonMast() {
  const w = 52, h = 328, cx = 26;
  const c = make(w, h);
  drawConcreteShaft(c, cx, 14, h - 10, 10);
  drawPoleBase(c, cx, h, 6);
  drawCrossArm(c, cx, 22, 21, PAL.PINK2, PAL.CYAN3);
  drawCrossArm(c, cx, 38, 17, PAL.CYAN3, PAL.PINK2);
  c.fillRect(cx - 1, 4, 3, 10, PAL.OUTLINE);
  c.fillRect(cx, 5, 1, 8, PAL.CYAN4);
  c.fillRect(cx - 5, 8, 11, 3, PAL.OUTLINE);
  c.fillRect(cx - 4, 9, 9, 1, PAL.PINK2);
  c.fillRect(cx - 18, 74, 13, 56, PAL.OUTLINE);
  c.fillRect(cx - 17, 75, 11, 54, PAL.DARK1);
  c.strokeRect(cx - 16, 76, 9, 52, PAL.PINK1, 1);
  for (let sy = 80; sy <= 120; sy += 8) {
    c.fillRect(cx - 14, sy, 5, 4, (sy % 16 === 0) ? PAL.PINK2 : PAL.PINK3);
  }
  c.fillRect(cx - 5, 84, 2, 2, PAL.SILV1);
  c.fillRect(cx - 5, 118, 2, 2, PAL.SILV1);
  c.fillRect(cx + 6, 98, 13, 46, PAL.OUTLINE);
  c.fillRect(cx + 7, 99, 11, 44, PAL.DARK1);
  c.strokeRect(cx + 8, 100, 9, 42, PAL.CYAN1, 1);
  for (let sy = 104; sy <= 136; sy += 6) {
    c.fillRect(cx + 10, sy, 5, 2, (sy % 12 === 0) ? PAL.CYAN4 : PAL.CYAN3);
  }
  c.fillRect(cx + 4, 106, 2, 2, PAL.SILV1);
  c.fillRect(cx + 4, 134, 2, 2, PAL.SILV1);
  c.fillRect(cx - 1, 54, 2, 230, PAL.CYAN0);
  for (let py = 62; py < 280; py += 18) {
    c.fillRect(cx - 1, py, 2, 4, (py % 36 === 0) ? PAL.PINK2 : PAL.CYAN3);
  }
  return c;
}

// 5. clocktower: 시계탑 황동 가스등·시보 첨탑주 (56x334)
// 애자 앵커: 상단 외측 ±20(y=28), 상단 내측 ±15(y=28), 하단 외측 ±14(y=46)
function buildClockSpire() {
  const w = 56, h = 334, cx = 28;
  const c = make(w, h);
  c.fillRect(cx - 5, 25, 10, h - 35, PAL.OUTLINE);
  c.fillRect(cx - 4, 26, 8, h - 36, PAL.DARK3);
  c.fillRect(cx - 4, 26, 2, h - 36, PAL.MID2);
  c.fillRect(cx - 1, 26, 2, h - 36, PAL.AMBER);
  c.fillRect(cx + 2, 26, 2, h - 36, PAL.DARK1);
  for (let y = 76; y < h - 28; y += 44) {
    c.fillRect(cx - 7, y, 14, 4, PAL.OUTLINE);
    c.fillRect(cx - 6, y + 1, 12, 2, PAL.AMBER);
    c.fillRect(cx - 6, y + 1, 12, 1, PAL.GOLD2);
  }
  c.fillRect(cx - 10, h - 18, 20, 18, PAL.OUTLINE);
  c.fillRect(cx - 9, h - 17, 18, 16, PAL.DARK3);
  c.fillRect(cx - 9, h - 17, 18, 2, PAL.AMBER);
  c.fillRect(cx - 7, h - 13, 14, 9, PAL.DARK2);
  c.fillRect(cx - 5, h - 11, 10, 5, PAL.WOOD1);
  drawCrossArm(c, cx, 32, 22, PAL.GOLD2, PAL.CYAN3);
  drawCrossArm(c, cx, 50, 16, PAL.AMBER, PAL.GOLD2);
  // 상단 황동 시계 메달리온(직경 17px)
  c.fillCircle(cx, 82, 9, PAL.OUTLINE);
  c.fillCircle(cx, 82, 8, PAL.AMBER);
  c.fillCircle(cx, 82, 7, PAL.GOLD2);
  c.fillCircle(cx, 82, 5, PAL.DARK2);
  c.px(cx, 78, PAL.WHITE); c.px(cx + 4, 82, PAL.WHITE);
  c.px(cx, 86, PAL.WHITE); c.px(cx - 4, 82, PAL.WHITE);
  c.line(cx, 82, cx, 79, PAL.GOLD2, 1);
  c.line(cx, 82, cx + 3, 81, PAL.WHITE, 1);
  c.px(cx, 82, PAL.GOLD1);
  // 좌/우 아치형 브래킷 황동 가스등 2개
  for (const dir of [-1, 1]) {
    const lx = cx + dir * 16;
    c.line(cx + dir * 5, 134, lx, 124, PAL.OUTLINE, 3);
    c.line(cx + dir * 5, 134, lx, 124, PAL.AMBER, 1);
    c.fillRect(lx - 4, 125, 9, 11, PAL.OUTLINE);
    c.fillRect(lx - 3, 126, 7, 2, PAL.AMBER);
    c.fillRect(lx - 3, 128, 7, 6, PAL.GOLD1);
    c.fillRect(lx - 2, 129, 5, 4, PAL.GOLD2);
    c.fillRect(lx - 1, 130, 3, 2, PAL.WHITE);
    c.fillRect(lx - 2, 134, 5, 1, PAL.DARK4);
  }
  // 최상단 고딕 첨탑 + 외곽선 완결 황금 풍향계 + 피니얼 (고아 픽셀 ZERO)
  c.fillTri(cx - 6, 26, cx + 6, 26, cx, 5, PAL.OUTLINE);
  c.fillTri(cx - 4, 25, cx + 4, 25, cx, 9, PAL.AMBER);
  c.line(cx, 8, cx, 24, PAL.GOLD2, 1);
  // 피니얼 구슬(첨탑과 단단히 연결 + 1px OUTLINE)
  c.fillRect(cx - 2, 3, 5, 4, PAL.OUTLINE);
  c.fillRect(cx - 1, 4, 3, 2, PAL.GOLD2);
  c.px(cx, 4, PAL.WHITE);
  // 풍향계 가로대 전체 1px OUTLINE 마감 (밝은 배경 완벽 대비)
  c.fillRect(cx - 8, 12, 17, 4, PAL.OUTLINE);
  c.fillRect(cx - 7, 13, 15, 2, PAL.GOLD1);
  c.fillRect(cx - 6, 13, 13, 1, PAL.GOLD2);
  return c;
}

// 6. skyline: ⭐ 초고층 전뇌 전송 탑 (Hero Cyber Transmission Tower, 84x376)
// 애자 앵커: 1단 외측 ±34(y=60), 1단 내측 ±29(y=60), 2단 외측 ±30(y=80)
function buildSkylineTower() {
  const w = 84, h = 376, cx = 42;
  const c = make(w, h);
  const spireTop = 6;
  const podTop = 44;
  const botY = h - 4;
  const legHalf = (y) => {
    const t = Math.max(0, Math.min(1, (y - podTop) / (botY - podTop)));
    return Math.round(7 + t * t * 23 + t * 5);
  };
  // 대형 강철-콘크리트 좌/우 기초 패드
  const bHalf = legHalf(botY);
  c.fillRect(cx - bHalf - 4, h - 14, 13, 14, PAL.OUTLINE);
  c.fillRect(cx - bHalf - 3, h - 13, 11, 12, PAL.DARK4);
  c.fillRect(cx - bHalf - 3, h - 13, 11, 2, PAL.SILV2);
  c.fillRect(cx + bHalf - 9, h - 14, 13, 14, PAL.OUTLINE);
  c.fillRect(cx + bHalf - 8, h - 13, 11, 12, PAL.DARK4);
  c.fillRect(cx + bHalf - 8, h - 13, 11, 2, PAL.SILV2);
  // 중앙 수직 전뇌 도파관 코어 + 지면 완전 접지 변전소 기단(y=360..376, 부유 ZERO)
  c.fillRect(cx - 4, podTop + 20, 9, h - (podTop + 20), PAL.OUTLINE);
  c.fillRect(cx - 3, podTop + 20, 7, h - (podTop + 20) - 2, PAL.DARK2);
  c.fillRect(cx - 1, podTop + 20, 3, h - (podTop + 20) - 12, PAL.CYAN0);
  for (let y = podTop + 28; y < h - 18; y += 16) {
    c.fillRect(cx - 1, y, 3, 5, (y % 32 === 0) ? PAL.CYAN3 : PAL.PURP2);
  }
  c.fillRect(cx - 8, h - 14, 17, 14, PAL.OUTLINE);
  c.fillRect(cx - 7, h - 13, 15, 12, PAL.DARK3);
  c.fillRect(cx - 7, h - 13, 15, 2, PAL.SILV1);
  c.fillRect(cx - 3, h - 9, 7, 5, PAL.CYAN0);
  c.fillRect(cx - 2, h - 8, 5, 3, PAL.CYAN2);
  // 7단 격자 철탑 X-트러스
  const segs = [podTop + 18, 98, 140, 184, 230, 278, 326, botY - 10];
  for (let i = 0; i < segs.length - 1; i++) {
    const y0 = segs[i], y1 = segs[i + 1];
    const h0 = legHalf(y0), h1 = legHalf(y1);
    c.line(cx - h0, y0, cx + h1, y1, PAL.OUTLINE, 2);
    c.line(cx + h0, y0, cx - h1, y1, PAL.OUTLINE, 2);
    c.line(cx - h0, y0, cx + h1, y1, PAL.DARK4, 1);
    c.line(cx + h0, y0, cx - h1, y1, PAL.MID2, 1);
    c.fillRect(cx - h0, y0 - 1, h0 * 2 + 1, 3, PAL.OUTLINE);
    c.fillRect(cx - h0, y0, h0 * 2 + 1, 1, PAL.SILV1);
    c.line(cx - h0, y0, cx - h1, y1, PAL.OUTLINE, 3);
    c.line(cx + h0, y0, cx + h1, y1, PAL.OUTLINE, 3);
    c.line(cx - h0, y0, cx - h1, y1, PAL.SILV2, 1);
    c.line(cx + h0, y0, cx + h1, y1, PAL.MID1, 1);
  }
  // 고압 송전 백본 크로스암 2단 (y=64: 외측 ±34, 내측 ±29; y=84: 외측 ±30)
  for (const arm of [{ y: 64, span: 36, c1: PAL.CYAN3, c2: PAL.PINK2, inner: true }, { y: 84, span: 32, c1: PAL.PINK2, c2: PAL.CYAN3, inner: false }]) {
    const lh = legHalf(arm.y);
    c.line(cx - arm.span, arm.y, cx - lh, arm.y - 7, PAL.OUTLINE, 2);
    c.line(cx + arm.span, arm.y, cx + lh, arm.y - 7, PAL.OUTLINE, 2);
    c.line(cx - arm.span, arm.y, cx - lh, arm.y - 7, PAL.SILV1, 1);
    c.line(cx + arm.span, arm.y, cx + lh, arm.y - 7, PAL.SILV1, 1);
    c.fillRect(cx - arm.span - 1, arm.y - 1, arm.span * 2 + 3, 4, PAL.OUTLINE);
    c.fillRect(cx - arm.span, arm.y, arm.span * 2 + 1, 2, PAL.DARK4);
    c.fillRect(cx - arm.span, arm.y, arm.span * 2 + 1, 1, PAL.SILV2);
    drawInsulator(c, cx - arm.span + 2, arm.y - 1, arm.c1);
    drawInsulator(c, cx + arm.span - 2, arm.y - 1, arm.c2);
    if (arm.inner) {
      drawInsulator(c, cx - arm.span + 7, arm.y - 1, arm.c1);
      drawInsulator(c, cx + arm.span - 7, arm.y - 1, arm.c2);
    }
  }
  // 상단 전뇌 중계 포드(Observation/Relay Deck, y=42..62)
  c.fillRect(cx - 16, 42, 33, 20, PAL.OUTLINE);
  c.fillRect(cx - 15, 43, 31, 18, PAL.DARK3);
  c.fillRect(cx - 15, 43, 31, 2, PAL.SILV2);
  c.fillRect(cx - 15, 59, 31, 2, PAL.DARK1);
  c.fillRect(cx - 13, 47, 27, 5, PAL.CYAN0);
  c.fillRect(cx - 12, 48, 25, 3, PAL.CYAN3);
  c.fillRect(cx - 11, 48, 23, 1, PAL.CYAN4);
  for (let gx = cx - 9; gx <= cx + 9; gx += 6) c.fillRect(gx, 47, 1, 5, PAL.DARK2);
  c.fillRect(cx - 13, 55, 27, 2, PAL.PINK2);
  // 쌍 오목 포물선 파라볼라 안테나 + 삼각 피드혼 지지대 (조각된 곡면 접시)
  // 좌측 접시(왼쪽 향함, 중심 y=106)
  const lhL = legHalf(106);
  c.fillRect(cx - 18, 104, 18 - lhL + 2, 4, PAL.OUTLINE);
  c.fillRect(cx - 17, 105, 17 - lhL + 1, 2, PAL.SILV1);
  // 오목 포물선 반사판 (위/아래 가장자리가 앞으로 휘어짐)
  for (let dy = -8; dy <= 8; dy++) {
    const curve = Math.round((dy * dy) / 14);
    const rx = cx - 19 - curve;
    c.fillRect(rx - 2, 106 + dy, 5, 1, PAL.OUTLINE);
    c.px(rx - 1, 106 + dy, Math.abs(dy) <= 3 ? PAL.WHITE : PAL.SILV2);
    c.px(rx, 106 + dy, PAL.SILV1);
    c.px(rx + 1, 106 + dy, PAL.DARK4);
  }
  // 삼각 피드혼 암 + 발광 수신기
  c.line(cx - 24, 99, cx - 32, 106, PAL.OUTLINE, 1);
  c.line(cx - 24, 113, cx - 32, 106, PAL.OUTLINE, 1);
  c.line(cx - 21, 106, cx - 31, 106, PAL.SILV1, 1);
  c.fillRect(cx - 34, 105, 4, 3, PAL.OUTLINE);
  c.fillRect(cx - 33, 106, 2, 1, PAL.CYAN3);
  // 우측 접시(오른쪽 향함, 중심 y=126)
  const lhR = legHalf(126);
  c.fillRect(cx + lhR - 1, 124, 19 - lhR, 4, PAL.OUTLINE);
  c.fillRect(cx + lhR, 125, 18 - lhR - 1, 2, PAL.SILV1);
  for (let dy = -8; dy <= 8; dy++) {
    const curve = Math.round((dy * dy) / 14);
    const rx = cx + 19 + curve;
    c.fillRect(rx - 2, 126 + dy, 5, 1, PAL.OUTLINE);
    c.px(rx + 1, 126 + dy, Math.abs(dy) <= 3 ? PAL.WHITE : PAL.SILV2);
    c.px(rx, 126 + dy, PAL.SILV1);
    c.px(rx - 1, 126 + dy, PAL.DARK4);
  }
  c.line(cx + 24, 119, cx + 32, 126, PAL.OUTLINE, 1);
  c.line(cx + 24, 133, cx + 32, 126, PAL.OUTLINE, 1);
  c.line(cx + 21, 126, cx + 31, 126, PAL.SILV1, 1);
  c.fillRect(cx + 31, 125, 4, 3, PAL.OUTLINE);
  c.fillRect(cx + 32, 126, 2, 1, PAL.PINK2);
  // 최상단 안테나 첨탑 (y=6..42) + 전파 디스크 3단 + 붉은 항공등
  c.fillRect(cx - 3, 22, 7, 20, PAL.OUTLINE);
  c.fillRect(cx - 2, 23, 5, 19, PAL.SILV1);
  c.fillRect(cx - 1, 23, 2, 19, PAL.SILV2);
  c.fillRect(cx - 1, spireTop, 3, 18, PAL.OUTLINE);
  c.fillRect(cx, spireTop + 1, 1, 17, PAL.WHITE);
  for (const dy of [15, 21, 29]) {
    const rw = dy === 29 ? 11 : (dy === 21 ? 8 : 5);
    c.fillRect(cx - rw, dy, rw * 2 + 1, 3, PAL.OUTLINE);
    c.fillRect(cx - rw + 1, dy + 1, rw * 2 - 1, 1, dy === 21 ? PAL.CYAN3 : PAL.SILV2);
  }
  c.fillRect(cx - 2, spireTop - 1, 5, 5, PAL.OUTLINE);
  c.fillRect(cx - 1, spireTop, 3, 3, PAL.RED);
  c.px(cx, spireTop + 1, PAL.GOLD2);
  return c;
}

// 7. subway: 폐역 지하도 변전 가공선 문형 철주 + 지하 환기 탑 (68x296)
// 애자 앵커: 상단 외측 ±25(y=22), 상단 내측 ±14(y=22), 측면 가공선 애자 ±25(y=40)
function buildSubwayGantry() {
  const w = 68, h = 296, cx = 34;
  const c = make(w, h);
  // 좌/우 리벳 H빔 강철 문형 기둥 (상단 외곽선 완결)
  for (const px of [cx - 21, cx + 15]) {
    c.fillRect(px - 1, 23, 8, h - 31, PAL.OUTLINE);
    c.fillRect(px, 24, 6, h - 32, PAL.DARK4);
    c.fillRect(px, 24, 2, h - 32, PAL.SILV1);
    c.fillRect(px + 4, 24, 2, h - 32, PAL.DARK2);
    for (let y = 38; y < h - 20; y += 16) {
      c.fillRect(px + 2, y, 2, 6, PAL.DARK1);
      c.px(px + 1, y + 2, PAL.SILV2);
    }
    drawPoleBase(c, px + 3, h, 4);
  }
  // 중단 대각선 가공선 보조 브레이스 + 가로 타이빔 (중간 빈 공간 밀도 균형)
  c.line(cx - 15, 42, cx - 2, 68, PAL.OUTLINE, 2);
  c.line(cx + 15, 42, cx + 2, 68, PAL.OUTLINE, 2);
  c.line(cx - 15, 42, cx - 2, 68, PAL.MID1, 1);
  c.line(cx + 15, 42, cx + 2, 68, PAL.MID1, 1);
  c.fillRect(cx - 15, 67, 31, 4, PAL.OUTLINE);
  c.fillRect(cx - 14, 68, 29, 2, PAL.DARK4);
  c.fillRect(cx - 14, 68, 29, 1, PAL.SILV1);
  c.fillRect(cx - 6, 71, 13, 7, PAL.OUTLINE);
  c.fillRect(cx - 5, 72, 11, 5, PAL.DARK1);
  c.fillRect(cx - 4, 74, 3, 1, PAL.CYAN3);
  c.fillRect(cx + 1, 74, 4, 1, PAL.GOLD2);
  // 상단 가공선 트러스 브릿지 (y=26..40) + 측면 하단 가공선 애자(±25, y=40)
  c.fillRect(cx - 28, 25, 57, 16, PAL.OUTLINE);
  c.fillRect(cx - 27, 26, 55, 14, PAL.DARK3);
  c.fillRect(cx - 27, 26, 55, 2, PAL.SILV1);
  c.fillRect(cx - 27, 38, 55, 2, PAL.DARK2);
  for (let gx = cx - 22; gx < cx + 22; gx += 10) {
    c.line(gx, 28, gx + 8, 37, PAL.DARK1, 1);
    c.line(gx + 8, 28, gx, 37, PAL.MID1, 1);
  }
  drawInsulator(c, cx - 25, 25, PAL.CYAN3);
  drawInsulator(c, cx + 25, 25, PAL.CYAN3);
  drawInsulator(c, cx - 14, 25, PAL.GOLD2);
  drawInsulator(c, cx + 14, 25, PAL.GOLD2);
  // 3번 전선용 하단 현수 세라믹 애자(±25, 끝단 y=44)
  for (const sx of [-25, 25]) {
    c.fillRect(cx + sx - 1, 40, 3, 6, PAL.OUTLINE);
    c.px(cx + sx, 41, PAL.SILV2);
    c.px(cx + sx, 43, PAL.CYAN2);
    c.px(cx + sx, 44, PAL.CYAN3);
  }
  // 중앙 매달린 철도 신호등 + 노선 번호 표지판
  c.fillRect(cx - 11, 41, 23, 14, PAL.OUTLINE);
  c.fillRect(cx - 10, 42, 21, 12, PAL.DARK1);
  c.fillRect(cx - 9, 43, 19, 2, PAL.CYAN3);
  c.fillRect(cx - 8, 47, 5, 5, PAL.CYAN2);
  c.fillRect(cx - 7, 48, 3, 3, PAL.CYAN4);
  c.fillRect(cx - 1, 47, 5, 5, PAL.GOLD1);
  c.fillRect(cx + 5, 47, 5, 5, PAL.RED);
  // 하단-중단 지하철 환기 굴뚝(폭 17px로 슬림화 + y=296 완전 접지 콘크리트 기단, 부유 ZERO)
  c.fillRect(cx - 8, 178, 17, h - 178, PAL.OUTLINE);
  c.fillRect(cx - 7, 179, 15, h - 180, PAL.DARK3);
  c.fillRect(cx - 7, 179, 2, h - 180, PAL.MID1);
  c.fillRect(cx - 10, 174, 21, 6, PAL.OUTLINE);
  c.fillRect(cx - 9, 175, 19, 4, PAL.SILV1);
  for (let ly = 186; ly <= 228; ly += 6) {
    c.fillRect(cx - 5, ly, 11, 3, PAL.OUTLINE);
    c.fillRect(cx - 4, ly + 1, 9, 1, PAL.DARK1);
  }
  c.fillRect(cx - 10, h - 6, 21, 6, PAL.OUTLINE);
  c.fillRect(cx - 9, h - 5, 19, 4, PAL.DARK4);
  c.fillRect(cx - 9, h - 5, 19, 1, PAL.SILV1);
  return c;
}

// 8. greenhouse: 루프탑 온실 바이오 중계탑 + 2단 가로대 + 연속 덩굴 + 태양광 패널 (60x314)
// 애자 앵커: 상단 외측 ±20(y=26), 상단 내측 ±15(y=26), 하단 외측 ±15(y=42)
function buildGreenhouseTower() {
  const w = 60, h = 314, cx = 30;
  const c = make(w, h);
  // 짙은 청록-철제 온실 격자 프레임 (상단 1px OUTLINE 마감)
  c.fillRect(cx - 7, 21, 15, h - 29, PAL.OUTLINE);
  c.fillRect(cx - 6, 22, 13, h - 30, PAL.DARK2);
  c.fillRect(cx - 6, 22, 2, h - 30, PAL.CYAN0);
  c.fillRect(cx + 5, 22, 2, h - 30, PAL.CYAN0);
  for (let y = 30; y < h - 24; y += 16) {
    c.fillRect(cx - 6, y, 13, 2, PAL.OUTLINE);
    c.fillRect(cx - 5, y, 11, 1, PAL.CYAN1);
    c.line(cx - 5, y + 2, cx + 5, y + 14, PAL.CYAN0, 1);
  }
  // 온실 화단 받침대 (완전 접지)
  c.fillRect(cx - 13, h - 16, 27, 16, PAL.OUTLINE);
  c.fillRect(cx - 12, h - 15, 25, 14, PAL.DARK3);
  c.fillRect(cx - 12, h - 15, 25, 3, PAL.CYAN1);
  c.fillRect(cx - 10, h - 11, 21, 8, PAL.CYAN0);
  // 상단 2단 가로대 + 애자 (3가닥 전선 100% 실제 애자 정합)
  drawCrossArm(c, cx, 30, 22, PAL.CYAN3, PAL.GOLD2);
  drawCrossArm(c, cx, 46, 17, PAL.GOLD2, PAL.CYAN3);
  // 좌/우 경사 태양광 전지판 2날개 + 중앙 철골 가로 브래킷(완전 대칭 밀착, 공중 1px 틈 ZERO)
  c.fillRect(cx - 24, 72, 49, 4, PAL.OUTLINE);
  c.fillRect(cx - 23, 73, 47, 2, PAL.SILV1);
  c.fillRect(cx - 23, 74, 47, 1, PAL.MID1);
  for (const dir of [-1, 1]) {
    const sx = dir < 0 ? cx - 24 : cx + 8;
    c.fillRect(sx - 1, 68, 18, 12, PAL.OUTLINE);
    c.fillRect(sx, 69, 16, 10, PAL.CROW0);
    c.fillRect(sx + 1, 70, 14, 8, PAL.CYAN1);
    for (let gx = sx + 4; gx < sx + 15; gx += 4) c.fillRect(gx, 69, 1, 10, PAL.DARK1);
    c.fillRect(sx, 73, 16, 1, PAL.CYAN4);
    // 탑 프레임과 연결되는 대각선 보강 스트럿
    const bx = dir < 0 ? cx - 10 : cx + 10;
    const tx = dir < 0 ? cx - 6 : cx + 6;
    c.line(bx, 80, tx, 84, PAL.OUTLINE, 2);
    c.line(bx, 80, tx, 84, PAL.SILV1, 1);
  }
  // 유기적 비대칭 덩굴 줄기(복합 하모닉 곡선) + 보태니컬 잎 클러스터 + 장미 포인트 (바이오 랜턴 유리 오염 ZERO)
  const vineX = (y) => {
    const drift = Math.sin(y * 0.082 + 0.4) * 5.8 + Math.sin(y * 0.195 + 1.7) * 2.1 + Math.cos(y * 0.043) * 1.4;
    return cx + Math.max(-7, Math.min(7, Math.round(drift)));
  };
  let prevVx = vineX(88);
  let prevVy = 88;
  const leafYs = [96, 103, 131, 143, 154, 169, 181, 195, 206, 222, 234, 249, 261, 276, 287];
  for (let y = 90; y < h - 16; y += 2) {
    const vx = vineX(y);
    c.line(prevVx, prevVy, vx, y, PAL.OUTLINE, 3);
    c.line(prevVx, prevVy, vx, y, (y % 6 === 0) ? PAL.EMER1 : PAL.CYAN1, 1);
    prevVx = vx;
    prevVy = y;
  }
  for (let i = 0; i < leafYs.length; i++) {
    const ly = leafYs[i];
    const vx = vineX(ly);
    const side = (i % 3 === 0) ? ((vx >= cx) ? -1 : 1) : ((vx >= cx) ? 1 : -1);
    const lx = vx + side * 2;
    c.fillRect(lx - 1, ly - 1, 4, 3, PAL.OUTLINE);
    c.px(lx, ly, PAL.EMER2);
    c.px(lx + 1, ly, PAL.CYAN2);
    if (i % 4 === 1) {
      c.fillRect(lx, ly - 2, 3, 3, PAL.OUTLINE);
      c.px(lx + 1, ly - 1, (i % 8 === 1) ? PAL.ROSE : PAL.PINK2);
    }
  }
  // 민트 바이오 생장등 랜턴(덩굴 위에 깔끔히 그려 유리 오염 ZERO)
  c.fillRect(cx - 9, 106, 19, 16, PAL.OUTLINE);
  c.fillRect(cx - 8, 107, 17, 14, PAL.CYAN0);
  c.fillRect(cx - 6, 109, 13, 10, PAL.CYAN2);
  c.fillRect(cx - 4, 111, 9, 6, PAL.CYAN4);
  // 최상단 풍속 기상 센서 크라운 (전체 1px OUTLINE 마감 — 밝은 배경 완벽 대비)
  c.fillRect(cx - 2, 4, 5, 4, PAL.OUTLINE);
  c.fillRect(cx - 1, 5, 3, 2, PAL.CYAN4);
  c.fillRect(cx - 1, 7, 3, 15, PAL.OUTLINE);
  c.fillRect(cx, 7, 1, 14, PAL.SILV2);
  c.fillRect(cx - 10, 10, 21, 4, PAL.OUTLINE);
  c.fillRect(cx - 9, 11, 19, 2, PAL.SILV1);
  c.fillRect(cx - 11, 8, 5, 6, PAL.OUTLINE);
  c.fillRect(cx - 10, 9, 3, 4, PAL.CYAN3);
  c.fillRect(cx + 7, 8, 5, 6, PAL.OUTLINE);
  c.fillRect(cx + 8, 9, 3, 4, PAL.GOLD2);
  return c;
}

// 9. frontier_flat_back: 평탄화 야간 외곽 지평선 뒷겹 (180x42) — 억지 건물 ZERO, 잡티 말뚝 제거
function buildFrontierFlatBack() {
  const w = 180, h = 42;
  const c = make(w, h);
  for (let x = 0; x < w; x++) {
    const rad = (x / w) * Math.PI * 2;
    const ridge = 18 + Math.round(Math.sin(rad * 2.0) * 3 + Math.cos(rad * 3.0 + 0.8) * 2);
    const y0 = h - ridge;
    c.fillRect(x, y0, 1, ridge, PAL.DARK1);
    c.px(x, y0, (x % 3 === 0) ? PAL.MID1 : PAL.DARK4);
  }
  const wallTop = h - 13;
  c.fillRect(0, wallTop, w, 13, PAL.DARK2);
  c.fillRect(0, wallTop, w, 1, PAL.DARK4);
  c.fillRect(0, wallTop + 1, w, 1, PAL.DARK3);
  for (let x = 15; x < w; x += 22) {
    c.fillRect(x, wallTop + 1, 1, 12, PAL.OUTLINE);
    c.fillRect(x + 1, wallTop + 2, 1, 10, PAL.DARK4);
  }
  return c;
}

// 10. frontier_flat_front: 평탄화 외곽 앞겹 가드레일·연석·풀 (180x18)
function buildFrontierFlatFront() {
  const w = 180, h = 18;
  const c = make(w, h);
  c.fillRect(0, h - 5, w, 5, PAL.DARK1);
  c.fillRect(0, h - 6, w, 1, PAL.DARK4);
  const railY = h - 11;
  for (let x = 8; x < w; x += 24) {
    c.fillRect(x, railY, 3, 11, PAL.OUTLINE);
    c.fillRect(x + 1, railY + 1, 1, 9, PAL.MID1);
  }
  c.fillRect(0, railY + 1, w, 3, PAL.OUTLINE);
  c.fillRect(0, railY + 2, w, 1, PAL.DARK4);
  for (let x = 20; x < w; x += 48) {
    c.px(x, railY + 2, PAL.SILV1);
  }
  for (const gx of [16, 62, 108, 152]) {
    c.px(gx, h - 6, PAL.CYAN0);
    c.px(gx + 1, h - 7, PAL.CYAN0);
    c.px(gx + 2, h - 6, PAL.DARK4);
  }
  return c;
}

// 11. frontier_next_beacon: 종단 전력 마감 전주(52x298) + 3애자 데드엔드 브래킷 + 대각선 접지 지선 + 공사 바리케이드
// 애자 앵커(우측): 1번 cx+11(y=18), 2번 cx+6(y=18), 3번 cx+9(y=34) — 3가닥 전선을 모두 완만하게 수렴 마감
function buildFrontierNextBeacon() {
  const w = 52, h = 298, cx = 30;
  const c = make(w, h);
  // 대각선 지선 와이어(계단 쐐기 없는 1px 정밀 인장 케이블 + 턴버클) + 좌측 콘크리트 앵커 블록
  const wireTopY = 28;
  const wireBotY = h - 10;
  for (let y = wireTopY; y <= wireBotY; y++) {
    const t = (y - wireTopY) / (wireBotY - wireTopY);
    const wx = Math.round((cx - 3) + (7 - (cx - 3)) * t);
    c.px(wx, y, PAL.OUTLINE);
    c.px(wx - 1, y, (y % 7 === 0) ? PAL.SILV1 : PAL.MID1);
  }
  // 지선 하단 턴버클 경고 슬리브
  const tbY = h - 28;
  const tbX = Math.round((cx - 3) + (7 - (cx - 3)) * ((tbY - wireTopY) / (wireBotY - wireTopY)));
  c.fillRect(tbX - 2, tbY - 3, 4, 7, PAL.OUTLINE);
  c.fillRect(tbX - 1, tbY - 2, 2, 5, PAL.GOLD1);
  c.px(tbX - 1, tbY, PAL.OUTLINE);
  c.fillRect(3, h - 11, 9, 11, PAL.OUTLINE);
  c.fillRect(4, h - 10, 7, 9, PAL.DARK3);
  c.fillRect(4, h - 10, 7, 2, PAL.SILV1);
  // 종단 콘크리트 전봇대 기둥 (높이 284px, y=297 바닥까지 완전 접지! 바리케이드 뒤에서 공중 부유 ZERO)
  drawConcreteShaft(c, cx, 14, h - 2, 6);
  c.fillRect(cx - 5, h - 6, 10, 6, PAL.OUTLINE);
  c.fillRect(cx - 4, h - 5, 8, 4, PAL.DARK3);
  c.fillRect(cx - 4, h - 5, 8, 1, PAL.MID2);
  // 상단 2단 데드엔드 가로대 (우측 3애자 수렴)
  c.fillRect(cx - 11, 21, 25, 4, PAL.OUTLINE);
  c.fillRect(cx - 10, 22, 23, 2, PAL.DARK4);
  c.fillRect(cx - 10, 22, 23, 1, PAL.SILV1);
  drawInsulator(c, cx + 11, 21, PAL.AMBER);
  drawInsulator(c, cx + 6, 21, PAL.AMBER);
  drawInsulator(c, cx - 8, 21, PAL.DARK4);
  c.fillRect(cx - 8, 37, 20, 4, PAL.OUTLINE);
  c.fillRect(cx - 7, 38, 18, 2, PAL.DARK4);
  c.fillRect(cx - 7, 38, 18, 1, PAL.MID2);
  drawInsulator(c, cx + 9, 37, PAL.AMBER);
  // 꼭대기 경계 경고등 (외곽선 완결)
  c.fillRect(cx - 2, 7, 5, 7, PAL.OUTLINE);
  c.fillRect(cx - 1, 8, 3, 5, PAL.AMBER);
  c.px(cx, 9, PAL.GOLD2);
  // 바닥 노랑-검정 공사 바리케이드 (전봇대 앞에 겹치되 전봇대 하단 기둥을 절대 지우지 않음!)
  const by = h - 16;
  // 좌/우 바리케이드 강철 다리 (y = by+10 .. h-1)
  c.fillRect(16, by + 10, 5, 6, PAL.OUTLINE);
  c.fillRect(17, by + 10, 3, 5, PAL.DARK4);
  c.fillRect(18, by + 10, 2, 5, PAL.SILV1);
  c.fillRect(41, by + 10, 5, 6, PAL.OUTLINE);
  c.fillRect(42, by + 10, 3, 5, PAL.DARK4);
  c.fillRect(42, by + 10, 2, 5, PAL.SILV1);
  // 상단 경고 줄무늬 보드
  c.fillRect(14, by, 34, 11, PAL.OUTLINE);
  c.fillRect(15, by + 1, 32, 8, PAL.GOLD1);
  for (let x = 15; x < 47; x++) {
    for (let y = by + 1; y < by + 9; y++) {
      if (((x + y) % 8) < 4) c.px(x, y, PAL.OUTLINE);
    }
  }
  c.fillRect(15, by + 9, 32, 1, PAL.OUTLINE);
  return c;
}

// 12~15. 구역 간 경계 브릿지 소품 4종 (4종 모두 명확히 구별되는 건축 단차 마감 실루엣)
function buildSeamAlleyWall() {
  const w = 24, h = 54;
  const c = make(w, h);
  c.fillRect(3, 18, 18, 36, PAL.OUTLINE);
  c.fillRect(4, 19, 16, 35, PAL.DARK3);
  c.fillRect(4, 19, 16, 2, PAL.MID2);
  c.fillRect(7, 8, 4, 46, PAL.OUTLINE);
  c.fillRect(8, 9, 2, 45, PAL.MID1);
  c.fillRect(15, 22, 4, 28, PAL.DARK1);
  for (let y = 24; y < 48; y += 5) c.fillRect(15, y, 4, 1, PAL.SILV1);
  return c;
}

function buildSeamHarborPier() {
  const w = 28, h = 52;
  const c = make(w, h);
  c.fillRect(4, 12, 5, 40, PAL.OUTLINE);
  c.fillRect(5, 13, 3, 39, PAL.SILV1);
  c.fillRect(19, 16, 5, 36, PAL.OUTLINE);
  c.fillRect(20, 17, 3, 35, PAL.MID1);
  for (let y = 18; y <= 40; y += 7) {
    c.fillRect(8, y, 12, 2, PAL.OUTLINE);
    c.fillRect(8, y, 12, 1, PAL.CYAN1);
  }
  c.fillRect(2, 36, 24, 16, PAL.OUTLINE);
  c.fillRect(3, 37, 22, 15, PAL.DARK2);
  c.fillRect(3, 37, 22, 2, PAL.CYAN2);
  // 말뚝 상단 미니 램프 (1px OUTLINE 완결 — 밝은 배경 가독성 확보)
  c.fillRect(5, 9, 3, 4, PAL.OUTLINE);
  c.px(6, 10, PAL.GOLD2);
  c.px(6, 11, PAL.AMBER);
  return c;
}

function buildSeamSubwayPortal() {
  // 넓은 수평 계단식 지하철 역사 출구 옹벽 + 경사 캐노피 지붕 + 노란 안전 난간 (36x48 — 원뿔 실루엣 완전 폐기)
  const w = 36, h = 48;
  const c = make(w, h);
  // 하단 수평 타일 옹벽 (w=34, h=28)
  c.fillRect(1, 20, 34, 28, PAL.OUTLINE);
  c.fillRect(2, 21, 32, 27, PAL.DARK3);
  c.fillRect(2, 21, 32, 2, PAL.SILV1);
  for (let ty = 26; ty < h - 4; ty += 6) {
    c.fillRect(3, ty, 30, 1, PAL.DARK2);
  }
  c.fillRect(3, 36, 30, 3, PAL.GOLD1);
  c.fillRect(3, 38, 30, 1, PAL.AMBER);
  // 상단 경사 지하철 출입구 캐노피 지붕 + 노선 시안 띠 (좌→우 수평 안정감)
  c.fillRect(5, 10, 26, 11, PAL.OUTLINE);
  c.fillRect(6, 11, 24, 9, PAL.DARK1);
  c.fillRect(3, 7, 30, 5, PAL.OUTLINE);
  c.fillRect(4, 8, 28, 3, PAL.DARK4);
  c.fillRect(4, 8, 28, 1, PAL.SILV2);
  c.fillRect(7, 13, 22, 2, PAL.CYAN3);
  // 좌/우 출구 기둥
  c.fillRect(7, 15, 2, 6, PAL.SILV1);
  c.fillRect(27, 15, 2, 6, PAL.SILV1);
  return c;
}

function buildSeamGreenhouseArch() {
  // 반원형 유리 온실 주철 아치 게이트웨이 + 화단 박스 + 덩굴 (36x56 — 좌우 완전 대칭 곡선 아치)
  const w = 36, h = 56, cx = 17.5;
  const c = make(w, h);
  // 반원형 주철 아치 상부 (중심 x=17.5, y=22, 외반경 14.5, 내반경 9.8 → x=3..32로 기둥과 1px 정합)
  for (let y = 6; y <= 23; y++) {
    for (let x = 3; x <= 32; x++) {
      const dx = x - cx;
      const dy = y - 22;
      const d = Math.hypot(dx, dy);
      if (d <= 14.8 && d >= 9.6) {
        c.px(x, y, (d >= 13.6 || d <= 10.6) ? PAL.OUTLINE : PAL.CYAN1);
      } else if (d < 9.6) {
        c.px(x, y, ((x + y) % 5 === 0) ? PAL.CYAN2 : PAL.CYAN0);
      }
    }
  }
  // 좌/우 아치 기둥(x=3..7, x=28..32 완전 대칭) + 중앙 유리 격자 창살
  c.fillRect(3, 22, 5, 34, PAL.OUTLINE);
  c.fillRect(4, 22, 3, 34, PAL.DARK3);
  c.fillRect(4, 22, 1, 34, PAL.CYAN2);
  c.fillRect(28, 22, 5, 34, PAL.OUTLINE);
  c.fillRect(29, 22, 3, 34, PAL.DARK3);
  c.fillRect(29, 22, 1, 34, PAL.CYAN2);
  c.fillRect(8, 22, 20, 22, PAL.CYAN0);
  c.fillRect(17, 12, 2, 32, PAL.OUTLINE);
  c.fillRect(8, 22, 20, 2, PAL.OUTLINE);
  c.fillRect(8, 32, 20, 2, PAL.OUTLINE);
  // 하단 석재 화단 받침대 + 작은 분홍 꽃
  c.fillRect(2, 43, 32, 13, PAL.OUTLINE);
  c.fillRect(3, 44, 30, 11, PAL.DARK3);
  c.fillRect(3, 44, 30, 2, PAL.SILV1);
  c.fillRect(5, 41, 26, 3, PAL.CYAN1);
  c.px(9, 41, PAL.ROSE);
  c.px(15, 40, PAL.CYAN3);
  c.px(21, 41, PAL.PINK3);
  c.px(26, 40, PAL.ROSE);
  return c;
}

function validatePaletteAndAlpha(name, canvas) {
  let opaqueCount = 0;
  for (let i = 0; i < canvas.data.length; i += 4) {
    const a = canvas.data[i + 3];
    if (a !== 0 && a !== 255) {
      throw new Error(`${name}: non-binary alpha ${a}`);
    }
    if (a === 255) {
      opaqueCount++;
      const hex = (canvas.data[i] << 16) | (canvas.data[i + 1] << 8) | canvas.data[i + 2];
      if (!VALID_HEX_SET.has(hex)) {
        throw new Error(`${name}: out-of-palette color #${hex.toString(16).padStart(6, '0')}`);
      }
    }
  }
  if (opaqueCount === 0) throw new Error(`${name}: empty sprite`);
}

function saveCanvas(filePath, canvas) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const png = encodePng({ width: canvas.w, height: canvas.h, data: canvas.data });
  fs.writeFileSync(filePath, png);
}

// 명암 듀얼 배경 컨택트 시트 생성 (studio-pixel-director 검수용)
function buildContactSheet(entries) {
  const pad = 10;
  const maxH = Math.max(...entries.map((e) => e.canvas.h));
  const rowW = entries.reduce((acc, e) => acc + e.canvas.w + pad, pad);
  const sheetW = rowW;
  const sheetH = (maxH + pad * 2) * 2;
  const out = new Uint8Array(sheetW * sheetH * 4);
  const darkBg = [0x12, 0x11, 0x2b];
  const lightBg = [0xd8, 0xdc, 0xe8];

  for (let y = 0; y < sheetH; y++) {
    const bg = y < maxH + pad * 2 ? darkBg : lightBg;
    for (let x = 0; x < sheetW; x++) {
      const i = (y * sheetW + x) * 4;
      out[i] = bg[0]; out[i + 1] = bg[1]; out[i + 2] = bg[2]; out[i + 3] = 255;
    }
  }

  for (let row = 0; row < 2; row++) {
    const baseY = row * (maxH + pad * 2) + pad + maxH;
    let curX = pad;
    for (const e of entries) {
      const src = e.canvas;
      const topY = baseY - src.h;
      for (let sy = 0; sy < src.h; sy++) {
        for (let sx = 0; sx < src.w; sx++) {
          const si = (sy * src.w + sx) * 4;
          if (src.data[si + 3] < 128) continue;
          const di = ((topY + sy) * sheetW + (curX + sx)) * 4;
          out[di] = src.data[si];
          out[di + 1] = src.data[si + 1];
          out[di + 2] = src.data[si + 2];
          out[di + 3] = 255;
        }
      }
      curX += src.w + pad;
    }
  }

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const sheetPath = path.join(EVIDENCE_DIR, 'world_infra_contact.png');
  fs.writeFileSync(sheetPath, encodePng({ width: sheetW, height: sheetH, data: out }));
  return { sheetPath, sheetW, sheetH };
}

function main() {
  const sprites = [
    { name: 'infra_alley_pole', build: buildAlleyPole },
    { name: 'infra_bazaar_pole', build: buildBazaarPole },
    { name: 'infra_harbor_pylon', build: buildHarborPylon },
    { name: 'infra_neon_mast', build: buildNeonMast },
    { name: 'infra_clock_spire', build: buildClockSpire },
    { name: 'infra_skyline_tower', build: buildSkylineTower },
    { name: 'infra_subway_gantry', build: buildSubwayGantry },
    { name: 'infra_greenhouse_tower', build: buildGreenhouseTower },
    { name: 'frontier_flat_back', build: buildFrontierFlatBack },
    { name: 'frontier_flat_front', build: buildFrontierFlatFront },
    { name: 'frontier_next_beacon', build: buildFrontierNextBeacon },
    { name: 'seam_alley_wall', build: buildSeamAlleyWall },
    { name: 'seam_harbor_pier', build: buildSeamHarborPier },
    { name: 'seam_subway_portal', build: buildSeamSubwayPortal },
    { name: 'seam_greenhouse_arch', build: buildSeamGreenhouseArch },
  ];

  const entries = [];
  for (const s of sprites) {
    const canvas = s.build();
    validatePaletteAndAlpha(s.name, canvas);
    const outPath = path.join(IMG_DIR, `${s.name}.png`);
    saveCanvas(outPath, canvas);
    entries.push({ name: s.name, canvas });
    console.log(`OK ${s.name}.png (${canvas.w}x${canvas.h}) — 38-color palette & binary alpha verified`);
  }
  const sheet = buildContactSheet(entries);
  console.log(`CONTACT ${sheet.sheetPath} (${sheet.sheetW}x${sheet.sheetH})`);
}

main();
