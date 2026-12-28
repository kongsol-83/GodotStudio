// 사용법: node tools/dev/tray-scenes-nt-nf.mjs (gen-tray-mbti-sprites.mjs NT/NF 씬 정의 모듈)
import {
  PAL, PROPS, PixelCanvas, FRAMES, FRAME_W, FRAME_H,
  drawSparkle, drawHeart, drawRibbonArc, drawBeamCone,
} from './tray-sprites-lib.mjs';

function stampGlyph(cv, rows, x, y, c1, c2 = PAL.WHITE) {
  cv.stamp(rows, x, y, { '1': c1, '2': c2 }, true);
}

const Q_BIG = [
  '.11111.',
  '12...11',
  '....11.',
  '...11..',
  '...11..',
  '.......',
  '..121..',
];
const EXCL_BIG = [
  '.121.',
  '.121.',
  '.111.',
  '.111.',
  '..1..',
  '.....',
  '.121.',
  '.111.',
];
const CHECK_BIG = [
  '......12',
  '.....121',
  '....121.',
  '11.121..',
  '12121...',
  '.121....',
  '..11....',
];
const EXCL_Q = [
  '11..111.',
  '12.12.11',
  '11...11.',
  '11..11..',
  '....11..',
  '........',
  '12..12..',
];

function drawTesseract(cv, cx, cy, rOuter, angle, colOuter, colInner) {
  const proj = (r, a) => {
    const pts = [];
    const ca = Math.cos(a), sa = Math.sin(a);
    const ct = Math.cos(0.45), st = Math.sin(0.45);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const x1 = sx * ca - sz * sa;
          const z1 = sx * sa + sz * ca;
          const y2 = sy * ct - z1 * st;
          pts.push([Math.round(cx + x1 * r), Math.round(cy + y2 * r)]);
        }
      }
    }
    return pts;
  };
  const outer = proj(rOuter, angle);
  const inner = proj(Math.round(rOuter * 0.52), -angle * 0.5);
  const edges = [
    [0,1],[2,3],[4,5],[6,7],
    [0,2],[1,3],[4,6],[5,7],
    [0,4],[1,5],[2,6],[3,7],
  ];
  const tmp = new PixelCanvas();
  // Connect 4D struts between inner and outer vertices
  for (let i = 0; i < 8; i += 2) {
    tmp.line(outer[i][0], outer[i][1], inner[i][0], inner[i][1], PAL.PURP1, 1);
  }
  for (const [a, b] of edges) {
    tmp.line(outer[a][0], outer[a][1], outer[b][0], outer[b][1], colOuter, 2);
  }
  for (const [a, b] of edges) {
    tmp.line(inner[a][0], inner[a][1], inner[b][0], inner[b][1], colInner, 1);
  }
  tmp.outlineAll();
  cv.blit(tmp);
}

function drawSpeechBubble(cv, x, y, w, h, tailX, tailY, fillCol, rimCol) {
  const tmp = new PixelCanvas();
  tmp.fillRect(x + 2, y, w - 4, h, fillCol);
  tmp.fillRect(x, y + 2, w, h - 4, fillCol);
  tmp.strokeRect(x + 1, y + 1, w - 2, h - 2, rimCol, 1);
  tmp.fillTri(x + 4, y + h - 2, x + 10, y + h - 2, tailX, tailY, fillCol);
  tmp.line(x + 4, y + h - 1, tailX, tailY, rimCol, 1);
  tmp.line(x + 10, y + h - 1, tailX, tailY, rimCol, 1);
  tmp.outlineAll();
  cv.blit(tmp);
}

