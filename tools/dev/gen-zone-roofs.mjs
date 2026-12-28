// 사용법: node tools/dev/gen-zone-roofs.mjs
// 반짝 까마귀(Crow Hoard) 8개 구역 지붕(앞겹 8 + 뒷겹 8 = 16종) 38색 잠금 픽셀 아트 전면 리드로우 생성기.
// - 모든 픽셀은 design/gdd/art/palette.hex 38색 + 이진 알파(0/255)만 사용한다.
// - 8개 구역 각각의 독자적 건축 실루엣을 구축하고 명암 듀얼 배경 컨택트 시트(world_roofs_contact.png)와
//   각 구역의 실측 roof_profile(12샘플)을 자동 산출한다.
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from '../lib/png.mjs';
import { PAL as RAW_PAL, VALID_HEX_SET, PixelCanvas } from './tray-sprites-lib.mjs';

// 미정의 팔레트 키(예: 오타)가 무음 누락되지 않도록 엄격 프록시로 즉시 예외를 발생시킨다
const PAL = new Proxy(RAW_PAL, {
  get(target, prop) {
    if (typeof prop === 'string' && !(prop in target)) {
      throw new Error(`Undefined palette key PAL.${prop}`);
    }
    return target[prop];
  },
});

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const IMG_DIR = path.join(ROOT, 'projects', 'crow-hoard', 'game', 'assets', 'images');
const EVIDENCE_DIR = path.join(ROOT, 'projects', 'crow-hoard', '.studio', 'evidence');

const BACK_W = 180;
const BACK_H = 75;
const FRONT_W = 180;
const FRONT_H = 28;

function make(w, h) {
  return new PixelCanvas(w, h);
}

// 공통: 외곽선 포함 사각 건물 블록
function drawBuilding(c, x, topY, w, bottomY, bodyCol, shadeCol, rimCol) {
  const h = bottomY - topY;
  if (h <= 0 || w <= 0) return;
  c.fillRect(x, topY, w, h, PAL.OUTLINE);
  c.fillRect(x + 1, topY + 1, w - 2, h - 1, bodyCol);
  if (w > 4) c.fillRect(x + w - 3, topY + 1, 2, h - 1, shadeCol);
  c.fillRect(x + 1, topY + 1, w - 2, 1, rimCol);
}

// 공통: 따뜻한/차가운 창문 1개 (외곽선 + 유리 + 상단 하이라이트)
function drawWin(c, x, y, w, h, col, hi = null) {
  c.fillRect(x - 1, y - 1, w + 2, h + 2, PAL.OUTLINE);
  c.fillRect(x, y, w, h, col);
  if (hi !== null && h >= 2) c.fillRect(x, y, w, 1, hi);
}

// 공통: 에어컨 실외기 소품
function drawAC(c, x, y) {
  c.fillRect(x, y, 7, 5, PAL.OUTLINE);
  c.fillRect(x + 1, y + 1, 5, 3, PAL.DARK4);
  c.fillRect(x + 2, y + 2, 2, 2, PAL.DARK1);
  c.px(x + 5, y + 2, PAL.SILV1);
}

// 공통: TV 안테나 (상·하단 가로대 모두 외곽선 완결)
function drawAntenna(c, cx, bottomY, h = 9) {
  c.fillRect(cx - 1, bottomY - h, 3, h, PAL.OUTLINE);
  c.fillRect(cx, bottomY - h + 1, 1, h - 1, PAL.SILV1);
  c.fillRect(cx - 4, bottomY - h + 1, 9, 3, PAL.OUTLINE);
  c.fillRect(cx - 3, bottomY - h + 2, 7, 1, PAL.SILV2);
  c.fillRect(cx - 4, bottomY - h + 4, 9, 3, PAL.OUTLINE);
  c.fillRect(cx - 3, bottomY - h + 5, 7, 1, PAL.MID2);
}