// =========================================================================
// ANALYSTS (NT): INTJ · INTP · ENTJ · ENTP  (12 bespoke 6-frame acts)
// =========================================================================
export const ANALYST_SCENES = {
  // --- INTJ: 법의학 포렌식 스캔 ---
  intj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Anticipation (f0-1 sweep) -> Lock-On (f2-3 snap onto target) -> Confirmation (f4-5 verified pulse)
    // Lighter concentric slate-teal radar interior (DARK2/MID1) so dark evo_01_crow pops with crisp figure-ground contrast!
    const radar = new PixelCanvas();
    const cx = 56, cy = 37, r = 22;
    radar.fillCircle(cx, cy, r, PAL.DARK2);
    radar.fillCircle(cx, cy, 16, PAL.MID1);
    radar.fillColorDitherEllipse(cx, cy, 10, 10, PAL.DARK4, PAL.MID1, f);
    radar.strokeCircle(cx, cy, r, f >= 3 ? PAL.CYAN4 : PAL.CYAN3, 1.4);
    radar.strokeCircle(cx, cy, 14, f === 2 || f === 3 ? PAL.GOLD2 : PAL.CYAN2, 1.1);
    radar.line(cx - r + 2, cy, cx + r - 2, cy, PAL.CYAN1, 1);
    radar.line(cx, cy - r + 2, cx, cy + r - 2, PAL.CYAN1, 1);
    // Sweep converges onto upper-right target (-0.65 rad), locks on f2-3, then confirms f4-5
    const sweepAngs = [-2.4, -1.5, -0.72, -0.64, -0.68, -1.85];
    const sweepAng = sweepAngs[f];
    const sx = cx + Math.round(Math.cos(sweepAng) * (r - 2));
    const sy = cy + Math.round(Math.sin(sweepAng) * (r - 2));
    const trailW = f >= 2 && f <= 4 ? 0.34 : 0.62;
    const sx2 = cx + Math.round(Math.cos(sweepAng - trailW) * (r - 2));
    const sy2 = cy + Math.round(Math.sin(sweepAng - trailW) * (r - 2));
    radar.fillColorDitherTri(cx, cy, sx, sy, sx2, sy2, f >= 2 && f <= 4 ? PAL.CYAN2 : PAL.CYAN1, f === 3 ? PAL.WHITE : PAL.CYAN3, f);
    radar.line(cx, cy, sx, sy, f >= 3 ? PAL.GOLD2 : PAL.CYAN4, 2);
    // Floor holographic scan ring breathes with lock-on
    const floorR = [34, 36, 39, 41, 38, 35][f];
    radar.strokeEllipse(56, 60, floorR, 3, f >= 3 ? PAL.CYAN3 : PAL.CYAN2, 0.5);
    radar.outlineAll();
    bg.blit(radar);

    // Upper-right tactical HUD readout with real sweep -> lock-on box -> confirmed target!
    const hud = new PixelCanvas();
    const rx = 91, ry = 18;
    hud.fillCircle(rx, ry, 10, PAL.DARK1);
    hud.strokeCircle(rx, ry, 10, f >= 3 ? PAL.GOLD2 : PAL.CYAN3, 1.3);
    hud.strokeCircle(rx, ry, 6, PAL.CYAN1, 1.0);
    const rAng = sweepAngs[f];
    hud.line(rx, ry, rx + Math.round(Math.cos(rAng) * 8), ry + Math.round(Math.sin(rAng) * 8), PAL.CYAN4, 2);
    const bx = rx + 4, by = ry - 3;
    hud.fillRect(bx - 1, by - 1, 3, 3, f >= 2 ? PAL.GOLD2 : PAL.CYAN3);
    if (f >= 2 && f <= 4) {
      const boxR = f === 2 ? 5 : (f === 3 ? 3 : 4);
      hud.strokeRect(bx - boxR, by - boxR, boxR * 2 + 1, boxR * 2 + 1, f === 3 ? PAL.WHITE : PAL.GOLD2, 1);
    }
    hud.px(bx, by, PAL.WHITE);
    // Overhead tactical targeting brackets snapping inward on lock-on (y >= 5 safe!)
    const pShift = [4, 2, 0, 0, 1, 3][f];
    const brCol = f === 3 ? PAL.GOLD2 : PAL.CYAN3;
    hud.line(25 - pShift, 6, 33 - pShift, 6, brCol, 2);
    hud.line(25 - pShift, 6, 25 - pShift, 13, brCol, 2);
    hud.line(77 + pShift, 6, 69 + pShift, 6, brCol, 2);
    hud.line(77 + pShift, 6, 77 + pShift, 13, brCol, 2);
    // Left telemetry bar strip filling up to lock confirmation
    hud.fillRect(10, 26, 12, 18, PAL.DARK1);
    hud.strokeRect(10, 26, 12, 18, f >= 3 ? PAL.GOLD2 : PAL.CYAN2, 1);
    const fillLevels = [[3, 2, 4], [5, 4, 3], [7, 6, 5], [8, 8, 8], [8, 7, 8], [5, 4, 5]][f];
    for (let bi = 0; bi < 3; bi++) {
      hud.fillRect(12, 29 + bi * 5, fillLevels[bi], 2, f >= 3 ? PAL.GOLD2 : PAL.CYAN3);
    }
    hud.outlineAll();
    fg.blit(hud);
    if (f === 3 || f === 4) {
      drawSparkle(fg, bx, by - 6, PAL.GOLD2, PAL.WHITE, f === 3);
    }
    return { bg, fg };
  },

  intj_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Sweep (f0-1) -> Target Lock (f2-3) -> Zoom Confirmation (f4-5)
    const board = new PixelCanvas();
    board.fillRect(13, 9, 86, 45, PAL.DARK1);
    board.strokeRect(13, 9, 86, 45, f >= 4 ? PAL.GOLD2 : PAL.CYAN3, 2);
    for (let gx = 25; gx < 95; gx += 14) board.line(gx, 11, gx, 52, PAL.DARK2, 1);
    for (let gy = 19; gy < 52; gy += 11) board.line(15, gy, 97, gy, PAL.DARK2, 1);
    // Scan bar sweeps left->right f0..f2, then holds over target sector & pulses confirm f3..f5
    const scanXs = [20, 44, 68, 82, 84, 78];
    const scanX = scanXs[f];
    board.fillRect(scanX, 11, f >= 3 ? 3 : 2, 41, f >= 4 ? PAL.GOLD1 : PAL.CYAN1);
    board.line(scanX + 1, 11, scanX + 1, 52, f >= 4 ? PAL.WHITE : PAL.CYAN4, 1);
    const n1 = [23, 19], n2 = [86, 18], n3 = [83, 45];
    board.line(n1[0], n1[1], n2[0], n2[1], f >= 2 ? PAL.GOLD2 : PAL.CYAN3, 2);
    board.line(n2[0], n2[1], n3[0], n3[1], f >= 3 ? PAL.WHITE : PAL.GOLD2, 2);
    board.line(n3[0], n3[1], n1[0], n1[1], PAL.CYAN3, 2);
    const activeNode = f < 2 ? n1 : (f < 4 ? n2 : n3);
    for (const [nx, ny] of [n1, n2, n3]) board.fillCircle(nx, ny, 3, PAL.CYAN4);
    const lockRad = [7, 5, 7, 4, 6, 4][f];
    board.strokeCircle(activeNode[0], activeNode[1], lockRad, f >= 3 ? PAL.WHITE : PAL.GOLD2, 1.4);
    board.fillRect(12, 8, 6, 2, PAL.CYAN4); board.fillRect(12, 8, 2, 6, PAL.CYAN4);
    board.fillRect(94, 8, 6, 2, PAL.CYAN4); board.fillRect(98, 8, 2, 6, PAL.CYAN4);
    board.outlineAll();
    bg.blit(board);

    // Magnifying lens sweeps -> locks onto target -> holds zoom confirmation! (strictly x >= 76 outside center safe zone)
    const sweepPts = [[76, 30], [78, 22], [81, 15], [82, 16], [79, 33], [78, 36]];
    const [mx, my] = sweepPts[f];
    fg.stamp(PROPS.MAGNIFIER, mx, my, {
      '1': f >= 3 ? PAL.CYAN2 : PAL.CYAN1, '2': f >= 4 ? PAL.GOLD2 : PAL.GOLD1,
      '3': PAL.CYAN3, '4': PAL.WHITE, '5': PAL.WOOD2, '6': PAL.WOOD3,
    }, true);
    drawSparkle(fg, activeNode[0], activeNode[1], PAL.GOLD2, PAL.WHITE, f >= 3);
    if (f >= 4) {
      fg.stamp(CHECK_BIG, 18, 37 - (f - 4), { '1': PAL.CYAN2, '2': PAL.CYAN4 }, true);
    }
    return { bg, fg };
  },

  intj_s3(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Left telemetry monitor tethered via 2px outlined holographic link to crow!
    const panel = new PixelCanvas();
    panel.fillRect(8, 20, 22, 28, PAL.DARK1);
    panel.strokeRect(8, 20, 22, 28, PAL.CYAN3, 2);
    const barLens = [14, 10, 16, 12];
    for (let bi = 0; bi < 4; bi++) {
      const len = Math.min(16, barLens[bi] + ((f + bi) % 3) * 2 - 2);
      panel.fillRect(11, 24 + bi * 5, len, 3, bi === (f % 4) ? PAL.GOLD2 : PAL.CYAN3);
    }
    // Tether link connecting telemetry screen to crow
    panel.line(30, 36, 42, 38, PAL.CYAN3, 2);
    panel.line(30, 36, 42, 38, PAL.CYAN4, 1);
    panel.outlineAll();
    bg.blit(panel);

    // Right tray target block
    const tx = 93, ty = 50;
    const trayBox = new PixelCanvas();
    trayBox.fillRect(tx - 7, ty - 6, 14, 12, PAL.DARK2);
    trayBox.strokeRect(tx - 7, ty - 6, 14, 12, f >= 2 ? PAL.CYAN4 : PAL.CYAN3, 2);
    trayBox.fillRect(tx - 4, ty - 3, 8, 6, f >= 3 ? PAL.CYAN2 : PAL.GOLD2);
    trayBox.outlineAll();
    bg.blit(trayBox);

    // Continuous 6-frame narrative: f0-1 aiming laser -> f2 IMPACT BURST -> f3-5 locked beam + smooth check stamp!
    const beam = new PixelCanvas();
    beam.line(78, 38, tx, ty, f === 2 ? PAL.GOLD2 : (f % 2 === 0 ? PAL.CYAN4 : PAL.CYAN3), f === 2 ? 3 : 2);
    beam.line(78, 38, tx, ty, PAL.WHITE, 1);
    const lockR = Math.max(5, 9 - f);
    beam.strokeCircle(tx, ty, lockR, f >= 3 ? PAL.CYAN3 : PAL.GOLD2, 1.3);
    beam.line(tx - 11, ty, tx - 6, ty, PAL.RED, 2);
    beam.line(tx + 6, ty, tx + 11, ty, PAL.RED, 2);
    beam.line(tx, ty - 11, tx, ty - 6, PAL.RED, 2);
    beam.line(tx, ty + 6, tx, ty + 10, PAL.RED, 2);
    beam.outlineAll();
    fg.blit(beam);

    if (f === 2) {
      drawSparkle(fg, tx, ty, PAL.WHITE, PAL.GOLD2, true);
      drawSparkle(fg, tx - 8, ty - 8, PAL.CYAN4, PAL.GOLD2, false);
      drawSparkle(fg, 56, 8, PAL.WHITE, PAL.CYAN4, true);
    } else if (f >= 3) {
      const cy = 6 - (f - 3);
      fg.stamp(CHECK_BIG, 52, Math.max(3, cy), { '1': PAL.CYAN2, '2': PAL.CYAN4 }, true);
      drawSparkle(fg, 44, Math.max(5, cy + 4), PAL.GOLD2, PAL.CYAN4, f === 3);
    } else {
      drawSparkle(fg, 56, 8, PAL.CYAN3, PAL.GOLD2, f === 1);
    }
    return { bg, fg };
  },

  // --- INTP: 4차원 포털 가설 ---
  intp_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Unified composition: One hero 4D Tesseract twisted +20 deg cleanly in right flank (x >= 77)
    const ang = 0.34 + (f / FRAMES) * Math.PI * 2;
    const cx = 92, cy = 28 + Math.round(Math.sin(ang) * 2);
    drawRibbonArc(bg, [[64, 34], [74, 30 + (f % 2)], [82, cy]], PAL.PURP1, PAL.PURP2, 2);
    drawTesseract(fg, cx, cy, 9, ang, PAL.PURP2, PAL.CYAN3);

    const rise = (f % 3) * 2;
    stampGlyph(fg, Q_BIG, 16, 22 - rise, PAL.CYAN3, PAL.GOLD2);
    drawRibbonArc(bg, [[24, 28 - rise], [34, 33], [44, 36]], PAL.PURP1, PAL.CYAN3, 2);
    const rune = new PixelCanvas();
    const ry = 46 - (f % 3);
    rune.line(84, ry, 96, ry, PAL.PURP2, 2);
    rune.line(84, ry, 90, ry + 5, PAL.CYAN3, 2);
    rune.line(90, ry + 5, 84, ry + 10, PAL.CYAN3, 2);
    rune.line(84, ry + 10, 96, ry + 10, PAL.PURP2, 2);
    rune.outlineAll();
    fg.blit(rune);
    return { bg, fg };
  },

  intp_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Row 0 back_stage active across ALL 6 frames: f0-1 swirling purple hypothesis field -> f2 compressed flash -> f3-5 radiant Eureka rays!
    if (f < 2) {
      const aura = new PixelCanvas();
      const rad = 18 + f * 3;
      aura.fillColorDitherEllipse(56, 36, rad, rad - 3, PAL.DARK1, PAL.DARK2, f);
      aura.strokeCircle(56, 36, rad, f === 0 ? PAL.PURP1 : PAL.PURP2, 1.4);
      const a0 = f * 0.9;
      for (let k = 0; k < 4; k++) {
        const a = a0 + (k / 4) * Math.PI * 2;
        const ox = 56 + Math.round(Math.cos(a) * (rad + 4));
        const oy = Math.max(8, Math.min(54, 36 + Math.round(Math.sin(a) * (rad - 2))));
        aura.fillCircle(ox, oy, 2, k % 2 === 0 ? PAL.PURP2 : PAL.CYAN3);
      }
      aura.outlineAll();
      bg.blit(aura);

      const tb = new PixelCanvas();
      tb.fillCircle(85, 22, 7, PAL.WHITE);
      tb.fillCircle(93, 19, 8, PAL.WHITE);
      tb.fillCircle(100, 22, 7, PAL.WHITE);
      tb.fillRect(85, 21, 15, 7, PAL.WHITE);
      tb.fillCircle(81, 33, 3, PAL.PURP2);
      tb.fillCircle(78, 38, 2, PAL.PURP1);
      tb.outlineAll();
      fg.blit(tb);
      stampGlyph(fg, Q_BIG, 84, 16 + f, PAL.PURP1, PAL.CYAN3);
      const mini = new PixelCanvas();
      mini.fillCircle(99, 22, 4, PAL.GOLD1);
      mini.fillCircle(99, 22, 2, f === 0 ? PAL.WHITE : PAL.GOLD2);
      mini.outlineAll();
      fg.blit(mini);
    } else if (f === 2) {
      // f2: TRANSITION POP FRAME! Compressed golden-violet resonance ring behind crow!
      const core = new PixelCanvas();
      core.fillColorDitherEllipse(56, 32, 22, 18, PAL.DARK2, PAL.GOLD1, f);
      core.strokeCircle(56, 32, 22, PAL.GOLD2, 1.8);
      core.outlineAll();
      bg.blit(core);

      const pop = new PixelCanvas();
      pop.fillCircle(83, 15, 4, PAL.PURP2);
      pop.fillCircle(99, 15, 4, PAL.PURP2);
      pop.fillCircle(86, 29, 4, PAL.WHITE);
      pop.fillCircle(98, 29, 4, PAL.WHITE);
      pop.fillCircle(56, 9, 5, PAL.GOLD2);
      pop.fillCircle(56, 9, 2, PAL.WHITE);
      pop.outlineAll();
      fg.blit(pop);
      drawSparkle(fg, 91, 21, PAL.GOLD2, PAL.WHITE, true);
    } else {
      const bx = 56, by = 11;
      const rayLen = 11 + (f - 3) * 2;
      const rays = new PixelCanvas();
      rays.fillColorDitherEllipse(56, 36, 20 + (f - 3) * 2, 14, PAL.DARK2, PAL.GOLD1, f);
      for (let ri = 0; ri < 8; ri++) {
        const a = (ri / 8) * Math.PI * 2 + (f * 0.25);
        const ex = bx + Math.round(Math.cos(a) * rayLen);
        const ey = Math.max(5, by + Math.round(Math.sin(a) * (rayLen * 0.55)));
        rays.line(bx + Math.round(Math.cos(a) * 7), Math.max(5, by + Math.round(Math.sin(a) * 5)), ex, ey, ri % 2 === 0 ? PAL.GOLD2 : PAL.WHITE, 2);
      }
      rays.outlineAll();
      bg.blit(rays);
      fg.stamp(PROPS.LIGHTBULB, 50, 4 + (f % 2), {
        '1': PAL.GOLD1, '2': PAL.GOLD1, '3': PAL.GOLD2, '4': PAL.WHITE, '5': PAL.SILV1, '6': PAL.SILV2,
      }, true);
      drawSparkle(fg, 22, 24 - (f - 3) * 2, PAL.GOLD2, PAL.CYAN3, true);
      drawSparkle(fg, 88, 22 - (f - 3) * 2, PAL.GOLD2, PAL.WHITE, true);
    }
    return { bg, fg };
  },

  intp_s3(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Grand 4D Dimensional Wormhole Vortex expanded diagonally behind/right of crow (zero Act 1 cube reuse!)
    const px = 80, py = 34;
    const portal = new PixelCanvas();
    portal.fillEllipse(px, py, 21, 24, PAL.DARK1);
    portal.fillEllipse(px, py, 17, 20, PAL.DARK2);
    portal.strokeEllipse(px, py, 21, 24, PAL.PURP1, 0.22);
    portal.strokeEllipse(px, py, 17, 20, PAL.PURP2, 0.22);
    // 3 twisting galaxy spiral arms rotating smoothly across all 6 frames
    for (let arm = 0; arm < 3; arm++) {
      const baseA = (arm / 3) * Math.PI * 2 + (f / FRAMES) * Math.PI * 2;
      for (let step = 1; step <= 8; step++) {
        const a = baseA + step * 0.38;
        const ax = px + Math.round(Math.cos(a) * step * 2.0);
        const ay = py + Math.round(Math.sin(a) * step * 2.3);
        portal.fillRect(ax - 1, ay - 1, 3, 2, step < 3 ? PAL.WHITE : (step < 6 ? PAL.CYAN4 : PAL.CYAN3));
      }
    }
    portal.fillCircle(px, py, 4, f % 2 === 0 ? PAL.WHITE : PAL.CYAN4);
    portal.outlineAll();
    bg.blit(portal);

    // Sweeping energy/math streams pulled from left INTO the dimensional portal behind crow!
    const phase = (f / FRAMES) * Math.PI * 2;
    const stream1 = [];
    const stream2 = [];
    for (let s = 0; s <= 5; s++) {
      const t = s / 5;
      const sx = Math.round(10 + t * 54);
      stream1.push([sx, Math.round(20 + t * 12 + Math.sin(t * 4 + phase) * 4)]);
      stream2.push([sx, Math.round(48 - t * 12 + Math.cos(t * 4 + phase) * 4)]);
    }
    drawRibbonArc(bg, stream1, PAL.PURP2, PAL.CYAN4, 2);
    drawRibbonArc(bg, stream2, PAL.CYAN3, PAL.WHITE, 2);
    drawSparkle(fg, 16 + (f % 3) * 4, 20 + (f % 2) * 3, PAL.CYAN4, PAL.PURP2, true);
    drawSparkle(fg, 22 + (f % 3) * 4, 46 - (f % 2) * 3, PAL.PURP2, PAL.WHITE, false);
    return { bg, fg };
  },

  // --- ENTJ: 이사회 긴급 소집 ---
  entj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Row 0 back_stage across ALL 6 frames: f0-1 anticipation tension ring -> f2-4 stomp dust + shockwave -> f5 settle aura!
    const stageBg = new PixelCanvas();
    const ringR = [22, 18, 32, 38, 43, 30][f];
    stageBg.strokeEllipse(56, 60, ringR, 3, f >= 2 && f <= 4 ? PAL.GOLD2 : PAL.RED, 0.5);
    if (f < 2) {
      // Anticipation crimson-gold command banner rising behind crow
      const hB = 14 + f * 4;
      stageBg.fillRect(36, 48 - hB, 40, hB, PAL.BURG0);
      stageBg.strokeRect(36, 48 - hB, 40, hB, PAL.GOLD1, 1);
    } else if (f <= 4) {
      const spread = (f - 2) * 3;
      stageBg.fillCircle(28 - spread, 58, 4, PAL.CREAM);
      stageBg.fillCircle(21 - spread, 60, 3, PAL.GOLD2);
      stageBg.fillCircle(84 + spread, 58, 4, PAL.CREAM);
      stageBg.fillCircle(91 + spread, 60, 3, PAL.GOLD2);
      stageBg.strokeEllipse(56, 60, Math.max(16, ringR - 10), 2, PAL.RED, 0.5);
    } else {
      // f5 settle: dissipating dust puffs + warm podium glow
      stageBg.fillCircle(18, 59, 3, PAL.GOLD1);
      stageBg.fillCircle(94, 59, 3, PAL.GOLD1);
      stageBg.fillColorDitherEllipse(56, 59, 26, 3, PAL.DARK2, PAL.GOLD1, f);
    }
    stageBg.outlineAll();
    bg.blit(stageBg);

    // Left balancing acoustic back-shock arc (strictly inside x >= 5 safe margin!)
    const lWave = new PixelCanvas();
    const lShift = (f >= 2 && f <= 4) ? (f - 2) * 2 : 0;
    lWave.line(25 - lShift, 26, 20 - lShift, 36, PAL.GOLD2, 2);
    lWave.line(20 - lShift, 36, 25 - lShift, 46, PAL.GOLD2, 2);
    if (f >= 2 && f <= 4) {
      lWave.line(18 - lShift, 22, 13 - lShift, 36, PAL.RED, 2);
      lWave.line(13 - lShift, 36, 18 - lShift, 50, PAL.RED, 2);
    }
    lWave.outlineAll();
    fg.blit(lWave);

    // Megaphone cleanly in right flank (x >= 76, ZERO center face overlap!)
    const bob = (f === 0 || f === 1) ? -1 : ((f === 2 || f === 3) ? 2 : 0);
    const pushX = (f === 2 || f === 3) ? 1 : 0;
    fg.stamp(PROPS.MEGAPHONE, 76 + pushX, 29 + bob, {
      '1': PAL.RED, '2': PAL.GOLD2, '3': PAL.GOLD1, '4': PAL.WHITE, '5': PAL.DARK3, '6': PAL.SILV2,
    }, true);
    if (f < 2) {
      drawSparkle(fg, 99, 35, PAL.GOLD2, PAL.RED, f === 1);
    } else {
      const waves = new PixelCanvas();
      const wShift = Math.min(2, f - 2);
      waves.line(95 + wShift, 26 + bob, 98 + wShift, 35 + bob, PAL.WHITE, 2);
      waves.line(98 + wShift, 35 + bob, 95 + wShift, 44 + bob, PAL.WHITE, 2);
      waves.line(100 + wShift, 22 + bob, 103 + wShift, 35 + bob, PAL.GOLD2, 2);
      waves.line(103 + wShift, 35 + bob, 100 + wShift, 48 + bob, PAL.GOLD2, 2);
      waves.outlineAll();
      fg.blit(waves);
    }
    stampGlyph(fg, EXCL_BIG, 53, 4 + (f % 2), PAL.RED, PAL.GOLD2);
    return { bg, fg };
  },

  entj_s2(f) {
    // TIER C FULL REDESIGN: Descending Royal Crown landing w/ cross-flash + 3-tier Golden Tactical Banner sweeping up!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Grand 3-tier golden tactical arrow banner sweeping behind crow (sequential ignition!)
    const banner = new PixelCanvas();
    const litTier = Math.min(3, Math.floor(f / 2) + 1);
    for (let t = 0; t < 3; t++) {
      const bx = 12 + t * 28;
      const by = 44 - t * 6;
      const active = t < litTier;
      const c1 = active ? (t === 2 ? PAL.WHITE : PAL.GOLD2) : PAL.AMBER;
      const c2 = active ? PAL.RED : PAL.WOOD2;
      banner.fillRect(bx, by, 18, 6, c2);
      banner.fillRect(bx + 1, by + 1, 16, 4, c1);
      banner.fillTri(bx + 18, by - 4, bx + 18, by + 10, bx + 28, by + 3, c1);
    }
    banner.outlineAll();
    bg.blit(banner);

    // Royal Crown floating cleanly above head (y=4..14, outline y=3..15 -> 100% safe margin & ZERO overlap with y=16..52!)
    const crownY = [4, 4, 5, 5, 4, 5][f];
    if (f === 2 || f === 3) {
      // Subtle golden glow aura BEHIND crown so crown silhouette stays 100% vivid and unmistakable!
      const glow = new PixelCanvas();
      glow.fillColorDitherEllipse(56, crownY + 5, 13, 6, PAL.DARK2, PAL.GOLD1, f);
      glow.outlineAll();
      bg.blit(glow);
    }
    fg.stamp(PROPS.CROWN, 48, crownY, {
      '1': PAL.GOLD1, '2': PAL.GOLD2, '3': PAL.RED, '4': f >= 2 ? PAL.WHITE : (f === 1 ? PAL.GOLD2 : PAL.CYAN4),
    }, true);
    if (f === 1) {
      drawSparkle(fg, 56, 7, PAL.GOLD2, PAL.WHITE, false);
    }
    if (f === 2 || f === 3) {
      // Crisp 4-point corner gleans perched at upper-right & upper-left crown peaks (strictly y >= 3!)
      drawSparkle(fg, 68, Math.max(7, crownY + 2), PAL.WHITE, PAL.CYAN4, true);
      drawSparkle(fg, 44, Math.max(7, crownY + 2), PAL.GOLD2, PAL.WHITE, f === 3);
    }
    if (f >= 3) {
      drawSparkle(fg, 20, 24 - (f - 3) * 2, PAL.GOLD2, PAL.WHITE, f === 4);
      drawSparkle(fg, 92, 18 - (f - 3) * 2, PAL.GOLD2, PAL.RED, true);
    }
    return { bg, fg };
  },

  entj_s3(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // 6-frame converging spotlight sweep (f0-1 sweep in -> f2-3 peak lock on baton slash -> f4-5 triumphant flare!)
    const lamps = new PixelCanvas();
    lamps.fillRect(22, 4, 14, 5, PAL.DARK3);
    lamps.fillRect(24, 8, 10, 2, f === 3 ? PAL.WHITE : PAL.GOLD2);
    lamps.fillRect(76, 4, 14, 5, PAL.DARK3);
    lamps.fillRect(78, 8, 10, 2, f === 3 ? PAL.WHITE : PAL.GOLD2);
    lamps.outlineAll();
    const sweep = [-4, 0, 5, 7, 3, -2][f];
    drawBeamCone(bg, 29, 10, 14 + sweep, 58, 39 + sweep, 58, PAL.DARK2, f === 3 ? PAL.GOLD2 : PAL.GOLD1, PAL.GOLD2, f);
    drawBeamCone(bg, 83, 10, 73 - sweep, 58, 98 - sweep, 58, PAL.DARK2, f === 3 ? PAL.GOLD2 : PAL.GOLD1, PAL.GOLD2, f + 1);
    bg.blit(lamps);

    // Executive crimson-gold floor podium ring expanding across 6-frame baton arc
    const ring = new PixelCanvas();
    const outerR = [36, 38, 42, 44, 41, 37][f];
    const innerR = [28, 30, 33, 35, 32, 29][f];
    ring.strokeEllipse(56, 60, outerR, 3, f === 3 ? PAL.WHITE : PAL.GOLD2, 0.5);
    ring.strokeEllipse(56, 60, innerR, 2, PAL.RED, 0.5);
    ring.outlineAll();
    bg.blit(ring);

    const tipPts = [
      [88, 16], [96, 20], [100, 32], [96, 48], [92, 44], [89, 28],
    ];
    const [tx, ty] = tipPts[f];
    const baton = new PixelCanvas();
    baton.line(77, 38, tx, ty, PAL.GOLD2, 3);
    baton.line(77, 38, tx, ty, PAL.WHITE, 1);
    baton.fillCircle(tx, ty, 3, PAL.RED);
    baton.outlineAll();
    fg.blit(baton);
    if (f >= 2 && f <= 4) {
      drawRibbonArc(fg, [[88, 16], [97, 24], [100, 35], [96, 47]], PAL.GOLD2, PAL.WHITE, 2);
      drawSparkle(fg, 96, 48, PAL.WHITE, PAL.RED, true);
    }
    return { bg, fg };
  },

  // --- ENTP: 커서 하이스트 도발 ---
  entp_s1(f) {
    // Row 0 back_stage: Mischievous neon diamond-card fan & coiling trickster ribbon (6 distinct frames!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const phase = (f / FRAMES) * Math.PI * 2;
    const aura = new PixelCanvas();
    const ar = [17, 19, 22, 21, 19, 18][f];
    aura.fillColorDitherEllipse(56, 37, ar + 4, ar - 2, PAL.DARK1, PAL.PINK0, f);
    aura.strokeEllipse(56, 37, ar + 4, ar - 2, f % 2 === 0 ? PAL.PINK2 : PAL.CYAN3, 0.25);
    // Rotating mischief diamond accents flanking the aura
    for (let k = 0; k < 4; k++) {
      const a = phase + (k / 4) * Math.PI * 2;
      const dx = 56 + Math.round(Math.cos(a) * (ar + 7));
      const dy = Math.max(8, Math.min(54, 36 + Math.round(Math.sin(a) * (ar - 4))));
      aura.fillRect(dx - 2, dy - 2, 5, 5, k % 2 === 0 ? PAL.GOLD2 : PAL.CYAN3);
      aura.px(dx, dy, PAL.WHITE);
    }
    aura.outlineAll();
    bg.blit(aura);
    // Winding trickster neon ribbon connecting left & right cards behind crow
    const ribPts = [];
    for (let s = 0; s <= 6; s++) {
      const rx = 18 + s * 12;
      const ry = 46 + Math.round(Math.sin(s * 0.9 + phase) * 5);
      ribPts.push([rx, ry]);
    }
    drawRibbonArc(bg, ribPts, PAL.PINK2, PAL.CYAN3, 2);

    const pop = [0, 2, 3, 2, 3, 1][f];
    const bx = 77, by = 11 - Math.floor(pop / 2);
    drawSpeechBubble(fg, bx, by, 28, 17, 78, 32, PAL.DARK1, f % 2 === 0 ? PAL.PINK2 : PAL.GOLD2);
    fg.stamp(EXCL_Q, bx + 10, by + 5, { '1': PAL.PINK2, '2': PAL.GOLD2 }, false);

    const ang = (f / FRAMES) * Math.PI * 2;
    const lx = 14 + Math.round(Math.cos(ang) * 4);
    const ly = 28 + Math.round(Math.sin(ang) * 5);
    const rx = 86 - Math.round(Math.cos(ang) * 4);
    const ry = 38 - Math.round(Math.sin(ang) * 4);
    const cardPal = { '1': PAL.WHITE, '2': PAL.PINK2, '3': PAL.PINK1, '4': PAL.GOLD2 };
    fg.stamp(PROPS.JOKER_CARD, lx, ly, cardPal, true);
    fg.stamp(PROPS.JOKER_CARD, rx, ry, { '1': PAL.WHITE, '2': PAL.CYAN3, '3': PAL.PINK2, '4': PAL.GOLD2 }, true);
    drawSparkle(fg, 22, 16 + (f % 3) * 2, PAL.GOLD2, PAL.PINK2, f % 2 === 0);
    return { bg, fg };
  },

  entp_s2(f) {
    // TIER C FULL REDESIGN: Trickster Logic Overdrive! Interlocking Cyan/Magenta Reversal Arrow Loop + L-hopping Neon Chess Knight! (0% overlap with ESTP!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Interlocking figure-8 / dual-reversal neon arrow ribbon behind crow!
    const ang0 = (f / FRAMES) * Math.PI * 2;
    const topPts = [];
    const botPts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const x = Math.round(14 + t * 84);
      topPts.push([x, Math.round(22 + Math.sin(t * Math.PI * 2 + ang0) * 7)]);
      botPts.push([x, Math.round(48 - Math.sin(t * Math.PI * 2 + ang0) * 6)]);
    }
    drawRibbonArc(bg, topPts, PAL.PINK2, PAL.PINK3, 2);
    drawRibbonArc(bg, botPts, PAL.CYAN3, PAL.CYAN4, 2);
    // Bold arrowheads reversing direction on left & right!
    const heads = new PixelCanvas();
    heads.fillTri(95, topPts[8][1] - 5, 95, topPts[8][1] + 5, 103, topPts[8][1], PAL.PINK2);
    heads.fillTri(17, botPts[0][1] - 5, 17, botPts[0][1] + 5, 9, botPts[0][1], PAL.CYAN3);
    heads.outlineAll();
    fg.blit(heads);

    // Neon Trickster Chess Knight hopping in crisp L-shape arc on right + idea spark!
    const knightPos = [[76, 38], [76, 26], [82, 18], [89, 26], [89, 38], [82, 40]];
    const [kx, ky] = knightPos[f];
    fg.stamp(PROPS.CHESS_KNIGHT, kx, ky, {
      '1': PAL.DARK2, '2': PAL.PINK2, '3': PAL.PURP2, '4': PAL.CYAN4, '5': PAL.GOLD2,
    }, true);
    drawSparkle(fg, 20, 26 + (f % 3) * 3, PAL.GOLD2, PAL.PINK2, true);
    drawSparkle(fg, kx + 7, Math.max(6, ky - 4), PAL.CYAN4, PAL.GOLD2, f % 2 === 1);
    return { bg, fg };
  },

  entp_s3(f) {
    // Row 0 back_stage active ALL 6 frames: f0-1 anticipation target reticle tightening -> f2 SLAM -> f3-5 expanding shockwave + banner glow!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const slamY = [11, 8, 16, 15, 16, 16][f];
    const shock = new PixelCanvas();
    if (f < 2) {
      const rPre = 28 - f * 7;
      shock.strokeEllipse(56, 60, rPre, 3, f === 0 ? PAL.CYAN3 : PAL.GOLD2, 0.5);
      shock.fillColorDitherEllipse(56, 36, 16 + f * 3, 12 + f * 2, PAL.DARK1, PAL.PINK0, f);
    } else {
      const rad = 22 + (f - 2) * 7;
      shock.strokeEllipse(56, 60, Math.min(46, rad), 3, f % 2 === 0 ? PAL.PINK2 : PAL.CYAN3, 0.52);
      shock.strokeEllipse(56, 60, Math.min(36, rad - 8), 2, PAL.GOLD2, 0.5);
      shock.fillColorDitherEllipse(56, 36, 22 - (f - 2), 16, PAL.DARK2, f % 2 === 0 ? PAL.PINK1 : PAL.CYAN1, f);
    }
    shock.outlineAll();
    bg.blit(shock);

    // Tall Giant Neon Trickster Flag anchored cleanly in right flank (x=78, ZERO overlap with center safe zone!)
    const flag = new PixelCanvas();
    flag.line(78, slamY, 78, Math.min(60, slamY + 44), PAL.SILV2, 2);
    flag.fillCircle(78, slamY - 1, 2, PAL.GOLD2);
    const w1 = Math.round(Math.sin((f / FRAMES) * Math.PI * 2) * 2);
    const w2 = Math.round(Math.cos((f / FRAMES) * Math.PI * 2) * 2);
    flag.fillRect(80, slamY + 1, 9, 15, PAL.PINK2);
    flag.fillRect(89, slamY + 1 + w1, 9, 15, PAL.PINK1);
    flag.fillRect(98, slamY + 2 + w2, 8, 13, PAL.PINK0);
    // Golden Crown emblem right on flag face
    flag.fillRect(82, slamY + 10, 11, 3, PAL.GOLD2);
    flag.fillRect(82, slamY + 7, 2, 3, PAL.GOLD2);
    flag.fillRect(86, slamY + 6, 3, 4, PAL.WHITE);
    flag.fillRect(91, slamY + 7, 2, 3, PAL.GOLD2);
    flag.outlineAll();
    fg.blit(flag);

    // Whirling Joker Cards on left + victory fireworks on f2..f5!
    const cy1 = 36 - (f % 3) * 4;
    fg.stamp(PROPS.JOKER_CARD, 12 + (f % 3) * 2, cy1, {
      '1': PAL.WHITE, '2': PAL.PINK2, '3': PAL.PINK1, '4': PAL.GOLD2,
    }, true);
    if (f >= 2) {
      drawSparkle(fg, 22, 14 + (f - 2) * 2, PAL.GOLD2, PAL.PINK2, true);
      drawSparkle(fg, 94, 46 - (f - 2) * 2, PAL.CYAN4, PAL.GOLD2, true);
      drawSparkle(fg, 54, 7 + (f % 2), PAL.WHITE, PAL.PINK2, f === 2 || f === 4);
    }
    return { bg, fg };
  },
};

// =========================================================================
// DIPLOMATS (NF): INFJ · INFP · ENFP · ENFJ  (12 bespoke 6-frame acts)
// =========================================================================
export const DIPLOMAT_SCENES = {
  // --- INFJ: 달빛 침묵 수호 ---
  infj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Shaded luminous crescent moon with 6-frame solid outlined breathing aura!
    const mx = 22, my = 22 + Math.round(Math.sin((f / FRAMES) * Math.PI * 2) * 2);
    const halo = new PixelCanvas();
    halo.fillColorDitherEllipse(mx - 1, my, 14 + (f % 2), 14 + (f % 2), PAL.DARK2, PAL.PURP1, f);
    halo.outlineAll();
    bg.blit(halo);

    const moon = new PixelCanvas();
    for (let dy = -11; dy <= 11; dy++) {
      for (let dx = -11; dx <= 11; dx++) {
        const dOuter = dx * dx + dy * dy;
        const dCut = (dx - 5) * (dx - 5) + (dy + 2) * (dy + 2);
        if (dOuter <= 121 && dCut >= 84) {
          const col = dx < -3 ? PAL.WHITE : (dOuter > 90 ? PAL.PURP2 : PAL.CYAN4);
          moon.px(mx + dx, my + dy, col);
        }
      }
    }
    moon.outlineAll();
    bg.blit(moon);

    // Continuous 2px outlined floor moonlit water ripples expanding smoothly across 6 frames!
    const rip = new PixelCanvas();
    const r1 = 22 + f * 4;
    const r2 = 16 + ((f + 3) % 6) * 4;
    rip.strokeEllipse(56, 60, Math.min(44, r1), 3, PAL.PURP2, 0.52);
    rip.strokeEllipse(56, 60, Math.min(42, r2), 2, PAL.CYAN4, 0.52);
    rip.outlineAll();
    bg.blit(rip);

    // Chunky 5x5+ outlined sparkles rising smoothly
    const drift = (f * 3) % 18;
    drawSparkle(fg, 84, 16 + drift, PAL.CYAN4, PAL.PURP2, true);
    drawSparkle(fg, 95, 42 - Math.floor(drift * 0.7), PAL.WHITE, PAL.PURP1, f % 2 === 0);
    drawSparkle(fg, 68, 9 + (f % 2), PAL.PURP2, PAL.CYAN4, false);
    return { bg, fg };
  },

  infj_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // High dome constellation arch routing cleanly ABOVE crow's shoulders (NEVER slicing across chest!)
    const stars = [
      [14, 42], [20, 22], [35, 10], [56, 7], [77, 10], [92, 22], [98, 42],
    ];
    // 2px thick + #0d0c27 outlined constellation segments (100% readable on bright desktops!)
    const arch = new PixelCanvas();
    for (let i = 0; i < stars.length - 1; i++) {
      const lit = (i === f || i === (f + 5) % 6);
      arch.line(stars[i][0], stars[i][1], stars[i + 1][0], stars[i + 1][1], lit ? PAL.CYAN4 : PAL.PURP2, 2);
      if (lit) arch.line(stars[i][0], stars[i][1], stars[i + 1][0], stars[i + 1][1], PAL.WHITE, 1);
    }
    arch.outlineAll();
    bg.blit(arch);
    // Sequential starlight ignition traveling star 0 -> 6!
    for (let i = 0; i < stars.length; i++) {
      const isLit = (i === f || i === (f + 1) % stars.length);
      drawSparkle(fg, stars[i][0], stars[i][1], isLit ? PAL.WHITE : PAL.PURP2, isLit ? PAL.GOLD2 : PAL.CYAN4, isLit);
    }
    return { bg, fg };
  },

  infj_s3(f) {
    // TIER C FULL REDESIGN: Majestic Lavender-Gold Oracle Mandala Halo Arch + Large Luminous Crystal Fortune Orb + Rising Light Ribbons!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Giant unfolding prophecy mandala arch behind crow!
    const mandala = new PixelCanvas();
    const rHalo = 21 + Math.min(4, f);
    mandala.fillColorDitherEllipse(56, 35, rHalo, rHalo, PAL.DARK1, PAL.DARK2, f);
    mandala.strokeCircle(56, 35, rHalo, PAL.GOLD2, 1.8);
    mandala.strokeCircle(56, 35, rHalo - 5, PAL.PURP2, 1.4);
    // 8 rotating mystic rune spokes around mandala rim
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + (f / FRAMES) * (Math.PI / 4);
      const x0 = 56 + Math.round(Math.cos(a) * (rHalo - 5));
      const y0 = 35 + Math.round(Math.sin(a) * (rHalo - 5));
      const x1 = 56 + Math.round(Math.cos(a) * (rHalo + 2));
      const y1 = 35 + Math.round(Math.sin(a) * (rHalo + 2));
      mandala.line(x0, y0, x1, y1, k % 2 === 0 ? PAL.GOLD2 : PAL.CYAN4, 2);
    }
    mandala.outlineAll();
    bg.blit(mandala);

    // Continuous 2px outlined ascending lavender-cyan light ribbons flanking crow!
    const phase = (f / FRAMES) * Math.PI * 2;
    const leftRib = [];
    for (let s = 0; s <= 5; s++) {
      leftRib.push([18 + Math.round(Math.sin(s * 0.9 + phase) * 4), 56 - s * 8]);
    }
    drawRibbonArc(bg, leftRib, PAL.PURP2, PAL.CYAN4, 2);

    // Large Luminous Crystal Fortune Orb on golden cradle cleanly in right flank (x=77, ZERO face overlap!)
    const glow = (f % 2 === 0);
    fg.stamp(PROPS.CRYSTAL_ORB, 77, 38 + (f % 2), {
      '1': PAL.PURP1, '2': PAL.PURP2, '3': PAL.CYAN3, '4': glow ? PAL.CYAN4 : PAL.PURP2, '5': PAL.WHITE,
      '6': PAL.GOLD1, '7': PAL.GOLD2,
    }, true);
    drawSparkle(fg, 86, 30 - (f % 3) * 2, PAL.WHITE, PAL.GOLD2, true);
    drawSparkle(fg, 19, 16 + (f % 3) * 2, PAL.CYAN4, PAL.PURP2, f % 2 === 1);
    return { bg, fg };
  },

  // --- INFP: 둥지 일기 & 수줍은 삐짐 ---
  infp_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Row 0 animated cozy diary nook: breathing pastel cushion + soft moonlit reading arch + drifting violet dream wisps (6 distinct frames!)
    const nook = new PixelCanvas();
    const archR = [23, 24, 25, 24, 23, 22][f];
    nook.fillColorDitherEllipse(56, 38, archR + 4, archR - 4, PAL.DARK1, PAL.DARK2, f);
    nook.strokeEllipse(56, 38, archR + 4, archR - 4, f % 2 === 0 ? PAL.PURP2 : PAL.PINK3, 0.22);
    const padBob = [0, 0, -1, -1, 0, 1][f];
    nook.fillEllipse(84, 58 + padBob, 17, 5, PAL.PURP1);
    nook.fillEllipse(84, 56 + padBob, 14, 3, PAL.PURP2);
    // Warm cozy book-lamp glow on left desk corner
    nook.fillCircle(20, 52 + (f % 2), 6 + (f % 3), PAL.DARK2);
    nook.fillCircle(20, 52 + (f % 2), 3, f % 2 === 0 ? PAL.GOLD2 : PAL.PEACH);
    nook.outlineAll();
    bg.blit(nook);
    // Gentle curling dream wisp rising behind diary across all 6 frames
    const phase = (f / FRAMES) * Math.PI * 2;
    drawRibbonArc(bg, [
      [20, 44], [22 + Math.round(Math.sin(phase) * 3), 34], [20 - Math.round(Math.cos(phase) * 3), 24],
    ], PAL.PURP2, PAL.PINK3, 2);

    fg.stamp(PROPS.DIARY, 77, 46, {
      '1': PAL.WHITE, '2': PAL.PURP1, '3': PAL.WOOD2, '4': PAL.PINK2, '5': PAL.CREAM,
    }, true);
    for (let li = 0; li <= Math.min(2, Math.floor(f / 2)); li++) {
      fg.line(89, 49 + li * 2, 89 + Math.min(6, (f + 2)), 49 + li * 2, PAL.PINK1, 1);
    }
    const qx = 80 + (f % 3) * 4;
    const qy = 33 + Math.floor(f / 3) * 2 + (f % 2);
    fg.stamp(PROPS.QUILL, qx, qy, {
      '1': PAL.PINK1, '2': PAL.PINK2, '3': PAL.PINK3, '4': PAL.GOLD2,
    }, true);
    drawHeart(fg, 88 - (f % 2) * 2, 22 - (f * 2), PAL.PINK2, PAL.WHITE, PAL.PINK1, false);
    drawHeart(fg, 16 + (f % 2) * 2, 34 - ((f + 3) % 6) * 2, PAL.ROSE, PAL.PINK3, PAL.PINK1, false);
    drawSparkle(fg, qx + 2, qy + 11, PAL.GOLD2, PAL.PINK3, f % 2 === 0);
    return { bg, fg };
  },

  infp_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Smooth 6-frame weather-to-blush story: f0-1 gloom rain -> f2 parting cloud -> f3 mini pastel rainbow -> f4-5 blooming pink heart!
    const cloud = new PixelCanvas();
    const cx = 56, cy = 12 + (f % 2);
    const part = f >= 2 ? (f - 1) * 2 : 0;
    cloud.fillCircle(cx - 8 - part, cy + 1, 5, f >= 3 ? PAL.PURP2 : PAL.MID1);
    cloud.fillCircle(cx, cy - 1, 6, f >= 3 ? PAL.WHITE : PAL.CROW2);
    cloud.fillCircle(cx + 8 + part, cy + 1, 5, f >= 3 ? PAL.PURP2 : PAL.MID1);
    cloud.fillRect(cx - 10 - part, cy + 2, 20 + part * 2, 4, f >= 3 ? PAL.PINK3 : PAL.DARK4);
    cloud.outlineAll();
    bg.blit(cloud);

    if (f <= 2) {
      // Chunky outlined raindrops (3x4 + outline >= 18px each, zero 1px dots!)
      const rain = new PixelCanvas();
      const ry = 19 + f * 4;
      for (const [rx, off] of [[24, 0], [84, 3]]) {
        rain.fillCircle(rx, ry + off + 3, 3, PAL.CYAN3);
        rain.line(rx, ry + off, rx, ry + off + 3, PAL.CYAN3, 2);
        rain.px(rx - 1, ry + off + 2, PAL.WHITE);
      }
      rain.outlineAll();
      fg.blit(rain);
    }
    if (f >= 2) {
      // Emerging continuous 2px outlined pastel rainbow arch behind crow!
      const rainbow = new PixelCanvas();
      const maxSteps = f === 2 ? 4 : (f === 3 ? 7 : 10);
      const bands = [[PAL.PINK2, 24], [PAL.GOLD2, 21], [PAL.CYAN3, 18]];
      for (const [col, rad] of bands) {
        let prev = null;
        for (let s = 0; s <= maxSteps; s++) {
          const a = Math.PI + (s / 10) * Math.PI;
          const pt = [56 + Math.round(Math.cos(a) * rad), 36 + Math.round(Math.sin(a) * (rad * 0.72))];
          if (prev) rainbow.line(prev[0], prev[1], pt[0], pt[1], col, 2);
          prev = pt;
        }
      }
      rainbow.outlineAll();
      bg.blit(rainbow);
    }
    if (f >= 3) {
      // Blooming shy blush heart & sparkle smoothly growing f3 -> f4 -> f5!
      drawHeart(fg, 16, 26 - (f - 3) * 2, PAL.PINK2, PAL.WHITE, PAL.PINK1, f >= 4);
      drawSparkle(fg, 86, 24 - (f - 3) * 2, PAL.GOLD2, PAL.PINK3, f >= 4);
    }
    return { bg, fg };
  },

  infp_s3(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Undulating billowy pastel cloud cushion (each lobe phase-shifted across all 6 frames!)
    const cloud = new PixelCanvas();
    const lobes = [[25, 54, 9, PAL.PURP2], [40, 52, 11, PAL.WHITE], [56, 51, 12, PAL.WHITE], [72, 52, 11, PAL.WHITE], [87, 54, 9, PAL.PURP2]];
    for (let i = 0; i < lobes.length; i++) {
      const [lx, ly, lr, col] = lobes[i];
      const bob = Math.round(Math.sin((f / FRAMES) * Math.PI * 2 + i * 1.1) * 2);
      cloud.fillCircle(lx, ly + bob, lr, col);
    }
    cloud.fillRect(24, 57, 64, 5, PAL.PINK3);
    cloud.outlineAll();
    bg.blit(cloud);

    // Chunky outlined dream bubbles & hearts floating smoothly upward!
    const bub = new PixelCanvas();
    const b1y = 40 - f * 4;
    const b2y = 44 - ((f + 3) % 6) * 4;
    bub.fillCircle(20, b1y, 4, PAL.CYAN4); bub.px(19, b1y - 1, PAL.WHITE);
    bub.fillCircle(92, b2y, 4, PAL.PURP2); bub.px(91, b2y - 1, PAL.WHITE);
    bub.outlineAll();
    fg.blit(bub);

    const rise = (f * 3) % 16;
    drawHeart(fg, 78, 32 - rise, PAL.PINK2, PAL.WHITE, PAL.PINK1, false);
    drawHeart(fg, 22, 24 - ((rise + 7) % 14), PAL.ROSE, PAL.PINK3, PAL.PINK1, false);
    drawSparkle(fg, 56, 9 + (f % 2), PAL.GOLD2, PAL.PINK3, true);
    return { bg, fg };
  },

  // --- ENFP: 바탕화면 정글 사파리 ---
  enfp_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Row 0 back_stage: Joyful 6-frame Firework / Confetti / Starburst celebration arc (ZERO flat hollow donut ring!)
    // f0: launch coil -> f1: rocket ascent -> f2: center starburst bloom -> f3: twin flank starbursts -> f4: multi-color shower -> f5: shimmering arc settle!
    const partyBg = new PixelCanvas();
    if (f === 0) {
      partyBg.fillColorDitherEllipse(56, 42, 16, 12, PAL.DARK2, PAL.PINK1, f);
      partyBg.strokeEllipse(56, 60, 22, 3, PAL.GOLD2, 0.5);
      // Twin launch trails preparing to shoot upward
      partyBg.line(24, 56, 28, 42, PAL.GOLD2, 2);
      partyBg.line(88, 56, 84, 42, PAL.CYAN3, 2);
      partyBg.outlineAll();
      bg.blit(partyBg);
    } else if (f === 1) {
      // Twin firework rockets ascending + warm central flash
      partyBg.fillColorDitherEllipse(56, 36, 20, 16, PAL.DARK2, PAL.GOLD1, f);
      partyBg.line(22, 54, 24, 22, PAL.PINK2, 2);
      partyBg.line(22, 54, 24, 22, PAL.WHITE, 1);
      partyBg.fillCircle(24, 20, 4, PAL.GOLD2);
      partyBg.line(90, 54, 88, 22, PAL.CYAN3, 2);
      partyBg.line(90, 54, 88, 22, PAL.WHITE, 1);
      partyBg.fillCircle(88, 20, 4, PAL.CYAN4);
      partyBg.strokeEllipse(56, 60, 30, 3, PAL.PINK2, 0.5);
      partyBg.outlineAll();
      bg.blit(partyBg);
    } else if (f === 2) {
      // Giant 10-ray multi-color center starburst bloom!
      partyBg.fillColorDitherEllipse(56, 34, 25, 20, PAL.DARK2, PAL.PINK1, f);
      const cols = [PAL.GOLD2, PAL.CYAN3, PAL.PINK2, PAL.WHITE];
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 + 0.15;
        const sx = 56 + Math.round(Math.cos(a) * 12);
        const sy = 34 + Math.round(Math.sin(a) * 10);
        const ex = 56 + Math.round(Math.cos(a) * 34);
        const ey = Math.max(5, Math.min(58, 34 + Math.round(Math.sin(a) * 26)));
        partyBg.line(sx, sy, ex, ey, cols[k % cols.length], 2);
        partyBg.fillCircle(ex, ey, 2, PAL.WHITE);
      }
      partyBg.strokeEllipse(56, 60, 36, 3, PAL.GOLD2, 0.5);
      partyBg.outlineAll();
      bg.blit(partyBg);
    } else if (f === 3) {
      // Twin flank firework blooms at (24,20) and (88,20) + golden celebration glow!
      const drawBurst = (bx, by, rOut, c1, c2) => {
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + 0.2;
          const ex = bx + Math.round(Math.cos(a) * rOut);
          const ey = Math.max(5, Math.min(55, by + Math.round(Math.sin(a) * rOut)));
          partyBg.line(bx, by, ex, ey, k % 2 === 0 ? c1 : c2, 2);
        }
        partyBg.fillCircle(bx, by, 3, PAL.WHITE);
      };
      drawBurst(24, 20, 14, PAL.PINK2, PAL.GOLD2);
      drawBurst(88, 20, 14, PAL.CYAN3, PAL.GOLD2);
      partyBg.fillColorDitherEllipse(56, 40, 22, 14, PAL.DARK2, PAL.GOLD1, f);
      partyBg.strokeEllipse(56, 60, 40, 3, PAL.CYAN3, 0.5);
      partyBg.outlineAll();
      bg.blit(partyBg);
    } else if (f === 4) {
      // Cascading multi-color firework shower trails & sparkling arcs!
      const drawCascade = (bx, by, c1, c2) => {
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + 0.5;
          const x1 = bx + Math.round(Math.cos(a) * 10);
          const y1 = Math.max(5, by + Math.round(Math.sin(a) * 9));
          const x2 = bx + Math.round(Math.cos(a) * 16);
          const y2 = Math.min(54, y1 + 6);
          partyBg.line(x1, y1, x2, y2, k % 2 === 0 ? c1 : c2, 2);
          partyBg.fillRect(x2 - 1, y2 - 1, 3, 3, PAL.WHITE);
        }
      };
      drawCascade(23, 22, PAL.GOLD2, PAL.PINK2);
      drawCascade(89, 22, PAL.CYAN4, PAL.PURP2);
      partyBg.strokeEllipse(56, 60, 42, 3, PAL.PINK2, 0.5);
      partyBg.outlineAll();
      bg.blit(partyBg);
      drawRibbonArc(bg, [[16, 12], [36, 7], [56, 9], [76, 7], [96, 12]], PAL.GOLD2, PAL.WHITE, 2);
    } else {
      // f5: Festive shimmering twilight trails & confetti arch settling smoothly into f0!
      partyBg.strokeEllipse(56, 60, 34, 3, PAL.GOLD2, 0.5);
      partyBg.fillColorDitherEllipse(56, 44, 18, 10, PAL.DARK2, PAL.PURP1, f);
      partyBg.outlineAll();
      bg.blit(partyBg);
      drawRibbonArc(bg, [[14, 18], [34, 11], [56, 10], [78, 11], [98, 18]], PAL.PINK2, PAL.CYAN4, 2);
      drawSparkle(bg, 24, 34, PAL.GOLD2, PAL.PINK2, true);
      drawSparkle(bg, 88, 34, PAL.CYAN3, PAL.WHITE, true);
    }

    // Row 1 front_props: Popper cleanly in right flank (x >= 80) + lively progressive swaying streamers across ALL 6 frames (ZERO center overlap!)
    const popX = [82, 79, 80, 81, 82, 83][f];
    const popY = [47, 45, 43, 44, 45, 46][f];
    fg.stamp(PROPS.POPPER, popX, popY, {
      '1': PAL.PINK2, '2': PAL.GOLD2, '3': PAL.PINK0, '4': PAL.CYAN3,
    }, true);

    if (f === 0) {
      drawSparkle(fg, popX + 12, popY - 2, PAL.GOLD2, PAL.WHITE, false);
      drawSparkle(fg, 18, 38, PAL.CYAN3, PAL.PINK2, false);
    } else if (f === 1) {
      drawSparkle(fg, popX + 13, popY - 3, PAL.WHITE, PAL.GOLD2, true);
      drawRibbonArc(fg, [[91, 41], [96, 34], [102, 29]], PAL.GOLD2, PAL.WHITE, 2);
      drawRibbonArc(fg, [[87, 39], [83, 30], [79, 23]], PAL.CYAN3, PAL.PINK2, 2);
    } else {
      // Dynamic fluttering streamers undulating across f2..f5 (zero static f4-f6 ribbon!)
      const swayA = [0, 3, -3, 2][f - 2];
      const swayB = [0, -3, 3, -2][f - 2];
      const drop = (f - 2) * 3;
      drawRibbonArc(fg, [
        [92, 41 + Math.floor(drop * 0.3)],
        [96 + swayA, 31 + drop],
        [102, 23 + drop + swayB],
        [104, 30 + drop],
      ], PAL.GOLD2, PAL.WHITE, 2);
      drawRibbonArc(fg, [
        [88, 39 + Math.floor(drop * 0.3)],
        [84 + swayB, 27 + drop],
        [80 + swayA, 17 + drop],
        [78, 13 + Math.min(8, drop)],
      ], PAL.CYAN3, PAL.PINK2, 2);
    }

    // Flanking festive confetti stars & hearts strictly outside center box (x <= 32, x >= 78, or y <= 14)!
    const arcY = [34, 20, 12, 16, 25, 33][f];
    const arcY2 = [44, 30, 20, 26, 35, 42][f];
    drawSparkle(fg, 28 - f * 3, arcY, PAL.GOLD2, PAL.PINK2, f === 1 || f === 2);
    drawSparkle(fg, Math.min(102, 84 + f * 3), Math.max(8, arcY - 2), PAL.CYAN3, PAL.GOLD2, f === 2 || f === 3);
    drawHeart(fg, 10 + f * 2, arcY2, PAL.PINK2, PAL.WHITE, PAL.PINK1, f === 3);
    drawSparkle(fg, 54 + (f % 3 - 1) * 3, [12, 8, 8, 9, 10, 12][f], PAL.GOLD2, PAL.CYAN4, f === 2 || f === 4);
    return { bg, fg };
  },

  enfp_s2(f) {
    // STRICT CENTRAL SAFE ZONE (x=30..82, y=16..64): ZERO props touch wide T3 wings or head ornaments!
    // Top arch strictly in y=4..12; Left compass strictly in x=2..26; Right treasure map strictly in x=85..110!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const rose = new PixelCanvas();
    const angR = (f / FRAMES) * (Math.PI / 2);
    rose.fillColorDitherEllipse(56, 36, 20, 20, PAL.DARK1, PAL.DARK2, f);
    rose.strokeCircle(56, 36, 20, f % 2 === 0 ? PAL.GOLD2 : PAL.CYAN3, 1.5);
    for (let k = 0; k < 4; k++) {
      const a = angR + (k / 4) * Math.PI * 2;
      const ex = 56 + Math.round(Math.cos(a) * 24);
      const ey = Math.max(7, Math.min(58, 36 + Math.round(Math.sin(a) * 22)));
      rose.line(56, 36, ex, ey, k % 2 === 0 ? PAL.GOLD2 : PAL.CYAN3, 2);
    }
    rose.outlineAll();
    bg.blit(rose);
    // Top adventure banner arch cleanly raised into y=6..12 (outline y=4..14, strictly ABOVE y=16 safe zone!)
    const wPts = [];
    for (let s = 0; s <= 6; s++) {
      const t = s / 6;
      const wx = Math.round(14 + t * 84);
      const archLift = Math.round(Math.sin(t * Math.PI) * 2);
      const wy = Math.max(6, Math.min(12, 10 - archLift + Math.round(Math.sin(s * 0.9 + f * 1.05) * 1.6)));
      wPts.push([wx, wy]);
    }
    drawRibbonArc(bg, wPts, PAL.AMBER, PAL.GOLD2, 2);

    // Left compass strictly inside x=3..25 (ZERO touch on x=30..82!)
    const comp = new PixelCanvas();
    const cx = 14, cy = 37 + (f % 2);
    comp.fillCircle(cx, cy, 10, PAL.DARK2);
    comp.strokeCircle(cx, cy, 10, PAL.GOLD2, 1.6);
    comp.strokeCircle(cx, cy, 7, PAL.AMBER, 1.0);
    const a = (f / FRAMES) * Math.PI * 2;
    comp.line(cx, cy, cx + Math.round(Math.cos(a) * 6), cy + Math.round(Math.sin(a) * 6), PAL.RED, 2);
    comp.line(cx, cy, cx - Math.round(Math.cos(a) * 5), cy - Math.round(Math.sin(a) * 5), PAL.CYAN3, 2);
    comp.fillCircle(cx, cy, 2, PAL.WHITE);
    comp.outlineAll();
    fg.blit(comp);

    // Right treasure map strictly inside x=83..108 (ZERO touch on x=30..82 & 100% safe margin!)
    const mx = 84, my = 27;
    fg.stamp(PROPS.TREASURE_MAP, mx, my, {
      '1': PAL.CREAM, '2': PAL.GOLD1, '3': PAL.WOOD2, '4': PAL.AMBER,
    }, true);
    const routePts = [[mx + 5, my + 14], [mx + 9, my + 11], [mx + 12, my + 13], [mx + 16, my + 9], [mx + 18, my + 6]];
    const segs = Math.min(routePts.length - 1, f + 1);
    for (let i = 0; i < segs; i++) {
      fg.line(routePts[i][0], routePts[i][1], routePts[i + 1][0], routePts[i + 1][1], PAL.PINK2, 2);
    }
    const xx = mx + 18, xy = my + 6;
    fg.line(xx - 2, xy - 2, xx + 2, xy + 2, PAL.RED, 2);
    fg.line(xx + 2, xy - 2, xx - 2, xy + 2, PAL.RED, 2);
    if (f >= 4) {
      drawSparkle(fg, xx, xy - 6, PAL.GOLD2, PAL.WHITE, true);
    }
    drawSparkle(fg, 56, 7 + (f % 2), PAL.GOLD2, PAL.CYAN3, false);
    return { bg, fg };
  },

  enfp_s3(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Top rainbow pennant banner strictly inside 3px+ safe margin (x=6..105, y=5..)!
    const bunt = new PixelCanvas();
    bunt.line(7, 6, 56, 12, PAL.WHITE, 2);
    bunt.line(56, 12, 104, 6, PAL.WHITE, 2);
    const colors = [PAL.PINK2, PAL.GOLD2, PAL.CYAN3, PAL.PURP2];
    for (let i = 0; i < 7; i++) {
      const tx = 14 + i * 14;
      const ty = 7 + Math.round(Math.sin((i / 6) * Math.PI) * 5);
      const sway = ((f + i) % 2) ? 1 : -1;
      bunt.fillTri(tx - 4, ty, tx + 4, ty, tx + sway, ty + 8, colors[(i + f) % colors.length]);
    }
    bunt.outlineAll();
    bg.blit(bunt);

    // Central golden celebration fountain bursting behind crow's shoulders!
    const fntL = [[42, 40], [34, 28 - (f % 3) * 2], [26, 22 - (f % 3)]];
    const fntR = [[70, 40], [78, 28 - ((f + 1) % 3) * 2], [86, 22 - ((f + 1) % 3)]];
    drawRibbonArc(bg, fntL, PAL.GOLD2, PAL.WHITE, 2);
    drawRibbonArc(bg, fntR, PAL.PINK2, PAL.GOLD2, 2);

    // Dynamic S-wave cheer streamers fluttering left & right
    const leftPts = [], rightPts = [];
    for (let s = 0; s <= 7; s++) {
      leftPts.push([16 + Math.round(Math.sin(s * 0.8 + f * 1.1) * 5), 22 + s * 5]);
      rightPts.push([96 - Math.round(Math.sin(s * 0.8 + f * 1.1) * 5), 22 + s * 5]);
    }
    drawRibbonArc(fg, leftPts, PAL.PINK2, PAL.GOLD2, 2);
    drawRibbonArc(fg, rightPts, PAL.CYAN3, PAL.WHITE, 2);
    drawSparkle(fg, 24, 52 - (f % 3) * 2, PAL.GOLD2, PAL.PINK2, true);
    drawSparkle(fg, 88, 52 - ((f + 1) % 3) * 2, PAL.CYAN3, PAL.WHITE, true);
    return { bg, fg };
  },

  // --- ENFJ: 응원단장 케어 순회 ---
  enfj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Continuous 2px outlined warm peach-gold orbit ribbon (100% readable on light desktops!)
    const orbit = new PixelCanvas();
    orbit.strokeEllipse(56, 40, 36, 12, PAL.PEACH, 0.25);
    orbit.strokeEllipse(56, 40, 34, 10, PAL.GOLD2, 0.2);
    orbit.outlineAll();
    bg.blit(orbit);

    // 3 chunky hearts orbiting 360° around the crow — route crossing hearts into bg so fg NEVER covers crow face/body!
    for (let hi = 0; hi < 3; hi++) {
      const a = (hi / 3) * Math.PI * 2 + (f / FRAMES) * Math.PI * 2;
      const hx = 56 + Math.round(Math.cos(a) * 37) - 4;
      const hy = 38 + Math.round(Math.sin(a) * 14) - 4;
      const inFront = Math.sin(a) >= 0;
      const clearCenter = (hx + 12 < 38 || hx > 75);
      const target = (inFront && clearCenter) ? fg : bg;
      const pal = hi === 0 ? [PAL.PINK2, PAL.WHITE, PAL.PINK1] : (hi === 1 ? [PAL.GOLD2, PAL.WHITE, PAL.ORANGE] : [PAL.CORAL, PAL.CREAM, PAL.RUST]);
      drawHeart(target, hx, hy, pal[0], pal[1], pal[2], inFront && clearCenter);
    }
    drawSparkle(fg, 56, 7 + (f % 2), PAL.GOLD2, PAL.PINK3, f % 2 === 0);
    return { bg, fg };
  },

  enfj_s2(f) {
    // TIER A POLISH: Acclaimed sunrise halo + crisp outlined rotating sunrays + radiant pom-poms close to wings!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const sun = new PixelCanvas();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + (f / FRAMES) * (Math.PI / 4);
      const sx = 56 + Math.round(Math.cos(a) * 16);
      const sy = 36 + Math.round(Math.sin(a) * 14);
      const ex = 56 + Math.round(Math.cos(a) * 30);
      const ey = Math.max(6, 36 + Math.round(Math.sin(a) * 23));
      sun.line(sx, sy, ex, ey, i % 2 === 0 ? PAL.GOLD2 : PAL.PEACH, 3);
      sun.line(sx, sy, ex, ey, PAL.WHITE, 1);
    }
    sun.fillCircle(56, 36, 17, PAL.GOLD2);
    sun.fillCircle(56, 36, 13, PAL.CREAM);
    sun.outlineAll();
    bg.blit(sun);

    // Lush cheerleader pom-poms pumping right beside crow's wings!
    const pomUp = (f % 2 === 0) ? -5 : 2;
    const drawPom = (cx, cy, c1, c2) => {
      const p = new PixelCanvas();
      p.fillCircle(cx, cy, 6, c1);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + f * 0.4;
        p.line(cx, cy, cx + Math.round(Math.cos(a) * 8), cy + Math.round(Math.sin(a) * 8), k % 2 === 0 ? c2 : PAL.WHITE, 2);
      }
      p.fillCircle(cx, cy, 3, PAL.WHITE);
      p.outlineAll();
      fg.blit(p);
    };
    drawPom(26, 34 + pomUp, PAL.PINK2, PAL.GOLD2);
    drawPom(86, 34 - pomUp, PAL.GOLD2, PAL.PINK2);
    return { bg, fg };
  },

  enfj_s3(f) {
    // TIER C FULL REDESIGN: Charismatic Leader Finale! Grand Golden Celestial Constellation Arch + Held Blazing Torch + Converging Warm Heart-Light Ribbons!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Grand Celestial Golden Constellation Crown Arch surpassing Act 2!
    const crownHalo = new PixelCanvas();
    crownHalo.strokeCircle(56, 36, 26, PAL.GOLD1, 3.0);
    crownHalo.strokeCircle(56, 36, 26, PAL.GOLD2, 1.4);
    crownHalo.strokeCircle(56, 36, 21, PAL.PEACH, 1.2);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + (f / FRAMES) * (Math.PI / 5);
      const sx = 56 + Math.round(Math.cos(a) * 26);
      const sy = Math.max(6, 36 + Math.round(Math.sin(a) * 24));
      crownHalo.fillRect(sx - 1, sy - 1, 3, 3, k % 2 === 0 ? PAL.WHITE : PAL.GOLD2);
    }
    crownHalo.outlineAll();
    bg.blit(crownHalo);

    // Converging warm heart-light ribbons streaming into the leader from left & bottom!
    const pShift = (f % 3) * 2;
    drawRibbonArc(bg, [[10, 44], [24, 38 - pShift], [38, 36]], PAL.PINK2, PAL.GOLD2, 2);
    drawRibbonArc(bg, [[12, 26], [26, 24 + pShift], [40, 28]], PAL.GOLD2, PAL.WHITE, 2);

    // Held Golden Inspiration Torch Staff beside right hand with animated blazing flame!
    fg.stamp(PROPS.TORCH, 76, 28 + (f % 2), {
      '1': PAL.AMBER, '2': PAL.GOLD1, '3': PAL.ORANGE, '4': f % 2 === 0 ? PAL.GOLD2 : PAL.ORANGE, '5': PAL.WHITE,
    }, true);
    // Warm rising heart-lights
    drawHeart(fg, 14, 28 - (f % 3) * 2, PAL.PINK2, PAL.WHITE, PAL.PINK1, true);
    drawHeart(fg, 90, 20 - ((f + 1) % 3) * 2, PAL.GOLD2, PAL.WHITE, PAL.ORANGE, false);
    drawSparkle(fg, 82, 20 - (f % 3), PAL.WHITE, PAL.GOLD2, true);
    return { bg, fg };
  },
};