// =========================================================================
// 1. ALLEY (뒷골목) — 180px 원조 구도 100% 유지 + 벽돌·배관·물탱크·실외기·빨랫줄 고도화
// =========================================================================
function buildAlleyBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 저층 연립(x=0..30, top=33)
  drawBuilding(c, 0, 33, 31, BACK_H, PAL.DARK3, PAL.DARK2, PAL.MID1);
  drawAC(c, 7, 29);
  drawWin(c, 10, 42, 4, 5, PAL.AMBER, PAL.GOLD1);
  c.fillRect(2, 54, 24, 21, PAL.DARK1);
  c.fillRect(3, 55, 22, 1, PAL.DARK4);

  // 2) 좌측 메인 핑크 간판 빌딩(x=30..64, top=9) — 180px 원조 위치 보존
  drawBuilding(c, 30, 9, 34, BACK_H, PAL.DARK3, PAL.DARK2, PAL.PINK2);
  // 옥상 물탱크(좌) + 안테나(우)
  c.fillRect(35, 3, 9, 7, PAL.OUTLINE);
  c.fillRect(36, 4, 7, 4, PAL.DARK4);
  c.fillRect(36, 4, 7, 1, PAL.SILV1);
  c.fillRect(37, 8, 1, 2, PAL.MID1);
  c.fillRect(41, 8, 1, 2, PAL.MID1);
  drawAntenna(c, 54, 9, 8);
  // 외벽 세로 배수관 + 고정 클램프
  c.fillRect(34, 11, 4, 64, PAL.OUTLINE);
  c.fillRect(35, 11, 2, 64, PAL.MID1);
  for (let py = 20; py < 70; py += 14) c.fillRect(34, py, 4, 1, PAL.SILV1);
  // 원조 시그니처 핑크 네온 다이아몬드 간판 (x=42..60, y=14..32)
  c.fillRect(42, 14, 18, 19, PAL.OUTLINE);
  c.fillRect(43, 15, 16, 17, PAL.PINK1);
  c.fillRect(44, 16, 14, 15, PAL.PINK0);
  // 핑크 다이아몬드 네온 튜브
  for (let d = 0; d <= 5; d++) {
    c.px(51 - d, 18 + d, PAL.PINK3);
    c.px(51 + d, 18 + d, PAL.PINK3);
    c.px(51 - d, 28 - d, PAL.PINK3);
    c.px(51 + d, 28 - d, PAL.PINK3);
  }
  c.px(51, 23, PAL.WHITE);
  // 벽돌 줄눈 미세 디테일 + 골목 창문 + 실외기
  for (let by = 38; by < 68; by += 8) c.fillRect(41, by, 18, 1, PAL.DARK2);
  drawWin(c, 47, 40, 4, 6, PAL.AMBER, PAL.GOLD2);
  drawAC(c, 54, 42);

  // 3) 중앙 낮은 골목 연결 옥탑(x=63..91, top=42) + 옥상 빨랫줄 (명암 배경 모두 외곽선 가독)
  drawBuilding(c, 63, 42, 29, BACK_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  c.line(64, 34, 90, 36, PAL.OUTLINE, 1);
  c.fillRect(68, 35, 4, 5, PAL.OUTLINE); c.fillRect(69, 36, 2, 3, PAL.PURP2);
  c.fillRect(76, 36, 4, 4, PAL.OUTLINE); c.fillRect(77, 37, 2, 2, PAL.WHITE);
  c.fillRect(83, 36, 3, 5, PAL.OUTLINE); c.fillRect(84, 37, 1, 3, PAL.PINK2);
  drawWin(c, 73, 51, 4, 5, PAL.AMBER, PAL.GOLD1);

  // 4) 중앙-우측 시안 네온 빌딩(x=90..124, top=22) — 180px 원조 위치 보존
  drawBuilding(c, 90, 22, 34, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  // 옥상 환기탑
  c.fillRect(96, 17, 9, 6, PAL.OUTLINE);
  c.fillRect(97, 18, 7, 4, PAL.DARK4);
  c.fillRect(97, 18, 7, 1, PAL.SILV1);
  // 원조 시그니처 시안 이중 사각 간판 (x=94..109, y=29..49)
  c.fillRect(94, 29, 15, 20, PAL.OUTLINE);
  c.fillRect(95, 30, 13, 18, PAL.CYAN0);
  c.strokeRect(97, 33, 6, 6, PAL.CYAN4, 1);
  c.strokeRect(100, 37, 6, 6, PAL.CYAN3, 1);
  // 외벽 배수관 + 따뜻한 창문
  c.fillRect(117, 24, 4, 51, PAL.OUTLINE);
  c.fillRect(118, 24, 2, 51, PAL.MID1);
  drawWin(c, 111, 39, 3, 5, PAL.AMBER, PAL.GOLD2);
  drawAC(c, 96, 54);

  // 5) 우측 낮은 골목 담장(x=123..150, top=52) + 우측 끝 건물(x=149..180, top=31)
  drawBuilding(c, 123, 52, 28, BACK_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  drawBuilding(c, 149, 31, 31, BACK_H, PAL.DARK3, PAL.DARK2, PAL.MID2);
  drawAntenna(c, 166, 31, 8);
  // 외벽 환기 루버함 (외곽선 + 루버 슬릿 + 표시등)
  c.fillRect(153, 38, 12, 14, PAL.OUTLINE);
  c.fillRect(154, 39, 10, 12, PAL.DARK4);
  for (let ly = 41; ly <= 47; ly += 3) c.fillRect(156, ly, 6, 1, PAL.DARK1);
  c.px(161, 49, PAL.AMBER);
  drawWin(c, 170, 41, 4, 6, PAL.AMBER, PAL.GOLD2);
  drawWin(c, 156, 56, 5, 6, PAL.DARK1);
  return c;
}

function buildAlleyFront() {
  const c = make(FRONT_W, FRONT_H);
  // 좌측 셔터 차고
  drawBuilding(c, 0, 3, 34, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.MID2);
  c.fillRect(5, 9, 22, 19, PAL.OUTLINE);
  c.fillRect(6, 10, 20, 18, PAL.DARK2);
  for (let sy = 13; sy < 27; sy += 3) c.fillRect(6, sy, 20, 1, PAL.DARK4);
  // 낮은 골목 벽
  drawBuilding(c, 33, 10, 28, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.MID1);
  // 중단 연립
  drawBuilding(c, 60, 6, 22, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.MID2);
  drawWin(c, 65, 11, 5, 5, PAL.DARK1);
  // 낮은 골목 통로
  drawBuilding(c, 81, 20, 20, FRONT_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  // 중앙-우측 주택
  drawBuilding(c, 100, 1, 24, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.MID2);
  c.fillRect(101, 10, 22, 1, PAL.MID2);
  c.fillRect(107, 14, 9, 14, PAL.DARK1);
  // 우측 골목 벽 + 환기통 + 따뜻한 창문
  drawBuilding(c, 123, 12, 27, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.MID1);
  drawAC(c, 128, 8);
  drawBuilding(c, 149, 4, 31, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.MID2);
  drawWin(c, 169, 10, 5, 5, PAL.AMBER, PAL.GOLD2);
  c.fillRect(156, 15, 8, 13, PAL.DARK1);
  return c;
}

// =========================================================================
// 2. BAZAAR (시장통) — 기와 처마 곡선 야시장 + 등롱 가랜드 + 줄무늬 노점 천막 (◇/❐ 완전 폐기!)
// =========================================================================
// 공통: 곡선 기와 처마 지붕 (위로 살짝 말려 올라간 동양 야시장 처마 · 좌우 끝면 외곽선 완결)
function drawCurvedEave(c, x0, x1, topY, eaveH, roofCol, rimCol) {
  const mid = (x0 + x1) * 0.5;
  const half = (x1 - x0) * 0.5;
  for (let x = x0; x <= x1; x++) {
    const u = Math.abs(x - mid) / Math.max(1, half);
    // 중앙은 완만히 높고 양끝 처마는 살짝 들려 올라가는 곡선
    const curveTop = Math.round(topY + (1.0 - u * u) * -4 + Math.pow(u, 4) * -3);
    const bot = topY + eaveH;
    c.fillRect(x, curveTop - 1, 1, bot - curveTop + 2, PAL.OUTLINE);
    if (x === x0 || x === x1) continue;
    c.fillRect(x, curveTop, 1, bot - curveTop, roofCol);
    c.px(x, curveTop, rimCol);
    if ((x - x0) % 4 === 0 && bot - curveTop > 3) {
      c.fillRect(x, curveTop + 1, 1, bot - curveTop - 2, PAL.DARK1);
    }
  }
}

function buildBazaarBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 2층 야시장 기와 누각 (x=8..68, 처마 2단)
  drawBuilding(c, 14, 24, 48, BACK_H, PAL.WOOD1, PAL.WOOD0, PAL.WOOD3);
  drawBuilding(c, 22, 13, 32, 26, PAL.WOOD2, PAL.WOOD1, PAL.AMBER);
  drawCurvedEave(c, 16, 58, 12, 5, PAL.DARK3, PAL.PINK2);
  drawCurvedEave(c, 7, 68, 25, 6, PAL.DARK3, PAL.GOLD1);
  // 누각 중앙 붉은 현판 + 황금 문양(수평 바 — 다이아몬드 금지!)
  c.fillRect(28, 18, 20, 6, PAL.OUTLINE);
  c.fillRect(29, 19, 18, 4, PAL.PINK0);
  c.fillRect(31, 20, 4, 2, PAL.GOLD2);
  c.fillRect(37, 20, 4, 2, PAL.GOLD2);
  c.fillRect(43, 20, 2, 2, PAL.WHITE);
  // 좌측 누각 따뜻한 격자 창호 3칸
  for (const wx of [19, 32, 45]) {
    drawWin(c, wx, 36, 9, 11, PAL.GOLD1, PAL.GOLD2);
    c.fillRect(wx + 4, 36, 1, 11, PAL.WOOD0);
    c.fillRect(wx, 41, 9, 1, PAL.WOOD0);
  }
  // 처마 끝 매달린 붉은 등롱 2개
  for (const lx of [12, 63]) {
    c.fillRect(lx - 2, 32, 5, 7, PAL.OUTLINE);
    c.fillRect(lx - 1, 33, 3, 5, PAL.PINK2);
    c.px(lx, 35, PAL.GOLD2);
  }

  // 2) 중앙 낮은 노점 아케이드 + 공중 등롱 가랜드 (x=66..112)
  drawBuilding(c, 64, 46, 48, BACK_H, PAL.WOOD0, PAL.DARK1, PAL.AMBER);
  // 김 오르는 포장마차 작은 연통(좌, 외곽선 완결 캡 — 고아 부유 픽셀 ZERO)
  c.fillRect(72, 34, 5, 13, PAL.OUTLINE);
  c.fillRect(73, 35, 3, 12, PAL.DARK4);
  c.fillRect(71, 32, 7, 3, PAL.OUTLINE);
  c.fillRect(72, 33, 5, 1, PAL.SILV1);
  // 누각(66,27) ~ 우측 찻집(110,23) 사이 처진 등롱 가랜드 (중간 3개만 매달아 양끝 처마 등롱과 >=10px 이격)
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const gx = Math.round(67 + t * 42);
    const gy = Math.round(28 + Math.sin(t * Math.PI) * 8);
    if (i < 4) {
      const nx = Math.round(67 + ((i + 1) / 4) * 42);
      const ny = Math.round(28 + Math.sin(((i + 1) / 4) * Math.PI) * 8);
      c.line(gx, gy, nx, ny, PAL.OUTLINE, 1);
    }
    if (i >= 1 && i <= 3) {
      const lc = (i % 2 === 1) ? PAL.GOLD2 : PAL.PINK2;
      c.fillRect(gx - 2, gy + 1, 5, 6, PAL.OUTLINE);
      c.fillRect(gx - 1, gy + 2, 3, 4, lc);
      c.px(gx, gy + 3, PAL.WHITE);
    }
  }

  // 3) 우측 2층 야시장 국수·찻집 기와 누각 (x=108..176)
  drawBuilding(c, 112, 22, 58, BACK_H, PAL.WOOD1, PAL.WOOD0, PAL.AMBER);
  drawBuilding(c, 124, 10, 34, 14, PAL.WOOD2, PAL.WOOD1, PAL.GOLD2);
  drawCurvedEave(c, 118, 164, 9, 5, PAL.DARK3, PAL.GOLD2);
  drawCurvedEave(c, 106, 176, 23, 6, PAL.DARK3, PAL.CYAN3);
  // 우측 상층 발광 황금 등불 창
  drawWin(c, 131, 15, 20, 6, PAL.GOLD1, PAL.WHITE);
  for (let gx = 136; gx <= 146; gx += 5) c.fillRect(gx, 15, 1, 6, PAL.WOOD0);
  // 우측 목조 세로 간판(청록+황금 글씨 바)
  c.fillRect(114, 33, 10, 24, PAL.OUTLINE);
  c.fillRect(115, 34, 8, 22, PAL.CYAN0);
  for (let sy = 37; sy <= 51; sy += 5) c.fillRect(117, sy, 4, 2, PAL.CYAN4);
  // 우측 따뜻한 상점 창 2칸
  drawWin(c, 132, 36, 11, 10, PAL.AMBER, PAL.GOLD2);
  drawWin(c, 150, 36, 11, 10, PAL.GOLD1, PAL.WHITE);
  for (const lx of [110, 171]) {
    c.fillRect(lx - 2, 30, 5, 7, PAL.OUTLINE);
    c.fillRect(lx - 1, 31, 3, 5, PAL.GOLD1);
    c.px(lx, 33, PAL.WHITE);
  }
  return c;
}

function buildBazaarFront() {
  const c = make(FRONT_W, FRONT_H);
  // 3개의 줄무늬 시장 노점 천막 + 밑에 매달린 작은 노란 등불 + 목조 카운터
  const stalls = [
    { x: 2, w: 50, top: 6, c1: PAL.PINK1, c2: PAL.WOOD3 },
    { x: 60, w: 54, top: 4, c1: PAL.WOOD2, c2: PAL.GOLD1 },
    { x: 122, w: 54, top: 7, c1: PAL.PINK0, c2: PAL.AMBER },
  ];
  // 노점 사이 낮은 목조 담장
  drawBuilding(c, 0, 14, FRONT_W, FRONT_H, PAL.WOOD0, PAL.DARK1, PAL.WOOD2);
  for (const st of stalls) {
    // 어닝 지붕(줄무늬 경사 천막)
    c.fillRect(st.x, st.top, st.w, FRONT_H - st.top, PAL.OUTLINE);
    c.fillRect(st.x + 1, st.top + 8, st.w - 2, FRONT_H - st.top - 8, PAL.DARK1);
    for (let sx = st.x + 1; sx < st.x + st.w - 1; sx += 4) {
      const col = (((sx - st.x) >> 2) & 1) === 0 ? st.c1 : st.c2;
      c.fillRect(sx, st.top + 1, Math.min(4, st.x + st.w - 1 - sx), 6, col);
      // 물결 스캘럽 하단
      c.fillRect(sx + 1, st.top + 7, 2, 2, col);
    }
    c.fillRect(st.x + 1, st.top + 1, st.w - 2, 1, PAL.WHITE);
    // 노점 내부 등불 + 진열대
    c.fillRect(st.x + 1, FRONT_H - 7, st.w - 2, 7, PAL.WOOD1);
    c.fillRect(st.x + 1, FRONT_H - 7, st.w - 2, 1, PAL.AMBER);
    for (const dx of [12, Math.floor(st.w * 0.5), st.w - 14]) {
      c.fillRect(st.x + dx - 1, st.top + 10, 3, 4, PAL.GOLD1);
      c.px(st.x + dx, st.top + 11, PAL.WHITE);
    }
  }
  return c;
}

// =========================================================================
// 3. HARBOR (안개 부두) — 경사 슬레이트 창고 + 항만 크레인 + 닻 부두청사 + 석조 등대
// =========================================================================
function buildHarborBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 경사 슬레이트 항만 창고(박공지붕 x=2..36, top=33..44 · 최외곽 1px OUTLINE 보존)
  c.fillTri(2, 44, 36, 44, 19, 32, PAL.OUTLINE);
  c.fillTri(4, 44, 34, 44, 19, 34, PAL.DARK3);
  c.line(4, 43, 19, 34, PAL.CYAN2, 1);
  c.line(19, 34, 34, 43, PAL.CYAN1, 1);
  drawBuilding(c, 4, 44, 30, BACK_H, PAL.DARK2, PAL.DARK1, PAL.CYAN1);
  for (let cx = 8; cx < 32; cx += 6) c.fillRect(cx, 46, 1, 28, PAL.DARK3);
  drawWin(c, 10, 51, 5, 4, PAL.AMBER, PAL.GOLD2);
  drawWin(c, 22, 51, 5, 4, PAL.AMBER, PAL.GOLD2);

  // 2) 중앙-좌측 낮은 부두 선착장 기단(x=34..90, top=52) — 송전 철탑(offset_x=54) 양다리 개방·크레인 비겹침
  drawBuilding(c, 34, 52, 56, BACK_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  drawWin(c, 58, 59, 6, 5, PAL.CYAN0, PAL.CYAN3);

  // 3) 중앙-우측 항만 닻 청사 + 강철 갠트리 크레인 (x=88..134 — 철탑 우측 다리 x<=80과 >=12px 완전 분리)
  // 강철 크레인 타워(x=93..107, top=16..42) + 수평 붐(x=85..136, y=12..17)
  c.fillRect(93, 16, 14, 28, PAL.OUTLINE);
  c.fillRect(94, 17, 12, 27, PAL.DARK1);
  c.fillRect(94, 17, 2, 27, PAL.MID2);
  c.fillRect(104, 17, 2, 27, PAL.MID1);
  c.line(95, 19, 104, 30, PAL.SILV1, 1);
  c.line(104, 19, 95, 30, PAL.MID2, 1);
  c.line(95, 31, 104, 42, PAL.SILV1, 1);
  c.line(104, 31, 95, 42, PAL.MID2, 1);
  // 크레인 운전실(시안 창)
  c.fillRect(96, 18, 8, 6, PAL.OUTLINE);
  c.fillRect(97, 19, 6, 4, PAL.CYAN3);
  // 크레인 수평 붐 트러스 + 매달린 컨테이너 후크
  c.fillRect(85, 12, 51, 5, PAL.OUTLINE);
  c.fillRect(86, 13, 49, 3, PAL.DARK4);
  c.fillRect(86, 13, 49, 1, PAL.CYAN3);
  c.line(100, 7, 88, 12, PAL.OUTLINE, 2);
  c.line(100, 7, 132, 12, PAL.OUTLINE, 2);
  c.line(100, 8, 89, 12, PAL.SILV1, 1);
  c.line(100, 8, 131, 12, PAL.SILV1, 1);
  // 매달린 와이어(밝은 배경 대비 OUTLINE + 점 하이라이트) + 화물 컨테이너
  c.fillRect(126, 17, 1, 14, PAL.OUTLINE);
  for (let wy = 19; wy < 30; wy += 3) c.px(126, wy, PAL.SILV1);
  c.fillRect(122, 31, 9, 6, PAL.OUTLINE);
  c.fillRect(123, 32, 7, 4, PAL.CYAN1);
  c.fillRect(123, 32, 7, 1, PAL.CYAN3);

  // 항만 닻 청사(x=88..134, top=36 — 앞겹 지붕 위로 닻 곡선 갈고리가 100% 노출)
  drawBuilding(c, 88, 36, 46, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  // 발광 닻 엠블럼(x=100..122, y=39..54, 중심 x=111)
  c.fillRect(100, 39, 22, 15, PAL.OUTLINE);
  c.fillRect(101, 40, 20, 13, PAL.CYAN0);
  // 선명한 픽셀 닻(고리 + 축 + 횡봉 + 양쪽 곡선 갈고리)
  c.fillRect(110, 41, 2, 10, PAL.CYAN4);
  c.px(110, 41, PAL.WHITE); c.px(111, 41, PAL.WHITE);
  c.fillRect(107, 44, 8, 1, PAL.CYAN3);
  c.fillRect(106, 50, 10, 2, PAL.CYAN4);
  c.fillRect(105, 48, 2, 3, PAL.CYAN4);
  c.fillRect(115, 48, 2, 3, PAL.CYAN4);
  c.px(105, 48, PAL.WHITE); c.px(116, 48, PAL.WHITE);
  // 좌/우 둥근 현창
  drawWin(c, 92, 58, 4, 4, PAL.AMBER, PAL.GOLD2);
  drawWin(c, 126, 58, 4, 4, PAL.AMBER, PAL.GOLD2);

  // 4) 우측 계단식 석조 등대(중심 x=156, top=4..75) + 저층 창고(x=166..180)
  drawBuilding(c, 165, 47, 15, BACK_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  drawWin(c, 170, 55, 4, 4, PAL.AMBER, PAL.GOLD2);
  // 테이퍼드 등대 몸체
  for (let y = 20; y < BACK_H; y++) {
    const t = (y - 20) / (BACK_H - 20);
    const half = Math.round(7 + t * 4);
    const col = ((y >= 34 && y <= 40) || (y >= 52 && y <= 58)) ? PAL.CYAN1 : PAL.DARK4;
    c.fillRect(156 - half - 1, y, half * 2 + 2, 1, PAL.OUTLINE);
    c.fillRect(156 - half, y, half * 2, 1, col);
    c.fillRect(156 - half, y, 2, 1, (col === PAL.CYAN1) ? PAL.CYAN3 : PAL.MID2);
  }
  // 등대 갤러리 난간 + 황금 랜턴 돔 + 첨탑
  c.fillRect(144, 18, 24, 4, PAL.OUTLINE);
  c.fillRect(145, 19, 22, 2, PAL.CYAN3);
  c.fillRect(148, 9, 16, 10, PAL.OUTLINE);
  c.fillRect(149, 10, 14, 8, PAL.GOLD1);
  c.fillRect(151, 11, 10, 6, PAL.GOLD2);
  c.fillRect(153, 12, 6, 4, PAL.WHITE);
  c.fillRect(149, 6, 14, 4, PAL.OUTLINE);
  c.fillRect(150, 7, 12, 2, PAL.DARK4);
  c.fillRect(154, 3, 4, 4, PAL.OUTLINE);
  c.fillRect(155, 4, 2, 2, PAL.CYAN4);
  return c;
}

function buildHarborFront() {
  const c = make(FRONT_W, FRONT_H);
  // 좌측 청록 골판 컨테이너 + 상단 적재 소형 컨테이너
  drawBuilding(c, 0, 7, 42, FRONT_H, PAL.CYAN1, PAL.CYAN0, PAL.CYAN3);
  for (let sx = 4; sx < 40; sx += 5) c.fillRect(sx, 9, 2, 19, PAL.DARK1);
  drawBuilding(c, 9, 1, 24, 8, PAL.DARK4, PAL.DARK3, PAL.MID2);
  // 부두 방파제 + 계류주 + 나무 상자
  drawBuilding(c, 41, 16, 40, FRONT_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  c.fillRect(48, 11, 14, 6, PAL.OUTLINE); c.fillRect(49, 12, 12, 4, PAL.WOOD2);
  c.fillRect(67, 12, 9, 5, PAL.OUTLINE); c.fillRect(68, 13, 7, 3, PAL.DARK4);
  // 중앙 부두 창고
  drawBuilding(c, 80, 6, 42, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.MID2);
  drawWin(c, 87, 12, 7, 6, PAL.AMBER, PAL.GOLD2);
  c.fillRect(102, 14, 11, 14, PAL.DARK1);
  // 우측 계류주 + 핑크 적재 컨테이너
  drawBuilding(c, 121, 18, 22, FRONT_H, PAL.DARK2, PAL.DARK1, PAL.CYAN2);
  c.fillRect(126, 13, 4, 6, PAL.OUTLINE); c.fillRect(127, 14, 2, 4, PAL.SILV1);
  c.fillRect(135, 13, 4, 6, PAL.OUTLINE); c.fillRect(136, 14, 2, 4, PAL.SILV1);
  drawBuilding(c, 142, 8, 38, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  for (let sx = 146; sx < 178; sx += 5) c.fillRect(sx, 10, 2, 18, PAL.DARK1);
  drawBuilding(c, 151, 3, 21, 6, PAL.PINK0, PAL.DARK1, PAL.PINK2);
  return c;
}

// =========================================================================
// 4. NEON_ROW (네온 거리) — 돌출 고양이귀·초승달 네온 + 비상계단 + 파동 이퀄라이저 클럽 (◇ 폐기!)
// =========================================================================
function buildNeonRowBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 사이버 아케이드 빌딩 (x=10..56, top=11) + 옥상 대형 핑크 네온 고양이 귀 간판!
  drawBuilding(c, 0, 32, 12, BACK_H, PAL.DARK2, PAL.DARK1, PAL.PINK2);
  drawBuilding(c, 10, 14, 46, BACK_H, PAL.DARK3, PAL.DARK2, PAL.PINK2);
  // 옥상 위 핑크 네온 고양이 얼굴+귀 아케이드 사인(x=18..48, y=4..28)
  c.fillRect(17, 10, 32, 19, PAL.OUTLINE);
  c.fillRect(18, 11, 30, 17, PAL.DARK1);
  c.strokeRect(19, 12, 28, 15, PAL.PINK2, 1);
  // 뾰족 고양이 귀 2개
  c.fillTri(21, 11, 29, 11, 24, 3, PAL.OUTLINE);
  c.fillTri(22, 11, 28, 11, 24, 5, PAL.PINK2);
  c.fillTri(37, 11, 45, 11, 42, 3, PAL.OUTLINE);
  c.fillTri(38, 11, 44, 11, 42, 5, PAL.PINK2);
  // 네온 고양이 눈 + 수염
  c.fillRect(24, 17, 4, 2, PAL.CYAN4);
  c.fillRect(38, 17, 4, 2, PAL.CYAN4);
  c.fillRect(31, 20, 4, 2, PAL.PINK3);
  c.fillRect(21, 21, 5, 1, PAL.PINK3);
  c.fillRect(40, 21, 5, 1, PAL.PINK3);
  // 건물 하단 수평 네온 튜브 & 아케이드 창
  c.fillRect(15, 34, 36, 2, PAL.CYAN3);
  c.fillRect(15, 39, 36, 2, PAL.PURP2);
  for (let wx = 16; wx <= 44; wx += 9) drawWin(c, wx, 46, 5, 6, PAL.AMBER, PAL.GOLD2);

  // 외벽 지그재그 철제 비상계단 + 안전 난간·수직 포스트 (x=55..67, y=20..72) — 네온 거리 뒷골목 입체감
  c.fillRect(65, 20, 2, 52, PAL.OUTLINE);
  c.fillRect(66, 21, 1, 50, PAL.MID1);
  for (let fy = 24; fy <= 60; fy += 12) {
    // 발코니 상단 안전 난간 + 발루스터
    c.fillRect(55, fy - 4, 12, 2, PAL.OUTLINE);
    c.fillRect(56, fy - 4, 10, 1, PAL.MID2);
    for (const bx of [58, 62]) {
      c.fillRect(bx, fy - 3, 1, 3, PAL.OUTLINE);
    }
    // 발코니 바닥판
    c.fillRect(55, fy, 12, 2, PAL.OUTLINE);
    c.fillRect(56, fy, 10, 1, PAL.SILV1);
    // 교차 경사 계단 스트링거
    const rev = ((fy - 24) / 12) % 2 === 1;
    const xA = rev ? 64 : 57;
    const xB = rev ? 57 : 64;
    c.line(xA, fy + 1, xB, fy + 11, PAL.OUTLINE, 2);
    c.line(xA, fy + 1, xB, fy + 11, PAL.MID2, 1);
  }

  // 2) 중앙 낮은 네온 바 통로(x=66..102, top=46) — 네온 중계주(offset_x=84) 자리 개방
  drawBuilding(c, 66, 46, 37, BACK_H, PAL.DARK2, PAL.DARK1, PAL.PURP2);
  c.fillRect(72, 53, 24, 5, PAL.OUTLINE);
  c.fillRect(73, 54, 22, 3, PAL.CYAN0);
  c.fillRect(75, 55, 18, 1, PAL.CYAN4);

  // 3) 우측 사이버 클럽 타워(x=101..155, top=8) + LED 이퀄라이저 파동 전광판 + 옥상 위성 접시
  drawBuilding(c, 101, 10, 54, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  // 옥상 소형 위성 접시(x=140, y=3..10)
  c.fillRect(142, 4, 8, 6, PAL.OUTLINE);
  c.fillRect(143, 5, 6, 4, PAL.SILV2);
  c.fillRect(145, 9, 2, 2, PAL.MID1);
  // 대형 시안 LED 오디오 이퀄라이저 전광판(x=107..149, y=15..35)
  c.fillRect(107, 15, 42, 20, PAL.OUTLINE);
  c.fillRect(108, 16, 40, 18, PAL.CYAN0);
  c.strokeRect(108, 16, 40, 18, PAL.CYAN2, 1);
  const bars = [5, 11, 8, 14, 9, 13, 6, 10, 7];
  for (let bi = 0; bi < bars.length; bi++) {
    const bx = 111 + bi * 4;
    const bh = bars[bi];
    c.fillRect(bx, 32 - bh, 3, bh, (bi % 3 === 1) ? PAL.PINK2 : PAL.CYAN3);
    c.fillRect(bx, 32 - bh, 3, 2, PAL.WHITE);
  }
  // 하단 돌출 네온 띠 + 컬러 클럽 창
  c.fillRect(106, 39, 44, 4, PAL.OUTLINE);
  c.fillRect(107, 40, 42, 2, PAL.PINK2);
  for (let r = 0; r < 3; r++) {
    drawWin(c, 110, 48 + r * 8, 7, 4, PAL.GOLD1, PAL.GOLD2);
    drawWin(c, 124, 48 + r * 8, 7, 4, PAL.CYAN3, PAL.CYAN4);
    drawWin(c, 138, 48 + r * 8, 7, 4, PAL.PINK2, PAL.PINK3);
  }

  // 4) 최우측 초승달 네온 라멘집(x=154..180, top=29)
  drawBuilding(c, 154, 29, 26, BACK_H, PAL.WOOD0, PAL.DARK1, PAL.GOLD2);
  // 수제 픽셀 초승달 네온 사인(x=159..174, y=34..49 — 양 뿔끝이 날렵한 완벽 곡선)
  c.fillRect(159, 34, 16, 16, PAL.OUTLINE);
  c.fillRect(160, 35, 14, 14, PAL.DARK1);
  const crescent = [
    '....211...',
    '..2111....',
    '.211......',
    '211.......',
    '211.......',
    '211.......',
    '211.......',
    '.211......',
    '..2111....',
    '....211...',
  ];
  for (let ry = 0; ry < crescent.length; ry++) {
    for (let rx = 0; rx < crescent[ry].length; rx++) {
      const ch = crescent[ry][rx];
      if (ch === '1') c.px(162 + rx, 37 + ry, PAL.GOLD2);
      else if (ch === '2') c.px(162 + rx, 37 + ry, PAL.WHITE);
    }
  }
  c.px(170, 41, PAL.GOLD1);
  c.px(171, 41, PAL.WHITE);
  drawWin(c, 162, 55, 10, 5, PAL.PINK2, PAL.PINK3);
  return c;
}

function buildNeonRowFront() {
  const c = make(FRONT_W, FRONT_H);
  // 경사 돌출 캔틸레버 네온 캐노피 + 자판기 + 아케이드 입구
  drawBuilding(c, 0, 5, 44, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.PINK2);
  c.fillRect(3, 9, 38, 5, PAL.OUTLINE);
  c.fillRect(4, 10, 36, 3, PAL.PINK2);
  c.fillRect(6, 11, 32, 1, PAL.WHITE);
  // 밝은 자판기(좌)
  c.fillRect(26, 16, 12, 12, PAL.OUTLINE);
  c.fillRect(27, 17, 10, 6, PAL.CYAN4);
  c.fillRect(27, 23, 10, 5, PAL.PINK1);

  drawBuilding(c, 43, 11, 40, FRONT_H, PAL.WOOD0, PAL.DARK1, PAL.CYAN3);
  c.fillRect(49, 15, 28, 4, PAL.OUTLINE);
  c.fillRect(50, 16, 26, 2, PAL.PURP2);

  drawBuilding(c, 82, 2, 48, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.CYAN4);
  c.fillRect(88, 7, 36, 6, PAL.OUTLINE);
  c.fillRect(89, 8, 34, 4, PAL.CYAN2);
  c.fillRect(91, 9, 30, 2, PAL.CYAN4);
  c.fillRect(93, 16, 12, 12, PAL.DARK1);
  drawWin(c, 112, 17, 10, 6, PAL.GOLD1, PAL.WHITE);

  drawBuilding(c, 129, 8, 51, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.PINK2);
  c.fillRect(136, 12, 18, 4, PAL.OUTLINE); c.fillRect(137, 13, 16, 2, PAL.GOLD2);
  c.fillRect(160, 14, 14, 14, PAL.DARK1);
  c.fillRect(162, 17, 10, 4, PAL.CYAN3);
  return c;
}

// =========================================================================
// 5. CLOCKTOWER (시계탑 첨탑) — 경사 고딕 망사르드·박공 지붕 + 장미창 + 황동 대형 종루
// =========================================================================
function buildClocktowerBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 고딕 경사 박공 저택 (x=0..44 · 최외곽 1px OUTLINE 보존)
  c.fillTri(0, 38, 44, 38, 22, 16, PAL.OUTLINE);
  c.fillTri(2, 38, 42, 38, 22, 18, PAL.DARK3);
  c.line(2, 37, 22, 18, PAL.AMBER, 1);
  c.line(22, 18, 42, 37, PAL.GOLD1, 1);
  // 작은 도머 첨탑 + 굴뚝
  c.fillRect(20, 11, 4, 7, PAL.OUTLINE);
  c.fillRect(21, 12, 2, 5, PAL.GOLD2);
  drawBuilding(c, 2, 38, 40, BACK_H, PAL.DARK2, PAL.DARK1, PAL.AMBER);
  // 아치형 랜싯 창 3개
  for (const wx of [8, 19, 30]) {
    c.fillRect(wx - 1, 45, 7, 12, PAL.OUTLINE);
    c.fillRect(wx, 47, 5, 9, PAL.AMBER);
    c.fillRect(wx + 1, 46, 3, 2, PAL.GOLD2);
    c.px(wx + 2, 45, PAL.GOLD2);
  }

  // 2) 좌측 낮은 회랑 (x=41..68, top=47) — 시계 첨탑주(offset_x=48) 자리 개방
  drawBuilding(c, 41, 47, 28, BACK_H, PAL.WOOD0, PAL.DARK1, PAL.MID2);
  drawWin(c, 54, 54, 6, 8, PAL.PURP1, PAL.PURP2);

  // 3) 중앙 웅장한 고딕 종루 시계탑 (x=66..120, top=2..75 · 최외곽 1px OUTLINE 보존)
  // 뾰족 고딕 피라미드 지붕(x=66..120, y=5..22) + 황금 피뢰첨탑
  c.fillTri(66, 22, 120, 22, 93, 5, PAL.OUTLINE);
  c.fillTri(69, 22, 117, 22, 93, 7, PAL.DARK4);
  c.line(69, 21, 93, 7, PAL.GOLD1, 1);
  c.line(93, 7, 117, 21, PAL.AMBER, 1);
  c.fillRect(92, 1, 3, 7, PAL.OUTLINE);
  c.fillRect(93, 2, 1, 5, PAL.GOLD2);
  // 종루 본체 + 양옆 석조 부벽(버트레스)
  drawBuilding(c, 68, 22, 50, BACK_H, PAL.DARK3, PAL.DARK2, PAL.GOLD2);
  c.fillRect(65, 28, 5, 47, PAL.OUTLINE); c.fillRect(66, 29, 3, 46, PAL.DARK4);
  c.fillRect(116, 28, 5, 47, PAL.OUTLINE); c.fillRect(117, 29, 3, 46, PAL.DARK4);
  // 대형 황동 시계판(중심 93, 38, 반경 13px)
  c.fillCircle(93, 38, 13, PAL.OUTLINE);
  c.fillCircle(93, 38, 12, PAL.AMBER);
  c.fillCircle(93, 38, 11, PAL.GOLD2);
  c.fillCircle(93, 38, 9, PAL.DARK2);
  // 시계 눈금 + 정밀 시침/분침
  c.px(93, 30, PAL.WHITE); c.px(101, 38, PAL.WHITE);
  c.px(93, 46, PAL.WHITE); c.px(85, 38, PAL.WHITE);
  c.px(98, 32, PAL.GOLD1); c.px(98, 44, PAL.GOLD1);
  c.px(88, 32, PAL.GOLD1); c.px(88, 44, PAL.GOLD1);
  c.line(93, 38, 99, 33, PAL.WHITE, 1);
  c.line(93, 38, 88, 35, PAL.GOLD2, 1);
  c.fillRect(92, 37, 3, 3, PAL.GOLD1);
  // 하단 아치형 시안 스테인드글라스 포털
  c.fillRect(86, 54, 15, 21, PAL.OUTLINE);
  c.fillRect(87, 56, 13, 19, PAL.DARK1);
  c.fillRect(89, 58, 9, 10, PAL.CYAN0);
  c.fillRect(91, 59, 5, 7, PAL.CYAN3);
  c.px(93, 57, PAL.CYAN4);

  // 4) 우측 고딕 장미창 예배당 + 경사 망사르드 탑(x=119..180)
  drawBuilding(c, 119, 45, 23, BACK_H, PAL.WOOD0, PAL.DARK1, PAL.AMBER);
  // 고딕 장미창(원형 스테인드글라스)
  c.fillCircle(130, 56, 7, PAL.OUTLINE);
  c.fillCircle(130, 56, 6, PAL.WOOD2);
  c.fillCircle(130, 56, 4, PAL.DARK1);
  c.px(130, 56, PAL.GOLD2);
  c.px(130, 53, PAL.PINK2); c.px(130, 59, PAL.PINK2);
  c.px(127, 56, PAL.GOLD1); c.px(133, 56, PAL.GOLD1);

  // 우측 경사 망사르드 첨탑(x=140..179, top=14..75 · 최외곽 1px OUTLINE 보존)
  c.fillTri(140, 32, 179, 32, 160, 14, PAL.OUTLINE);
  c.fillTri(142, 32, 177, 32, 160, 16, PAL.DARK4);
  c.line(142, 31, 160, 16, PAL.MID2, 1);
  c.line(160, 16, 177, 31, PAL.AMBER, 1);
  c.fillRect(158, 8, 5, 8, PAL.OUTLINE);
  c.fillRect(159, 9, 3, 6, PAL.AMBER);
  c.fillRect(160, 9, 1, 5, PAL.GOLD2);
  drawBuilding(c, 141, 32, 38, BACK_H, PAL.DARK3, PAL.DARK2, PAL.MID2);
  drawWin(c, 149, 41, 6, 10, PAL.AMBER, PAL.GOLD2);
  drawWin(c, 164, 41, 6, 10, PAL.AMBER, PAL.GOLD2);
  return c;
}

function buildClocktowerFront() {
  const c = make(FRONT_W, FRONT_H);
  // 고딕 성곽 흉벽(배틀먼트) + 아치 회랑 + 황동 피니얼
  drawBuilding(c, 0, 5, 42, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.AMBER);
  for (let bx = 2; bx < 40; bx += 8) {
    c.fillRect(bx, 1, 5, 5, PAL.OUTLINE);
    c.fillRect(bx + 1, 2, 3, 4, PAL.DARK4);
  }
  drawWin(c, 10, 11, 5, 10, PAL.DARK1);
  drawWin(c, 24, 11, 5, 10, PAL.AMBER, PAL.GOLD2);

  drawBuilding(c, 41, 13, 35, FRONT_H, PAL.WOOD0, PAL.DARK1, PAL.WOOD2);
  drawWin(c, 54, 17, 7, 7, PAL.GOLD1, PAL.WHITE);

  drawBuilding(c, 75, 7, 34, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.GOLD2);
  c.fillRect(86, 13, 12, 15, PAL.DARK1);
  drawWin(c, 89, 16, 6, 5, PAL.CYAN3, PAL.CYAN4);

  drawBuilding(c, 108, 14, 30, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.MID1);
  drawWin(c, 119, 18, 7, 6, PAL.PURP2, PAL.WHITE);

  drawBuilding(c, 137, 4, 43, FRONT_H, PAL.WOOD1, PAL.WOOD0, PAL.AMBER);
  for (let bx = 140; bx < 178; bx += 8) {
    c.fillRect(bx, 0, 5, 5, PAL.OUTLINE);
    c.fillRect(bx + 1, 1, 3, 4, PAL.WOOD2);
  }
  drawWin(c, 147, 11, 6, 9, PAL.AMBER, PAL.GOLD2);
  c.fillRect(163, 12, 9, 16, PAL.DARK1);
  return c;
}

// =========================================================================
// 6. SKYLINE (전망탑 옥상) — 사선 경사 유리 아트리움 + 발광 스카이브릿지 + 옥상 헬리패드(H)
// =========================================================================
function buildSkylineBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 사선 경사 크라운 사이버 타워(x=2..44, top=16..28 경사 지붕) — 전송탑(offset_x=56) 좌측과 호흡
  for (let x = 2; x <= 44; x++) {
    const t = (x - 2) / 42;
    const ty = Math.round(28 - t * 14);
    c.fillRect(x, ty, 1, BACK_H - ty, (x === 2 || x === 44) ? PAL.OUTLINE : PAL.DARK2);
    c.px(x, ty, PAL.OUTLINE);
    c.px(x, ty + 1, PAL.CYAN3);
  }
  // 사선 유리 커튼월 띠
  for (let wy = 32; wy < 70; wy += 6) {
    c.fillRect(6, wy, 34, 2, (wy % 12 === 0) ? PAL.CYAN1 : PAL.DARK4);
    c.fillRect(8, wy, 10, 1, PAL.CYAN3);
  }

  // 2) 공중 유리 스카이브릿지(x=44..94, y=34..43) — 두 메가타워 사이 공중을 잇는 미래 도시 통로!
  drawBuilding(c, 44, 52, 50, BACK_H, PAL.DARK1, PAL.OUTLINE, PAL.DARK4);
  c.fillRect(43, 33, 52, 11, PAL.OUTLINE);
  c.fillRect(44, 34, 50, 9, PAL.DARK3);
  c.fillRect(44, 34, 50, 1, PAL.CYAN4);
  c.fillRect(44, 37, 50, 4, PAL.CYAN0);
  for (let bx = 47; bx < 92; bx += 6) {
    c.fillRect(bx, 38, 4, 2, (bx % 12 === 5) ? PAL.CYAN4 : PAL.CYAN3);
  }
  c.fillRect(44, 42, 50, 1, PAL.PINK2);
  // 스카이브릿지 하단 강철 아치 트러스
  c.line(45, 44, 58, 52, PAL.OUTLINE, 2);
  c.line(93, 44, 80, 52, PAL.OUTLINE, 2);
  c.line(45, 44, 58, 52, PAL.SILV1, 1);
  c.line(93, 44, 80, 52, PAL.SILV1, 1);

  // 3) 중앙-우측 사선 유리 아트리움 메가-모놀리스(x=92..144, top=6..20 경사 크라운)
  for (let x = 92; x <= 144; x++) {
    const t = (x - 92) / 52;
    const ty = Math.round(7 + t * 14);
    c.fillRect(x, ty, 1, BACK_H - ty, (x === 92 || x === 144) ? PAL.OUTLINE : PAL.DARK3);
    c.px(x, ty, PAL.OUTLINE);
    c.px(x, ty + 1, PAL.CYAN4);
  }
  // 옥상 안테나 첨탑
  c.fillRect(96, 1, 3, 7, PAL.OUTLINE);
  c.fillRect(97, 2, 1, 5, PAL.PINK2);
  // 발광 시안 쉐브론(꺾쇠) 아트리움 엠블럼 (x=104..132, y=18..34 — 다이아몬드 폐기!)
  c.fillRect(104, 18, 28, 16, PAL.OUTLINE);
  c.fillRect(105, 19, 26, 14, PAL.CYAN0);
  c.line(110, 29, 118, 22, PAL.CYAN4, 2);
  c.line(118, 22, 126, 29, PAL.CYAN4, 2);
  c.line(113, 31, 118, 26, PAL.WHITE, 1);
  c.line(118, 26, 123, 31, PAL.WHITE, 1);
  // 유리 파사드 수직/수평 빛 격자
  for (let gy = 39; gy < 72; gy += 6) {
    for (let gx = 98; gx <= 136; gx += 7) {
      const lit = ((gx + gy) % 5 === 0) ? PAL.GOLD2 : (((gx + gy) % 3 === 0) ? PAL.CYAN3 : PAL.DARK4);
      c.fillRect(gx, gy, 4, 3, lit);
    }
  }

  // 4) 최우측 옥상 헬리패드 타워(x=143..179, top=29) + 핑크 항공등 + 헬리패드 'H'
  drawBuilding(c, 143, 29, 36, BACK_H, PAL.DARK3, PAL.DARK2, PAL.PINK2);
  // 돌출 헬리패드 데크(x=145..177, y=24..29) + 외곽선 완결 항공등
  c.fillRect(145, 24, 32, 6, PAL.OUTLINE);
  c.fillRect(146, 25, 30, 4, PAL.DARK4);
  c.fillRect(146, 25, 30, 1, PAL.SILV2);
  c.fillRect(145, 21, 3, 4, PAL.OUTLINE); c.px(146, 22, PAL.PINK2);
  c.fillRect(174, 21, 3, 4, PAL.OUTLINE); c.px(175, 22, PAL.PINK2);
  // 헬리패드 측벽 핑크+라벤더 네온 띠 + H 마크
  c.fillRect(149, 34, 24, 12, PAL.OUTLINE);
  c.fillRect(150, 35, 22, 10, PAL.DARK1);
  // 픽셀 'H'
  c.fillRect(157, 37, 2, 6, PAL.PINK3);
  c.fillRect(163, 37, 2, 6, PAL.PINK3);
  c.fillRect(157, 39, 8, 2, PAL.WHITE);
  for (let sy = 50; sy < 70; sy += 6) {
    c.fillRect(149, sy, 24, 2, (sy % 12 === 2) ? PAL.PINK2 : PAL.PURP2);
  }
  return c;
}

function buildSkylineFront() {
  const c = make(FRONT_W, FRONT_H);
  // 미래형 유리 스카이라이트 프리즘 + 테라스 난간 + 시안 엣지 데크
  drawBuilding(c, 0, 10, 46, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  // 경사 유리 채광창(프리즘)
  c.fillTri(8, 10, 38, 10, 23, 2, PAL.OUTLINE);
  c.fillTri(10, 10, 36, 10, 23, 4, PAL.CYAN0);
  c.line(12, 9, 23, 4, PAL.CYAN3, 1);
  c.line(23, 4, 23, 10, PAL.OUTLINE, 1);
  c.fillRect(6, 15, 34, 3, PAL.CYAN1);

  drawBuilding(c, 45, 16, 44, FRONT_H, PAL.DARK2, PAL.DARK1, PAL.SILV1);
  // 테라스 시안 유리 난간 (밝은 배경에서도 외곽선 100% 완결)
  c.fillRect(45, 10, 44, 7, PAL.OUTLINE);
  for (let rx = 47; rx < 87; rx += 6) c.fillRect(rx, 13, 4, 3, PAL.CYAN0);
  c.fillRect(46, 11, 42, 1, PAL.CYAN4);

  drawBuilding(c, 88, 6, 48, FRONT_H, PAL.DARK4, PAL.DARK3, PAL.PINK2);
  c.fillRect(94, 11, 36, 4, PAL.OUTLINE);
  c.fillRect(95, 12, 34, 2, PAL.CYAN4);
  drawWin(c, 96, 19, 10, 5, PAL.GOLD2, PAL.WHITE);
  drawWin(c, 112, 19, 18, 5, PAL.PINK2, PAL.PINK3);

  drawBuilding(c, 135, 12, 45, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  c.fillRect(142, 8, 30, 5, PAL.OUTLINE);
  c.fillRect(143, 9, 28, 3, PAL.DARK4);
  c.fillRect(144, 9, 26, 1, PAL.SILV2);
  c.fillRect(142, 18, 14, 3, PAL.PURP2);
  c.fillRect(160, 18, 14, 3, PAL.PINK2);
  return c;
}

// =========================================================================
// 7. SUBWAY (폐역 지하도) — 아치 콘크리트 터널 + 고가 철골 교량 + 정차된 옛 전동차 실루엣 (일자 벽 폐기!)
// =========================================================================
function buildSubwayBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 지하 역사 배면 어두운 벽체(x=68..79 투명 틈 0px 완전 봉합) + 교각
  drawBuilding(c, 68, 34, 12, BACK_H, PAL.DARK1, PAL.OUTLINE, PAL.DARK2);
  c.fillRect(72, 36, 2, 39, PAL.DARK2);
  for (const px of [4, 76, 158]) {
    drawBuilding(c, px, 34, 14, BACK_H, PAL.DARK3, PAL.DARK2, PAL.SILV1);
  }
  // 좌측 아치형 콘크리트 지하철 터널 입구 (x=14..66, y=32..75) — 깊은 원근 터널
  drawBuilding(c, 12, 34, 58, BACK_H, PAL.DARK3, PAL.DARK2, PAL.SILV1);
  // 반원형 터널 아치 개구부 (중심 41, 56, 반경 19)
  for (let y = 37; y < BACK_H; y++) {
    for (let x = 20; x <= 62; x++) {
      const dx = x - 41;
      const dy = Math.min(0, y - 56);
      const d = Math.hypot(dx, dy);
      if (d <= 20 && d >= 16) {
        c.px(x, y, (d >= 19 || d <= 17) ? PAL.OUTLINE : PAL.SILV1);
      } else if (d < 16) {
        c.px(x, y, (d > 12) ? PAL.DARK1 : PAL.OUTLINE);
      }
    }
  }
  // 터널 내부 레일 & 상단 시안 터널등
  c.line(33, 74, 38, 56, PAL.MID2, 1);
  c.line(49, 74, 44, 56, PAL.MID2, 1);
  c.fillRect(36, 37, 10, 4, PAL.OUTLINE);
  c.fillRect(37, 38, 8, 2, PAL.CYAN4);

  // 2) 고가 트러스 철교 상판(x=0..180, y=26..35)
  c.fillRect(0, 26, BACK_W, 9, PAL.OUTLINE);
  c.fillRect(0, 27, BACK_W, 7, PAL.DARK4);
  c.fillRect(0, 27, BACK_W, 1, PAL.SILV2);
  c.fillRect(0, 32, BACK_W, 2, PAL.DARK2);
  for (let gx = 4; gx < BACK_W - 8; gx += 12) {
    c.line(gx, 28, gx + 10, 33, PAL.DARK1, 1);
    c.line(gx + 10, 28, gx, 33, PAL.MID1, 1);
  }

  // 3) 고가 철교 위에 정차한 옛 전동차 실루엣 (x=86..164, y=10..27) + 지붕 팬터그래프 + 객실 불빛!
  // 팬터그래프(전동차 위 집전기 — 외곽선 완결로 밝은 배경 대비 확보)
  c.line(106, 11, 111, 5, PAL.OUTLINE, 2);
  c.line(111, 5, 117, 11, PAL.OUTLINE, 2);
  c.line(106, 11, 111, 6, PAL.SILV1, 1);
  c.line(111, 6, 117, 11, PAL.SILV1, 1);
  c.fillRect(104, 3, 16, 4, PAL.OUTLINE);
  c.fillRect(105, 4, 14, 2, PAL.SILV2);
  // 전동차 차체 (약간 둥근 모서리)
  c.fillRect(87, 10, 76, 17, PAL.OUTLINE);
  c.fillRect(88, 11, 74, 15, PAL.DARK4);
  c.fillRect(88, 11, 74, 2, PAL.SILV2);
  // 전동차 측면 노선 핑크 띠
  c.fillRect(88, 22, 74, 2, PAL.PINK2);
  // 전동차 객실 창문 5칸 (일부 따뜻한 조명·일부 시안)
  const carWins = [92, 106, 120, 134, 148];
  for (let wi = 0; wi < carWins.length; wi++) {
    const wx = carWins[wi];
    const lit = (wi === 2) ? PAL.PINK3 : ((wi === 1 || wi === 3) ? PAL.GOLD2 : PAL.CYAN2);
    drawWin(c, wx, 14, 10, 6, lit, PAL.WHITE);
  }
  // 전두부 헤드라이트 (우측 x=162 외곽선 1px 보존)
  c.fillRect(160, 20, 2, 3, PAL.GOLD2);

  // 4) 고가 교량 아래 승강장 타일 벽 + 행선지 네온 안내판 + 역 시계 (x=88..158, y=35..75)
  drawBuilding(c, 88, 35, 70, BACK_H, PAL.DARK2, PAL.DARK1, PAL.MID1);
  for (let ty = 42; ty < BACK_H; ty += 6) c.fillRect(90, ty, 66, 1, PAL.DARK1);
  // 매달린 핑크/화이트 행선지 보드(x=104..136, y=42..52)
  c.fillRect(112, 35, 1, 7, PAL.SILV1);
  c.fillRect(128, 35, 1, 7, PAL.SILV1);
  c.fillRect(106, 42, 28, 10, PAL.OUTLINE);
  c.fillRect(107, 43, 26, 8, PAL.PINK0);
  c.fillRect(110, 46, 8, 2, PAL.WHITE);
  c.fillRect(121, 46, 9, 2, PAL.GOLD2);
  // 승강장 원형 역 시계(x=145, y=47)
  c.fillCircle(145, 47, 5, PAL.OUTLINE);
  c.fillCircle(145, 47, 4, PAL.SILV2);
  c.fillCircle(145, 47, 3, PAL.DARK1);
  c.line(145, 47, 145, 45, PAL.CYAN4, 1);
  c.line(145, 47, 147, 47, PAL.WHITE, 1);
  return c;
}

function buildSubwayFront() {
  const c = make(FRONT_W, FRONT_H);
  // 계단식 지하철 역사 출구 후드(좌) + 노란 점자 안전블록 난간 + 매표 키오스크(우)
  // 1) 좌측 지하철 출구 계단 캐노피(x=4..48, top=6)
  drawBuilding(c, 4, 9, 44, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.SILV1);
  c.fillRect(2, 5, 48, 5, PAL.OUTLINE);
  c.fillRect(3, 6, 46, 3, PAL.DARK4);
  c.fillRect(4, 6, 44, 1, PAL.CYAN3);
  c.fillRect(12, 13, 28, 15, PAL.DARK1);
  c.fillRect(16, 16, 20, 2, PAL.GOLD1);

  // 2) 중앙 승강장 철제 난간 + 노란 안전 점자 블록(x=48..132 · 기둥·상단바 외곽선 완결)
  drawBuilding(c, 48, 16, 84, FRONT_H, PAL.DARK2, PAL.DARK1, PAL.SILV1);
  for (let rx = 52; rx < 130; rx += 10) {
    c.fillRect(rx - 1, 11, 4, 6, PAL.OUTLINE);
    c.fillRect(rx, 12, 2, 5, PAL.SILV1);
  }
  c.fillRect(48, 10, 84, 3, PAL.OUTLINE);
  c.fillRect(49, 11, 82, 1, PAL.SILV2);
  for (let bx = 50; bx < 130; bx += 8) {
    c.fillRect(bx, 18, 5, 2, PAL.GOLD1);
  }

  // 3) 우측 폐역 매표소 키오스크(x=132..176, top=5)
  drawBuilding(c, 132, 6, 44, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.PINK2);
  drawWin(c, 139, 11, 18, 8, PAL.CYAN0, PAL.CYAN3);
  c.fillRect(142, 14, 12, 2, PAL.CYAN4);
  c.fillRect(162, 13, 8, 15, PAL.DARK1);
  return c;
}

// =========================================================================
// 8. GREENHOUSE (루프탑 온실) — 빅토리안 다중 반원 유리 돔 + 주철 멀리언 + 내부 양치/장미/생장등 (38색 100%!)
// =========================================================================
function drawGlassDome(c, cx, baseY, radius, glassDark, glassMid, ribCol, glowCol) {
  // 반원 유리 돔 채움 + 대각선 광택
  for (let y = baseY - radius; y <= baseY; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      const dx = x - cx;
      const dy = y - baseY;
      const d = Math.hypot(dx, dy);
      if (d <= radius + 0.5 && d >= radius - 1.4) {
        c.px(x, y, PAL.OUTLINE);
      } else if (d < radius - 1.4 && d >= radius - 2.6) {
        c.px(x, y, ribCol);
      } else if (d < radius - 2.6) {
        const shine = ((dx + dy) % 9 === 0 || (dx + dy) % 9 === 1) ? glassMid : glassDark;
        c.px(x, y, shine);
      }
    }
  }
  // 내부 주철 곡선 멀리언(세로 아치 리브 3개 + 수평 링)
  const midY = baseY - Math.round(radius * 0.48);
  const midHalf = Math.round(Math.sqrt(Math.max(0, (radius - 2) * (radius - 2) - (baseY - midY) * (baseY - midY))));
  c.fillRect(cx - midHalf, midY, midHalf * 2, 2, PAL.OUTLINE);
  c.fillRect(cx - midHalf, midY, midHalf * 2, 1, ribCol);
  for (let y = baseY - radius + 2; y <= baseY; y++) {
    c.px(cx, y, PAL.OUTLINE);
    const dy = (y - baseY) / radius;
    const ribX = Math.round(Math.sqrt(Math.max(0, 1 - dy * dy)) * radius * 0.48);
    c.px(cx - ribX, y, PAL.OUTLINE);
    c.px(cx + ribX, y, PAL.OUTLINE);
  }
  // 꼭대기 빅토리안 주철 피니얼
  c.fillRect(cx - 2, baseY - radius - 5, 5, 6, PAL.OUTLINE);
  c.fillRect(cx - 1, baseY - radius - 4, 3, 4, ribCol);
  c.px(cx, baseY - radius - 4, glowCol);
  // 내부 매달린 생장등 랜턴
  c.fillRect(cx, baseY - radius + 3, 1, 7, PAL.OUTLINE);
  c.fillRect(cx - 3, baseY - radius + 10, 7, 6, PAL.OUTLINE);
  c.fillRect(cx - 2, baseY - radius + 11, 5, 4, glowCol);
  c.fillRect(cx - 1, baseY - radius + 12, 3, 2, PAL.WHITE);
}

// 유기적 다층 픽셀 식물 덤불(겹친 둥근 잎 마운드 + 대각선 양치 잎끝 + 늘어지는 덩굴 + 분홍 장미 봉오리 · 막대그래프 완전 폐기!)
function drawBotanicalCluster(c, cx, baseY, spread, height, drape = false) {
  const mounds = [];
  const step = Math.max(5, Math.floor(spread / 2.2));
  for (let dx = -spread + 3; dx <= spread - 3; dx += step) {
    const edgeFactor = 1.0 - Math.min(0.65, Math.abs(dx) / Math.max(1, spread));
    const r = Math.max(3, Math.round(3 + edgeFactor * Math.min(6, height * 0.48)));
    const my = baseY - Math.max(2, Math.round(edgeFactor * Math.max(2, height - r)));
    mounds.push({ x: cx + dx, y: my, r });
  }
  // 1) 전체 덤불 외곽선 패스
  for (const m of mounds) {
    c.fillCircle(m.x, m.y, m.r + 1, PAL.OUTLINE);
    if (m.y + m.r < baseY) c.fillRect(m.x - m.r - 1, m.y, (m.r + 1) * 2 + 1, baseY - m.y, PAL.OUTLINE);
  }
  // 2) 짙은/중간/밝은 청록 잎층 + 대각선 양치 잎끝
  for (let idx = 0; idx < mounds.length; idx++) {
    const m = mounds[idx];
    c.fillCircle(m.x, m.y, m.r, PAL.CYAN0);
    if (m.y + m.r < baseY) c.fillRect(m.x - m.r, m.y, m.r * 2 + 1, baseY - m.y, PAL.CYAN0);
    c.fillCircle(m.x - (idx % 2 === 0 ? 1 : 0), m.y - 1, Math.max(2, m.r - 1), PAL.CYAN1);
    c.fillCircle(m.x - 1, m.y - Math.max(1, Math.floor(m.r * 0.45)), Math.max(1, m.r - 2), PAL.CYAN2);
    // 햇빛 받는 잎끝 하이라이트 점
    c.px(m.x - 1, m.y - m.r + 1, PAL.CYAN3);
    c.px(m.x + 1, m.y - m.r + 2, PAL.CYAN3);
    // 좌우로 뻗는 미세 양치 잎끝(외곽선 포함)
    if (m.r >= 4) {
      const dir = (idx % 2 === 0) ? -1 : 1;
      const fx = m.x + dir * (m.r + 1);
      const fy = m.y - 2;
      c.fillRect(fx - 1, fy - 1, 3, 3, PAL.OUTLINE);
      c.px(fx, fy, PAL.CYAN2);
    }
  }
  // 3) 2x2~3x3 분홍 장미 봉오리 포인트
  for (let idx = 0; idx < mounds.length; idx++) {
    if (idx % 2 !== 0 && mounds.length > 2) continue;
    const m = mounds[idx];
    const bx = m.x + ((idx % 2 === 0) ? 1 : -1);
    const by = m.y - 1;
    c.fillRect(bx - 1, by - 1, 4, 4, PAL.OUTLINE);
    c.fillRect(bx, by, 2, 2, PAL.PINK2);
    c.px(bx, by, PAL.ROSE);
  }
  // 4) 앞겹 화단 턱 아래로 2~4px 자연스레 늘어지는 덩굴
  if (drape) {
    for (let dx = -spread + 4; dx <= spread - 4; dx += 9) {
      const len = 3 + (Math.abs(dx) % 3);
      c.fillRect(cx + dx - 1, baseY, 3, len + 1, PAL.OUTLINE);
      c.fillRect(cx + dx, baseY, 1, len, PAL.CYAN2);
      c.px(cx + dx, baseY + len - 1, PAL.CYAN3);
    }
  }
}

function buildGreenhouseBack() {
  const c = make(BACK_W, BACK_H);
  // 1) 좌측 소형 빅토리안 유리 돔(중심 x=30, baseY=48, r=21)
  drawGlassDome(c, 30, 48, 21, PAL.CYAN0, PAL.CYAN1, PAL.CYAN2, PAL.CYAN4);
  drawBuilding(c, 8, 48, 44, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN2);
  // 좌측 유리벽 멀리언을 먼저 깔고 내부 식물을 앞겹에 배치해 장미 봉오리 절단 ZERO
  c.fillRect(11, 50, 38, 16, PAL.CYAN0);
  for (let vx = 19; vx <= 41; vx += 11) {
    c.fillRect(vx, 49, 2, 18, PAL.OUTLINE);
    c.fillRect(vx, 50, 1, 16, PAL.DARK2);
  }
  drawBotanicalCluster(c, 30, 66, 14, 11);

  // 1.5) 좌측 돔~중앙 돔을 잇는 낮은 유리 온실 연결 회랑(x=50..72, y=54..75 — 바닥 빈틈 0px + 온실 타워 자리 확보)
  drawBuilding(c, 50, 54, 22, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN2);
  c.fillRect(52, 56, 18, 12, PAL.CYAN0);
  c.fillRect(60, 56, 2, 12, PAL.OUTLINE);
  c.fillRect(53, 62, 16, 4, PAL.EMER1);

  // 2) 중앙 대형 볼트형 유리 온실 돔(중심 x=102, baseY=46, r=32) — 온실 타워(offset_x=62)와 완벽 비겹침!
  drawGlassDome(c, 102, 46, 32, PAL.CYAN0, PAL.CYAN1, PAL.CYAN3, PAL.GOLD2);
  drawBuilding(c, 70, 46, 64, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  c.fillRect(73, 48, 58, 18, PAL.CYAN0);
  for (let vx = 81; vx <= 123; vx += 14) {
    c.fillRect(vx, 47, 2, 20, PAL.OUTLINE);
    c.fillRect(vx, 48, 1, 18, PAL.DARK2);
  }
  // 중앙 황금 문(x=96..108) 양옆을 비우고 좌/우 화단으로 나누어 문·장미 실루엣 깔끔 보존
  drawBotanicalCluster(c, 84, 66, 9, 12);
  drawBotanicalCluster(c, 120, 66, 9, 12);
  // 내부 중앙 아치 유리문 + 황금빛 온기
  c.fillRect(96, 51, 12, 16, PAL.OUTLINE);
  c.fillRect(97, 52, 10, 14, PAL.GOLD1);
  c.fillRect(99, 54, 6, 10, PAL.GOLD2);

  // 3) 우측 경사 유리 재배실(x=134..178, 경사 유리 지붕 y=34..46)
  for (let x = 134; x <= 178; x++) {
    const t = (x - 134) / 44;
    const ty = Math.round(35 + t * 12);
    c.fillRect(x, ty, 1, 48 - ty, (x === 134 || x === 178) ? PAL.OUTLINE : PAL.CYAN0);
    c.px(x, ty, PAL.OUTLINE);
    c.px(x, ty + 1, PAL.CYAN3);
    if ((x - 134) % 9 === 0) c.fillRect(x, ty + 1, 1, 47 - ty, PAL.OUTLINE);
  }
  drawBuilding(c, 134, 48, 45, BACK_H, PAL.DARK3, PAL.DARK2, PAL.CYAN2);
  c.fillRect(137, 50, 39, 16, PAL.CYAN0);
  drawBotanicalCluster(c, 156, 66, 15, 11);
  return c;
}

function buildGreenhouseFront() {
  const c = make(FRONT_W, FRONT_H);
  // 빅토리안 주철 화단 난간 + 석재 플랜터 + 경사 유리 온상(Cold-frame) + 유기적 잎/덩굴/장미 (38색 100%!)
  drawBuilding(c, 0, 19, FRONT_W, FRONT_H, PAL.DARK2, PAL.DARK1, PAL.CYAN1);
  // 좌측 석재 화단 + 풍성한 잎사귀 & 늘어지는 덩굴 & 장미
  drawBuilding(c, 2, 12, 54, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.SILV1);
  drawBotanicalCluster(c, 29, 13, 21, 9, true);
  // 중앙 경사 유리 온상 박스 + 따뜻한 생장등
  drawBuilding(c, 60, 10, 58, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.CYAN3);
  c.fillRect(64, 5, 50, 6, PAL.OUTLINE);
  c.fillRect(65, 6, 48, 4, PAL.CYAN1);
  for (let sx = 74; sx < 110; sx += 10) c.fillRect(sx, 6, 1, 4, PAL.OUTLINE);
  c.fillRect(66, 7, 46, 1, PAL.CYAN4);
  drawWin(c, 74, 15, 10, 6, PAL.GOLD1, PAL.WHITE);
  drawWin(c, 94, 15, 10, 6, PAL.CYAN3, PAL.CYAN4);
  // 우측 주철 아치 화단 + 덩굴
  drawBuilding(c, 122, 12, 56, FRONT_H, PAL.DARK3, PAL.DARK2, PAL.SILV1);
  drawBotanicalCluster(c, 150, 13, 22, 9, true);
  return c;
}

function validatePaletteAndAlpha(name, canvas) {
  let opaqueCount = 0;
  for (let i = 0; i < canvas.data.length; i += 4) {
    const a = canvas.data[i + 3];
    if (a !== 0 && a !== 255) throw new Error(`${name}: non-binary alpha ${a}`);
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
  fs.writeFileSync(filePath, encodePng({ width: canvas.w, height: canvas.h, data: canvas.data }));
}

// 실측 픽셀에서 12-샘플 roof_profile (0.00..1.00)을 자동 계산해 zones.csv 와 1:1 정합시킨다
function measureProfile(backCanvas, samples = 12) {
  const out = [];
  const step = backCanvas.w / samples;
  for (let i = 0; i < samples; i++) {
    const x0 = Math.floor(i * step);
    const x1 = Math.min(backCanvas.w, Math.floor((i + 1) * step));
    let sumRise = 0;
    let cnt = 0;
    for (let x = x0; x < x1; x++) {
      let topY = backCanvas.h;
      for (let y = 0; y < backCanvas.h; y++) {
        if (backCanvas.data[(y * backCanvas.w + x) * 4 + 3] >= 128) {
          topY = y;
          break;
        }
      }
      sumRise += (backCanvas.h - topY) / backCanvas.h;
      cnt++;
    }
    const avg = cnt > 0 ? sumRise / cnt : 0.3;
    out.push(Number(Math.max(0.22, Math.min(0.98, avg)).toFixed(3)));
  }
  return out.join('|');
}

// 8개 구역 지붕(뒷겹 + 앞겹 합성 & 분리) 명암 듀얼 배경 컨택트 시트 생성
function buildRoofsContactSheet(zones) {
  const pad = 8;
  const cols = 4;
  const cellW = BACK_W + pad;
  const cellH = BACK_H + pad;
  const halfH = cellH * 2 + pad;
  const sheetW = cellW * cols + pad;
  const sheetH = halfH * 2;
  const out = new Uint8Array(sheetW * sheetH * 4);
  const darkBg = [0x12, 0x11, 0x2b];
  const lightBg = [0xd8, 0xdc, 0xe8];

  for (let y = 0; y < sheetH; y++) {
    const bg = y < halfH ? darkBg : lightBg;
    for (let x = 0; x < sheetW; x++) {
      const i = (y * sheetW + x) * 4;
      out[i] = bg[0]; out[i + 1] = bg[1]; out[i + 2] = bg[2]; out[i + 3] = 255;
    }
  }

  function blit(src, ox, oy) {
    for (let sy = 0; sy < src.h; sy++) {
      for (let sx = 0; sx < src.w; sx++) {
        const si = (sy * src.w + sx) * 4;
        if (src.data[si + 3] < 128) continue;
        const di = ((oy + sy) * sheetW + (ox + sx)) * 4;
        out[di] = src.data[si];
        out[di + 1] = src.data[si + 1];
        out[di + 2] = src.data[si + 2];
        out[di + 3] = 255;
      }
    }
  }

  for (let bgMode = 0; bgMode < 2; bgMode++) {
    const yBase = bgMode * halfH + pad;
    for (let i = 0; i < zones.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = pad + col * cellW;
      const oy = yBase + row * cellH;
      blit(zones[i].back, ox, oy);
      blit(zones[i].front, ox, oy + (BACK_H - zones[i].front.h));
    }
  }

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const sheetPath = path.join(EVIDENCE_DIR, 'world_roofs_contact.png');
  fs.writeFileSync(sheetPath, encodePng({ width: sheetW, height: sheetH, data: out }));
  return { sheetPath, sheetW, sheetH };
}

function main() {
  const defs = [
    { id: 'alley', back: buildAlleyBack, front: buildAlleyFront },
    { id: 'bazaar', back: buildBazaarBack, front: buildBazaarFront },
    { id: 'harbor', back: buildHarborBack, front: buildHarborFront },
    { id: 'neon_row', back: buildNeonRowBack, front: buildNeonRowFront },
    { id: 'clocktower', back: buildClocktowerBack, front: buildClocktowerFront },
    { id: 'skyline', back: buildSkylineBack, front: buildSkylineFront },
    { id: 'subway', back: buildSubwayBack, front: buildSubwayFront },
    { id: 'greenhouse', back: buildGreenhouseBack, front: buildGreenhouseFront },
  ];

  const built = [];
  for (const d of defs) {
    const back = d.back();
    const front = d.front();
    validatePaletteAndAlpha(`roof_${d.id}_back`, back);
    validatePaletteAndAlpha(`roof_${d.id}_front`, front);
    saveCanvas(path.join(IMG_DIR, `roof_${d.id}_back.png`), back);
    saveCanvas(path.join(IMG_DIR, `roof_${d.id}_front.png`), front);
    const prof = measureProfile(back);
    built.push({ id: d.id, back, front, prof });
    console.log(`OK ${d.id}: back=${back.w}x${back.h}, front=${front.w}x${front.h} | profile=${prof}`);
  }
  const sheet = buildRoofsContactSheet(built);
  console.log(`CONTACT ${sheet.sheetPath} (${sheet.sheetW}x${sheet.sheetH})`);
}

main();
