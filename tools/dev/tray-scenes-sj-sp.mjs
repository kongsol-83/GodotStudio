// 사용법: node tools/dev/tray-scenes-sj-sp.mjs (gen-tray-mbti-sprites.mjs SJ/SP 씬 정의 모듈)
import {
  PAL, PROPS, PixelCanvas, FRAMES,
  drawSparkle, drawHeart, drawRibbonArc, drawBeamCone,
} from './tray-sprites-lib.mjs';

const CHECK_BIG = [
  '......12',
  '.....121',
  '....121.',
  '11.121..',
  '12121...',
  '.121....',
  '..11....',
];
const NOTE_SINGLE = [
  '...1111',
  '...1..2',
  '...1..1',
  '...1...',
  '.121...',
  '1221...',
  '.11....',
];
const NOTE_DOUBLE = [
  '..1111111',
  '..1222221',
  '..1.....1',
  '..1.....1',
  '.121...121',
  '1221..1221',
  '.11....11.',
];

function stampCleanGear(cv, cx, cy, large, rot45, cFill, cHi, cHub) {
  const tpl = large
    ? (rot45 ? PROPS.GEAR_L_45 : PROPS.GEAR_L_0)
    : (rot45 ? PROPS.GEAR_S_45 : PROPS.GEAR_S_0);
  const w = tpl[0].length;
  const h = tpl.length;
  cv.stamp(tpl, cx - Math.floor(w / 2), cy - Math.floor(h / 2), {
    '2': cFill, '3': cHi, '4': PAL.SILV2, '5': cHub, '6': PAL.DARK1,
  }, true);
}

// =========================================================================
// SENTINELS (SJ): ISTJ · ISFJ · ESTJ · ESFJ  (12 bespoke 6-frame acts)
// =========================================================================
export const SENTINEL_SCENES = {
  // --- ISTJ: 외곽선 정밀 감사 ---
  istj_s1(f) {
    // TIER C FULL REDESIGN: Heavy Brass Vault Padlock clicking shut + Cyan Security Ring + Check Seal! (0% clipboard/magnifier overlap!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const lx = 77, ly = 42;
    // Dynamic metallic shackle: open on f0-1 -> snaps SHUT on f2..f5!
    const shackle = new PixelCanvas();
    const openLift = f < 2 ? -5 : 0;
    shackle.strokeRect(lx + 4, ly - 10 + openLift, 12, 12, PAL.SILV2, 3);
    shackle.strokeRect(lx + 5, ly - 9 + openLift, 10, 10, PAL.WHITE, 1);
    shackle.outlineAll();
    bg.blit(shackle);

    // Expanding cyan security verification ring when locked (f2..f5)!
    if (f >= 2) {
      const sec = new PixelCanvas();
      const rad = 12 + (f - 2) * 3;
      sec.strokeCircle(lx + 10, ly + 6, Math.min(20, rad), f % 2 === 0 ? PAL.CYAN3 : PAL.CYAN4, 1.8);
      sec.outlineAll();
      bg.blit(sec);
    }

    // Heavy Brass-Steel Vault Padlock right beside crow!
    fg.stamp(PROPS.VAULT_LOCK, lx, ly, {
      '1': PAL.DARK1, '2': PAL.WOOD1, '3': PAL.GOLD1, '4': PAL.GOLD2, '5': PAL.SILV1, '6': PAL.SILV2, '7': f >= 2 ? PAL.CYAN4 : PAL.RED,
    }, true);
    // Rotating dial indicator tick on f0..f2
    const dAng = (f / FRAMES) * Math.PI * 2;
    fg.line(lx + 10, ly + 7, lx + 10 + Math.round(Math.cos(dAng) * 3), ly + 7 + Math.round(Math.sin(dAng) * 3), PAL.WHITE, 1);

    // Left balancing security status badge + overhead approval check on lock!
    const badge = new PixelCanvas();
    badge.fillRect(12, 34, 16, 16, PAL.DARK1);
    badge.strokeRect(12, 34, 16, 16, f >= 2 ? PAL.CYAN3 : PAL.GOLD1, 2);
    badge.fillRect(15, 38, 10, 3, f >= 2 ? PAL.CYAN3 : PAL.GOLD2);
    badge.fillRect(15, 43, f >= 2 ? 10 : 6, 3, f >= 2 ? PAL.CYAN4 : PAL.AMBER);
    badge.outlineAll();
    bg.blit(badge);

    if (f >= 3) {
      fg.stamp(CHECK_BIG, 80, 14 - (f - 3), { '1': PAL.CYAN2, '2': PAL.CYAN4 }, true);
      drawSparkle(fg, 20, 24, PAL.CYAN4, PAL.GOLD2, f === 4);
    } else if (f === 2) {
      drawSparkle(fg, lx + 10, ly - 8, PAL.WHITE, PAL.CYAN4, true);
    }
    return { bg, fg };
  },

  istj_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Solid-outlined Patrol Flashlight Beam ending cleanly at x=104 (strictly inside x <= 108!)
    const tilt = [-5, -2, 1, 4, 2, -1][f];
    drawBeamCone(bg, 83, 39, 104, 24 + tilt, 104, 54 + tilt, PAL.DARK2, PAL.CYAN3, PAL.CYAN4, f);
    const cap = new PixelCanvas();
    cap.fillEllipse(103, 39 + tilt, 3, 14, PAL.CYAN2);
    cap.fillEllipse(102, 39 + tilt, 2, 11, PAL.CYAN4);
    cap.outlineAll();
    bg.blit(cap);

    // Held brass-steel patrol flashlight handle cleanly in right flank (x >= 76!)
    const torch = new PixelCanvas();
    torch.fillRect(76, 37, 8, 5, PAL.DARK3);
    torch.fillRect(82, 36, 4, 7, PAL.GOLD2);
    torch.fillRect(85, 37, 2, 5, PAL.WHITE);
    torch.outlineAll();
    fg.blit(torch);

    fg.stamp(CHECK_BIG, 90 + (f % 3), 33 + Math.round(tilt * 0.6), { '1': PAL.GOLD2, '2': PAL.WHITE }, true);
    if (f % 2 === 1) {
      drawSparkle(fg, 99, 27 + tilt, PAL.WHITE, PAL.GOLD2, f === 3);
    }
    // Clean grid patrol line on floor under feet (no weird gray oval!)
    const grid = new PixelCanvas();
    grid.fillRect(14, 59, 84, 3, PAL.DARK2);
    for (let gx = 16 + (f * 2); gx < 92; gx += 12) {
      grid.fillRect(gx, 59, 6, 2, PAL.CYAN3);
    }
    grid.outlineAll();
    bg.blit(grid);
    return { bg, fg };
  },

  istj_s3(f) {
    // TIER C FULL REDESIGN: Heroic Large Hexagonal Holographic Fortress Shield deploying + Center Check Seal + Defensive Shockwave!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Protective hex barrier aura framing both sides of the crow!
    if (f >= 2) {
      const aura = new PixelCanvas();
      const rad = 24 + (f - 2) * 4;
      aura.strokeEllipse(56, 38, Math.min(44, rad), Math.min(26, Math.round(rad * 0.65)), f % 2 === 0 ? PAL.CYAN3 : PAL.GOLD2, 0.25);
      aura.outlineAll();
      bg.blit(aura);
    }
    // Left matching mini hex wing-brace
    const brace = new PixelCanvas();
    brace.fillRect(12, 26, 14, 24, PAL.DARK1);
    brace.strokeRect(12, 26, 14, 24, PAL.CYAN3, 2);
    const fillH = Math.min(18, 6 + f * 3);
    brace.fillRect(15, 47 - fillH, 8, fillH, PAL.CYAN2);
    brace.outlineAll();
    bg.blit(brace);

    // Right foreground: Concentric 3-stage pointed shield growth (f0 Mini Shield -> f1 Med Shield -> f2-5 Full Aegis Shield!)
    const sx = 76, sy = 26 + (f % 2);
    const shieldPal = { '1': PAL.CYAN1, '2': PAL.GOLD2, '3': PAL.CYAN3, '4': PAL.WHITE };
    if (f === 0) {
      fg.stamp(PROPS.MINI_SHIELD, sx + 5, sy + 6, shieldPal, true);
    } else if (f === 1) {
      fg.stamp(PROPS.MED_SHIELD, sx + 3, sy + 3, shieldPal, true);
    } else {
      fg.stamp(PROPS.AEGIS_SHIELD, sx, sy, shieldPal, true);
      // Bold approval check seal right in shield center!
      fg.stamp(CHECK_BIG, sx + 7, sy + 7, { '1': PAL.GOLD2, '2': PAL.WHITE }, true);
    }
    if (f >= 3) {
      drawSparkle(fg, sx + 10, sy - 4, PAL.WHITE, PAL.CYAN4, true);
      drawSparkle(fg, 20, 20, PAL.GOLD2, PAL.CYAN3, f === 4);
    }
    return { bg, fg };
  },

  // --- ISFJ: 호롱불 둥지 여미기 ---
  isfj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Wooden hook post on left
    const post = new PixelCanvas();
    post.line(12, 61, 12, 15, PAL.WOOD2, 3);
    post.line(12, 15, 25, 15, PAL.WOOD2, 2);
    post.line(13, 61, 13, 17, PAL.WOOD3, 1);
    post.outlineAll();
    bg.blit(post);

    // Smooth lively pendulum swing (-2 -> 0 -> +2 -> +1 -> -1 -> -2) + breathing amber halo!
    const sway = [-2, 0, 2, 1, -1, -2][f];
    const haloR = [12, 13, 14, 13, 12, 13][f];
    const halo = new PixelCanvas();
    halo.fillColorDitherEllipse(25 + sway, 27, haloR, haloR, PAL.WOOD1, PAL.GOLD1, f);
    halo.strokeCircle(25 + sway, 27, haloR, PAL.GOLD2, 1.2);
    halo.outlineAll();
    bg.blit(halo);

    // Vintage Oil Lantern with 6-frame lively flickering flame!
    const flameColors = [PAL.WHITE, PAL.GOLD2, PAL.WHITE, PAL.CREAM, PAL.GOLD2, PAL.WHITE];
    fg.stamp(PROPS.OIL_LANTERN, 19 + sway, 19 + (f % 2), {
      '1': PAL.WOOD1, '2': PAL.WOOD2, '3': PAL.ORANGE, '4': f % 2 === 0 ? PAL.GOLD2 : PAL.GOLD1, '5': PAL.GOLD2, '6': flameColors[f],
    }, true);

    // Right foreground: Heart-Marked Cozy Folded Blanket & Care Basket cleanly outside center box (x >= 77)
    const tuck = [0, -2, -3, -2, 0, -1][f];
    fg.stamp(PROPS.COMFORT_KIT, 77, 45 + tuck, {
      '1': PAL.CREAM, '2': PAL.WOOD2, '3': PAL.PINK2, '4': PAL.PEACH, '5': PAL.WHITE,
    }, true);
    if (f >= 2) {
      // Cute 7x6 outlined pink heart floating gently up from the care basket across f2..f5!
      const hy = 37 - (f - 2) * 4;
      const hx = 82 + ((f % 2) === 0 ? -1 : 1);
      drawHeart(fg, hx, hy, PAL.PINK2, PAL.WHITE, PAL.PINK1, false);
    } else {
      drawSparkle(fg, 85, 36 - f * 2, PAL.PINK3, PAL.GOLD2, f === 1);
    }
    drawSparkle(fg, 25 + sway, 9 + (f % 3), PAL.GOLD2, PAL.CREAM, f % 2 === 0);
    return { bg, fg };
  },

  isfj_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Symmetrical twin guardian hearth lanterns + warm outlined floor magic-circle ripple! (Zero Act 1 copy-paste!)
    const floor = new PixelCanvas();
    floor.fillColorDitherEllipse(56, 59, 43, 4, PAL.WOOD1, PAL.GOLD1, f);
    floor.strokeEllipse(56, 59, 43, 4, PAL.GOLD2, 0.45);
    floor.strokeEllipse(56, 59, 30 + (f % 3) * 3, 3, PAL.PEACH, 0.45);
    floor.outlineAll();
    bg.blit(floor);

    const bob = (f % 2 === 0) ? 0 : -2;
    const lanPal = {
      '1': PAL.WOOD1, '2': PAL.WOOD2, '3': PAL.ORANGE, '4': PAL.GOLD1, '5': PAL.GOLD2, '6': f % 2 === 0 ? PAL.WHITE : PAL.CREAM,
    };
    fg.stamp(PROPS.OIL_LANTERN, 13, 32 + bob, lanPal, true);
    fg.stamp(PROPS.OIL_LANTERN, 86, 32 - bob, lanPal, true);
    // Overhead breathing heart pulsing cleanly ABOVE y=16 safe zone!
    drawHeart(fg, f % 2 === 0 ? 50 : 52, 4 + (f % 2), PAL.PEACH, PAL.WHITE, PAL.ORANGE, f % 2 === 0);
    drawSparkle(fg, 20, 22 - (f % 3) * 2, PAL.GOLD2, PAL.CREAM, f % 2 === 1);
    drawSparkle(fg, 92, 22 - ((f + 1) % 3) * 2, PAL.GOLD2, PAL.CREAM, f % 2 === 0);
    return { bg, fg };
  },

  isfj_s3(f) {
    // 6-frame breathing hearth sanctuary dome + progressive warm lantern motes traveling along arch!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const dome = new PixelCanvas();
    const breathe = [0, 1, 2, 1, 0, -1][f];
    const archPts = [];
    for (let i = 0; i <= 14; i++) {
      const a = Math.PI + (i / 14) * Math.PI;
      archPts.push([56 + Math.round(Math.cos(a) * (41 + breathe)), 56 + Math.round(Math.sin(a) * (41 + breathe))]);
    }
    for (let i = 0; i < archPts.length - 1; i++) {
      const lit = (i === f * 2 || i === f * 2 + 1 || i === f * 2 + 2);
      dome.line(archPts[i][0], archPts[i][1], archPts[i + 1][0], archPts[i + 1][1], lit ? PAL.GOLD2 : PAL.PEACH, 4);
      dome.line(archPts[i][0], archPts[i][1], archPts[i + 1][0], archPts[i + 1][1], lit ? PAL.WHITE : PAL.CREAM, 2);
    }
    // Soft hearth glow & breathing stitched floor cushion mat
    dome.fillColorDitherEllipse(56, 42, 22 + breathe, 16 + breathe, PAL.WOOD1, PAL.AMBER, f);
    dome.fillEllipse(56, 59, 37 + breathe, 5, PAL.WOOD2);
    dome.fillEllipse(56, 58, 31 + breathe, 4, PAL.PEACH);
    dome.fillEllipse(56, 58, 22, 2, PAL.CREAM);
    dome.outlineAll();
    bg.blit(dome);

    fg.stamp(PROPS.TEACUP, 78, 48, {
      '1': PAL.WHITE, '2': PAL.AMBER, '3': PAL.ORANGE, '4': PAL.CREAM, '5': PAL.PINK2,
    }, true);
    const sShift = (f % 3);
    drawRibbonArc(fg, [[82, 46], [84 - (f % 2), 40 - sShift], [81 + (f % 2), 34 - sShift]], PAL.WHITE, PAL.CREAM, 2);
    drawRibbonArc(fg, [[87, 46], [86 + (f % 2), 39 - sShift], [89 - (f % 2), 33 - sShift]], PAL.CREAM, PAL.WHITE, 2);

    drawHeart(fg, 16, 36 - (f * 2), PAL.PINK2, PAL.WHITE, PAL.PINK1, true);
    drawHeart(fg, 86, 26 - ((f + 3) % 6) * 2, PAL.GOLD2, PAL.WHITE, PAL.PEACH, false);
    drawSparkle(fg, 56, 9 + (f % 2), PAL.GOLD2, PAL.WHITE, f % 2 === 0);
    return { bg, fg };
  },

  // --- ESTJ: 마감 체크리스트 행진 ---
  estj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // 6-frame alarm anticipation -> ring burst -> echo settle backdrop in Row 0!
    const shake = [-1, 2, -2, 2, -1, 0][f];
    const vib = new PixelCanvas();
    const pulseR = [16, 22, 28, 24, 30, 19][f];
    vib.fillColorDitherEllipse(56, 36, Math.min(26, pulseR), Math.min(20, Math.round(pulseR * 0.72)), PAL.DARK1, f % 2 === 1 ? PAL.BURG1 : PAL.DARK2, f);
    vib.strokeCircle(56, 36, Math.min(27, pulseR), f === 1 || f === 3 ? PAL.RED : PAL.GOLD2, 1.5);
    const barShift = [0, 3, -3, 2, -2, 1][f];
    vib.fillRect(22 + barShift, 59, 16, 3, f % 2 === 1 ? PAL.WHITE : PAL.RED);
    vib.fillRect(74 - barShift, 59, 16, 3, PAL.GOLD2);
    vib.outlineAll();
    bg.blit(vib);

    const wx = 78 + shake, wy = 26;
    const bells = new PixelCanvas();
    bells.fillCircle(wx + 3, wy + 2, 3, PAL.GOLD2);
    bells.fillCircle(wx + 13, wy + 2, 3, PAL.GOLD2);
    bells.fillRect(wx + 7, wy - 2, 3, 4, PAL.RED);
    bells.outlineAll();
    fg.blit(bells);

    fg.stamp(PROPS.POCKET_WATCH, wx, wy, {
      '1': PAL.WHITE, '2': PAL.GOLD1, '3': PAL.GOLD2, '5': PAL.RED,
    }, true);
    const a = -Math.PI * 0.5 + (f / FRAMES) * Math.PI * 2;
    fg.line(wx + 8, wy + 8, wx + 8 + Math.round(Math.cos(a) * 5), wy + 8 + Math.round(Math.sin(a) * 5), PAL.OUTLINE, 1);

    const amp = [0, 3, 5, 2, 4, 1][f];
    drawRibbonArc(fg, [[95 + amp, 22], [100 + amp, 31], [95 + amp, 40]], PAL.RED, PAL.GOLD2, 2);
    drawRibbonArc(fg, [[26 - amp, 22], [20 - amp, 31], [26 - amp, 40]], PAL.RED, PAL.GOLD2, 2);
    drawRibbonArc(fg, [[19 - amp, 18], [12 - amp, 31], [19 - amp, 44]], PAL.GOLD2, PAL.WHITE, 2);
    return { bg, fg };
  },

  estj_s2(f) {
    // TIER C FULL REDESIGN: Crow clicking Stopwatch plunger + 3-Segment Project Progress Gauge charging 33% -> 66% -> 100% FLASH!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // 3-Segment Gold-Red Project Progress Gauge Bar anchored cleanly behind/below crow!
    const gauge = new PixelCanvas();
    gauge.fillRect(10, 51, 92, 10, PAL.DARK1);
    gauge.strokeRect(10, 51, 92, 10, f >= 4 ? PAL.WHITE : PAL.GOLD2, 2);
    const segs = Math.min(3, Math.floor(f / 2) + 1);
    const segCols = [PAL.RED, PAL.GOLD1, PAL.CYAN3];
    for (let s = 0; s < segs; s++) {
      gauge.fillRect(14 + s * 29, 54, 26, 4, f >= 4 && f % 2 === 0 ? PAL.WHITE : segCols[s]);
    }
    gauge.outlineAll();
    bg.blit(gauge);

    // Left vertical milestone counter bars matching progress!
    const leftHud = new PixelCanvas();
    leftHud.fillRect(10, 20, 18, 26, PAL.DARK1);
    leftHud.strokeRect(10, 20, 18, 26, PAL.RED, 2);
    for (let r = 0; r < segs; r++) {
      leftHud.fillRect(13, 39 - r * 7, 12, 4, segCols[r]);
    }
    leftHud.outlineAll();
    bg.blit(leftHud);

    // Right foreground: Crow pressing Stopwatch plunger (f0 up -> f1 CLICK DOWN -> f2..f5 racing hand!)
    const press = (f === 1 || f === 4) ? 2 : 0;
    const wx = 77, wy = 24 + press;
    fg.stamp(PROPS.POCKET_WATCH, wx, wy, {
      '1': f >= 4 ? PAL.GOLD2 : PAL.WHITE, '2': PAL.RED, '3': PAL.GOLD2, '5': PAL.RED,
    }, true);
    const a = -Math.PI * 0.5 + (f / FRAMES) * Math.PI * 4;
    fg.line(wx + 8, wy + 8, wx + 8 + Math.round(Math.cos(a) * 5), wy + 8 + Math.round(Math.sin(a) * 5), PAL.OUTLINE, 2);
    if (f === 1 || f >= 4) {
      drawSparkle(fg, wx + 8, wy - 4, PAL.WHITE, PAL.GOLD2, true);
    }
    return { bg, fg };
  },

  estj_s3(f) {
    // TIER C FULL REDESIGN: Executive Results Explosion! 3-Bar Rising Performance Chart + Crimson-Gold Executive Approval Stamp SLAM + Star Shockwave! (Zero clipboard!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Behind-left: 3-bar ascending Gold/Cyan/Red Performance Bar Chart shooting up across f0..f5!
    const chart = new PixelCanvas();
    const grow = Math.min(5, f);
    chart.fillRect(9, 44 - grow * 2, 7, 16 + grow * 2, PAL.RED);
    chart.fillRect(18, 37 - grow * 3, 7, 23 + grow * 3, PAL.GOLD2);
    chart.fillRect(27, 30 - grow * 3, 7, 30 + grow * 3, PAL.CYAN3);
    // Golden upward trend arrow (strictly inside y >= 5 safe margin!)
    const tipY = Math.max(6, 17 - grow * 2);
    chart.line(9, 36 - grow, 33, tipY + 2, PAL.GOLD2, 2);
    chart.fillTri(29, tipY, 37, tipY, 35, tipY + 7, PAL.WHITE);
    chart.outlineAll();
    bg.blit(chart);

    // Floor impact shockwave ring on stamp SLAM (f2..f5)!
    if (f >= 2) {
      const shock = new PixelCanvas();
      const rad = 20 + (f - 2) * 7;
      shock.strokeEllipse(56, 60, Math.min(44, rad), 3, f % 2 === 0 ? PAL.GOLD2 : PAL.RED, 0.5);
      shock.outlineAll();
      bg.blit(shock);
    }

    // Heavy Executive Approval Stamp raising f0-1 -> SLAMMING DOWN f2-3 -> triumphant hold f4-5!
    const stampY = [16, 12, 44, 46, 44, 42][f];
    fg.stamp(PROPS.APPROVAL_STAMP, 77, stampY, {
      '1': PAL.GOLD1, '2': PAL.WOOD2, '3': PAL.RED, '4': PAL.GOLD2, '5': PAL.WHITE,
    }, true);
    if (f >= 2 && f <= 4) {
      drawSparkle(fg, 76, 54, PAL.WHITE, PAL.GOLD2, true);
      drawSparkle(fg, 97, 52, PAL.GOLD2, PAL.RED, true);
    }
    if (f >= 3) {
      fg.stamp(CHECK_BIG, 52, 7 + (f % 2), { '1': PAL.GOLD2, '2': PAL.WHITE }, true);
    }
    return { bg, fg };
  },

  // --- ESFJ: 출석 체크 & 환영 준비 ---
  esfj_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Row 0 back_stage: Warm café welcome chime halo + cozy scalloped greeting mat expanding in sync with bell swing (6 distinct frames!)
    const chimeBg = new PixelCanvas();
    const haloR = [16, 19, 24, 26, 22, 18][f];
    chimeBg.fillColorDitherEllipse(56, 36, haloR, Math.round(haloR * 0.78), PAL.DARK2, f === 2 || f === 3 ? PAL.PINK1 : PAL.WOOD1, f);
    chimeBg.strokeEllipse(56, 36, haloR, Math.round(haloR * 0.78), f === 2 ? PAL.WHITE : PAL.GOLD2, 0.25);
    // Warm welcome mat beneath crow
    chimeBg.fillEllipse(56, 59, 28 + (f % 3) * 2, 3, PAL.PINK1);
    chimeBg.fillEllipse(56, 59, 21 + (f % 3), 2, PAL.CREAM);
    chimeBg.outlineAll();
    bg.blit(chimeBg);

    const swing = [-2, 0, 2, 1, -1, -2][f];
    const bx = 84 + swing, by = 24;
    fg.stamp(PROPS.BELL, bx, by, {
      '1': PAL.AMBER, '2': PAL.GOLD1, '3': PAL.GOLD2, '4': PAL.WHITE,
    }, true);
    const r = [0, 1, 3, 4, 2, 1][f];
    drawRibbonArc(fg, [[Math.min(104, bx + 14 + r), by + 1], [Math.min(106, bx + 17 + r), by + 6], [Math.min(104, bx + 14 + r), by + 11]], PAL.PINK2, PAL.WHITE, 2);
    drawRibbonArc(fg, [[Math.max(78, bx - 2 - r), by + 1], [Math.max(77, bx - 5 - r), by + 6], [Math.max(78, bx - 2 - r), by + 11]], PAL.CYAN3, PAL.GOLD2, 2);

    drawHeart(fg, 16, 26 - (f % 3) * 2, PAL.PINK2, PAL.WHITE, PAL.PINK1, f % 2 === 0);
    fg.stamp(NOTE_SINGLE, 24, 40 - ((f + 1) % 3) * 2, { '1': PAL.GOLD2, '2': PAL.WHITE }, true);
    return { bg, fg };
  },

  esfj_s2(f) {
    // Row 0 back_stage: Fluttering hospitality ribbon-arch & glowing warm gift aura (6 distinct frames!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const phase = (f / FRAMES) * Math.PI * 2;
    const archL = [], archR = [];
    for (let s = 0; s <= 5; s++) {
      const t = s / 5;
      archL.push([Math.round(14 + t * 40), Math.round(52 - Math.sin(t * Math.PI) * 28 + Math.sin(phase + s) * 2)]);
      archR.push([Math.round(58 + t * 40), Math.round(52 - Math.sin(t * Math.PI) * 28 + Math.cos(phase + s) * 2)]);
    }
    drawRibbonArc(bg, archL, PAL.PINK2, PAL.PINK3, 2);
    drawRibbonArc(bg, archR, PAL.GOLD2, PAL.WHITE, 2);
    const mat = new PixelCanvas();
    mat.fillColorDitherEllipse(56, 59, 32 + (f % 3) * 2, 3, PAL.PINK0, PAL.GOLD1, f);
    mat.strokeEllipse(56, 59, 32 + (f % 3) * 2, 3, PAL.PINK3, 0.45);
    mat.outlineAll();
    bg.blit(mat);

    const bob = [0, -3, -1, -3, 0, -2][f];
    fg.stamp(PROPS.GIFT_BOX, 77, 35 + bob, {
      '1': PAL.CREAM, '2': PAL.WOOD2, '3': PAL.PEACH, '4': PAL.PINK1, '5': PAL.PINK2,
    }, true);
    const lLift = (f % 3) * 3;
    const rLift = ((f + 2) % 3) * 3;
    drawHeart(fg, 14, 34 - lLift, PAL.PINK2, PAL.WHITE, PAL.PINK1, true);
    fg.stamp(NOTE_SINGLE, 25, 22 - rLift, { '1': PAL.CYAN3, '2': PAL.WHITE }, true);
    drawHeart(fg, 92, 22 - rLift, PAL.GOLD2, PAL.WHITE, PAL.ORANGE, false);
    fg.stamp(NOTE_DOUBLE, 80, 12 + (f % 2) * 2, { '1': PAL.PINK2, '2': PAL.PINK3 }, true);
    drawSparkle(fg, 55, 8 + (f % 2), PAL.PINK3, PAL.GOLD2, true);
    return { bg, fg };
  },

  esfj_s3(f) {
    // Lush Floral Welcome Arch with 6-frame sequential blooming wave along the vine!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const arch = new PixelCanvas();
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI + (i / 16) * Math.PI;
      pts.push([56 + Math.round(Math.cos(a) * 43), 58 + Math.round(Math.sin(a) * 47)]);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      arch.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], PAL.EMER2, 4);
      arch.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], PAL.EMER1, 2);
    }
    for (let i = 1; i < pts.length; i += 2) {
      const [fx, fy] = pts[i];
      const idx = Math.floor(i / 2);
      const isPeak = (idx % 6 === f || (idx + 3) % 6 === f);
      const blossom = isPeak ? PAL.WHITE : (((idx + f) % 3 === 0) ? PAL.GOLD2 : PAL.PINK2);
      arch.fillCircle(fx, fy, isPeak ? 4 : 3, blossom);
      arch.px(fx, fy, isPeak ? PAL.GOLD2 : PAL.WHITE);
    }
    arch.fillEllipse(56, 60, 32 + (f % 4), 4, PAL.PINK1);
    arch.fillEllipse(56, 59, 26 + (f % 3), 3, PAL.CREAM);
    arch.outlineAll();
    bg.blit(arch);

    const pop = [0, -1, -3, -2, -1, 0][f];
    const gPal = { '1': PAL.CREAM, '2': PAL.WOOD2, '3': PAL.PINK3, '4': PAL.PINK1, '5': PAL.PINK2 };
    fg.stamp(PROPS.GIFT_BOX, 11, 44 + pop, gPal, true);
    fg.stamp(PROPS.GIFT_BOX, 84, 44 + pop, { '1': PAL.CREAM, '2': PAL.WOOD2, '3': PAL.GOLD2, '4': PAL.CYAN1, '5': PAL.CYAN3 }, true);
    const rise = (f * 3) % 14;
    drawHeart(fg, 16, 30 - rise, PAL.PINK2, PAL.WHITE, PAL.PINK1, false);
    drawHeart(fg, 88, 28 - ((rise + 6) % 14), PAL.GOLD2, PAL.WHITE, PAL.ORANGE, false);
    drawSparkle(fg, 25, 18 + (f % 3), PAL.GOLD2, PAL.PINK3, true);
    drawSparkle(fg, 84, 16 + ((f + 1) % 3), PAL.PINK2, PAL.WHITE, true);
    return { bg, fg };
  },
};

// =========================================================================
// EXPLORERS (SP): ISTP · ISFP · ESTP · ESFP  (12 bespoke 6-frame acts)
// =========================================================================
export const EXPLORER_SCENES = {
  // --- ISTP: 트레이 경첩 수리공 ---
  istp_s1(f) {
    // Clean pixel-symmetric gear templates (0 deg <-> 45 deg, ZERO broken rotation outlines!) + rhythmic meshing sparks!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const odd = (f % 2) === 1;
    const hubA = [PAL.GOLD2, PAL.CYAN4, PAL.GOLD2, PAL.WHITE, PAL.GOLD2, PAL.CYAN4][f];
    const hubB = [PAL.CYAN3, PAL.GOLD2, PAL.WHITE, PAL.CYAN3, PAL.GOLD2, PAL.CYAN4][f];
    stampCleanGear(fg, 92, 29 + (f % 3 === 1 ? 1 : 0), true, odd, PAL.SILV1, PAL.WHITE, hubA);
    stampCleanGear(fg, 83, 45, false, !odd, PAL.AMBER, PAL.GOLD2, hubB);
    stampCleanGear(bg, 20, 34, true, !odd, PAL.SILV1, PAL.SILV2, hubB);
    if (f % 2 === 1) {
      drawSparkle(fg, 87, 37 - (f === 3 ? 1 : 0), PAL.WHITE, PAL.GOLD2, f === 3);
    } else {
      drawSparkle(fg, 25, 24 + (f === 2 ? 2 : 0), PAL.CYAN4, PAL.GOLD2, f === 4);
    }
    return { bg, fg };
  },

  istp_s2(f) {
    // Clean pixel-symmetric left gear + wrench held cleanly at right hand + sharp 3-prong gold/cyan welding sparks!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const odd = (f % 2) === 1;
    const lHub = [PAL.GOLD2, PAL.CYAN3, PAL.WHITE, PAL.GOLD2, PAL.CYAN4, PAL.GOLD2][f];
    stampCleanGear(bg, 20, 34, true, odd, PAL.SILV1, PAL.WHITE, lHub);

    const bolt = new PixelCanvas();
    bolt.fillRect(82, 52, 12, 8, PAL.SILV1);
    bolt.fillRect(84, 50, 8, 4, PAL.SILV2);
    bolt.fillRect(86, 51, 4, 2, PAL.WHITE);
    bolt.outlineAll();
    bg.blit(bolt);

    const strike = (f === 2 || f === 5);
    const afterglow = (f === 3 || f === 0);
    const wx = strike ? 78 : 76 + (f % 2) * 2;
    const wy = strike ? 37 : 28 + (f % 2) * 2;
    fg.stamp(PROPS.WRENCH, wx, wy, {
      '2': PAL.SILV1, '3': PAL.SILV2, '4': PAL.CYAN4,
    }, true);
    if (strike) {
      // Lightweight, razor-sharp 3-prong radial gold-cyan welding sparks!
      drawRibbonArc(fg, [[88, 49], [81, 42]], PAL.GOLD2, PAL.WHITE, 2);
      drawRibbonArc(fg, [[88, 49], [99, 41]], PAL.CYAN4, PAL.WHITE, 2);
      drawRibbonArc(fg, [[88, 49], [92, 37]], PAL.GOLD2, PAL.WHITE, 2);
      drawSparkle(fg, 88, 49, PAL.WHITE, PAL.GOLD2, true);
    } else if (afterglow) {
      drawSparkle(fg, 96, 40 - (f === 3 ? 2 : 0), PAL.GOLD2, PAL.CYAN4, false);
    }
    return { bg, fg };
  },

  istp_s3(f) {
    // TIER C FULL REDESIGN: Master Mechanic's Masterpiece Ignition! Signature Toolbox+Shades on left + Finished Cyan-Gold Hover Drone igniting & lifting off on right! (Zero Z-sleep!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Signature mechanic toolbox & shades on left floor
    const box = new PixelCanvas();
    box.fillRect(10, 48, 18, 12, PAL.DARK4);
    box.fillRect(11, 49, 16, 10, PAL.SILV1);
    box.fillRect(15, 45, 8, 3, PAL.SILV2);
    box.fillRect(17, 52, 4, 2, PAL.GOLD2);
    box.outlineAll();
    bg.blit(box);
    fg.stamp(PROPS.SHADES, 11, 41 + (f % 2), {
      '1': PAL.DARK1, '2': PAL.CYAN1, '3': PAL.CYAN3, '4': (f % 2 === 0) ? PAL.WHITE : PAL.CYAN4,
    }, true);

    // Ignition shockwave ring under lifting Hover-Drone on f2..f5!
    if (f >= 2) {
      const shock = new PixelCanvas();
      const rad = 10 + (f - 2) * 3;
      shock.strokeEllipse(87, 57, Math.min(18, rad), 3, PAL.CYAN3, 0.5);
      shock.outlineAll();
      bg.blit(shock);
    }

    // Finished Cyan-Gold Hover-Drone Gadget on right: f0-1 spin-up -> f2 IGNITION -> f3-5 hovering with roaring cyan afterburners!
    const dy = [38, 36, 30, 22, 18, 21][f];
    const rotorCol = (f % 2 === 0) ? PAL.CYAN4 : PAL.WHITE;
    fg.stamp(PROPS.HOVER_DRONE, 77, dy, {
      '1': PAL.DARK2, '2': PAL.SILV1, '3': PAL.SILV2, '4': rotorCol,
      '5': PAL.CYAN2, '6': PAL.CYAN3, '7': f >= 2 ? PAL.WHITE : PAL.GOLD2,
    }, true);
    if (f >= 2) {
      // Solid outlined cyan-white twin jet afterburner flames!
      const jets = new PixelCanvas();
      const fLen = 8 + (f % 3) * 3;
      for (const jx of [82, 92]) {
        jets.fillTri(jx - 2, dy + 10, jx + 2, dy + 10, jx, Math.min(58, dy + 10 + fLen), PAL.CYAN3);
        jets.fillTri(jx - 1, dy + 10, jx + 1, dy + 10, jx, Math.min(55, dy + 10 + Math.floor(fLen * 0.6)), PAL.WHITE);
      }
      jets.outlineAll();
      bg.blit(jets);
    } else {
      drawSparkle(fg, 87, dy - 3, PAL.GOLD2, PAL.WHITE, f === 1);
    }
    return { bg, fg };
  },

  // --- ISFP: 네온 옥상 스케치 ---
  isfp_s1(f) {
    // Row 0 back_stage: Studio backdrop canvas progressively painted with vivid aurora strokes matching brush arc (6 distinct frames!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const canvas = new PixelCanvas();
    canvas.fillRect(22, 10, 68, 44, PAL.DARK1);
    canvas.strokeRect(22, 10, 68, 44, PAL.WOOD2, 2);
    canvas.strokeRect(24, 12, 64, 40, PAL.CREAM, 1);
    const strokes = [
      [28, 42, 46, 30, PAL.PINK2],
      [34, 46, 58, 26, PAL.PURP2],
      [44, 44, 70, 22, PAL.CYAN3],
      [54, 40, 80, 20, PAL.GOLD2],
      [28, 26, 52, 18, PAL.ROSE],
      [60, 44, 82, 34, PAL.CYAN4],
    ];
    for (let si = 0; si <= f; si++) {
      const [x0, y0, x1, y1, col] = strokes[si];
      canvas.line(x0, y0, x1, y1, col, 3);
      canvas.line(x0, y0 - 1, x1, y1 - 1, PAL.WHITE, 1);
    }
    canvas.outlineAll();
    bg.blit(canvas);

    fg.stamp(PROPS.PALETTE, 10, 34 + (f % 2), {
      '1': PAL.CREAM, '2': PAL.WOOD2, '3': PAL.PINK2, '4': PAL.CYAN3, '5': PAL.GOLD2, '6': PAL.PURP1,
    }, true);
    if (f % 2 === 0) drawSparkle(fg, 18, 34, PAL.WHITE, PAL.PINK2, false);

    const sw = Math.round(Math.sin((f / FRAMES) * Math.PI * 2) * 4);
    const brush = new PixelCanvas();
    brush.line(77, 45, 89 + sw, 28, PAL.WOOD3, 3);
    brush.line(89 + sw, 28, 93 + sw, 23, PAL.SILV2, 2);
    const tipCol = [PAL.PINK2, PAL.CYAN3, PAL.GOLD2][f % 3];
    brush.fillCircle(95 + sw, 20, 3, tipCol);
    brush.px(96 + sw, 19, PAL.WHITE);
    const maxS = 6 + f * 3;
    for (let s = 0; s < maxS; s++) {
      const rx = 79 + Math.round(s * 1.1);
      const ry = 22 + Math.round(Math.sin(s * 0.45) * 6);
      const col = s < 7 ? PAL.PINK2 : (s < 14 ? PAL.CYAN3 : PAL.GOLD2);
      brush.fillRect(rx, ry, 3, 2, col);
    }
    brush.outlineAll();
    fg.blit(brush);
    return { bg, fg };
  },

  isfp_s2(f) {
    // Row 0 back_stage: Live sunset sky horizon ribbon blooming behind crow in sync with easel painting (6 distinct frames!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const skyBg = new PixelCanvas();
    skyBg.fillColorDitherEllipse(56, 38, 30, 22, PAL.DARK1, f >= 2 ? PAL.PINK0 : PAL.DARK2, f);
    if (f >= 1) skyBg.fillColorDitherEllipse(56, 44, 26, 12, PAL.PINK1, PAL.ORANGE, f);
    if (f >= 3) {
      const sunY = 30 - (f - 3) * 2;
      skyBg.fillCircle(56, sunY, 8 + (f - 3), PAL.GOLD2);
      skyBg.fillCircle(56, sunY, 4, PAL.WHITE);
    }
    skyBg.strokeEllipse(56, 38, 30, 22, f >= 4 ? PAL.GOLD2 : PAL.PINK2, 0.2);
    skyBg.outlineAll();
    bg.blit(skyBg);

    const ex = 78, ey = 32;
    fg.stamp(PROPS.EASEL_FRAME, ex, ey, {
      '1': PAL.WOOD3, '2': PAL.WOOD1, '3': PAL.CREAM,
    }, true);
    fg.fillRect(ex + 4, ey + 4, 18, 12, PAL.DARK2);
    if (f >= 1) fg.fillRect(ex + 4, ey + 8, 18, 8, PAL.PINK1);
    if (f >= 2) fg.fillRect(ex + 4, ey + 11, 18, 5, PAL.ORANGE);
    if (f >= 3) {
      fg.fillCircle(ex + 13, ey + 10, 3, PAL.GOLD2);
      fg.px(ex + 13, ey + 9, PAL.WHITE);
    }
    if (f >= 4) {
      fg.fillRect(ex + 4, ey + 12, 5, 4, PAL.OUTLINE);
      fg.fillRect(ex + 10, ey + 11, 4, 5, PAL.OUTLINE);
      fg.fillRect(ex + 15, ey + 12, 7, 4, PAL.OUTLINE);
    }
    if (f >= 5) {
      fg.px(ex + 6, ey + 13, PAL.CYAN3);
      fg.px(ex + 11, ey + 12, PAL.PINK2);
      fg.px(ex + 17, ey + 13, PAL.GOLD2);
      fg.px(ex + 7, ey + 6, PAL.WHITE);
      fg.px(ex + 18, ey + 6, PAL.CYAN4);
    }
    fg.stamp(PROPS.PALETTE, 10, 38 + (f % 2), {
      '1': PAL.CREAM, '2': PAL.WOOD2, '3': PAL.PINK2, '4': PAL.CYAN3, '5': PAL.GOLD2, '6': PAL.PURP1,
    }, true);
    if (f === 1 || f === 3) drawSparkle(fg, 19, 39, PAL.WHITE, PAL.GOLD2, false);
    if (f === 5) drawSparkle(fg, ex + 13, ey - 3, PAL.GOLD2, PAL.PINK2, true);
    return { bg, fg };
  },

  isfp_s3(f) {
    // TIER C FULL REDESIGN: Master Painter's Neon Aurora Oil-Paint Wave Finale! (Zero music notes / 1px waves!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // 3 Sweeping thick layered Neon Oil-Paint Waves (Magenta -> Cyan -> Gold) swirling behind crow across 6 frames!
    const phase = (f / FRAMES) * Math.PI * 2;
    const waves = [
      [PAL.PINK2, PAL.PINK3, 24, 0],
      [PAL.CYAN3, PAL.CYAN4, 34, 1.3],
      [PAL.GOLD2, PAL.WHITE, 44, 2.6],
    ];
    for (const [cMain, cHi, baseY, off] of waves) {
      const pts = [];
      for (let s = 0; s <= 10; s++) {
        const x = 9 + s * 9;
        const y = Math.max(8, Math.min(56, baseY + Math.round(Math.sin(s * 0.65 + phase + off) * 9)));
        pts.push([x, y]);
      }
      drawRibbonArc(bg, pts, cMain, cHi, 4);
    }

    // Master Paintbrush cleanly in right flank (x >= 77) sweeping bold starlight droplets!
    const sw = Math.round(Math.sin(phase) * 4);
    const brush = new PixelCanvas();
    brush.line(77, 44, 91 + sw, 22, PAL.WOOD3, 3);
    brush.line(91 + sw, 22, 95 + sw, 17, PAL.SILV2, 2);
    brush.fillCircle(97 + sw, 14, 4, [PAL.PINK2, PAL.CYAN3, PAL.GOLD2][f % 3]);
    brush.px(97 + sw, 13, PAL.WHITE);
    brush.outlineAll();
    fg.blit(brush);

    // Chunky outlined Starlight Paint Droplets bursting from brush arc!
    drawSparkle(fg, 18 + (f % 3) * 3, 18 + (f % 2) * 4, PAL.PINK2, PAL.WHITE, true);
    drawSparkle(fg, 94, 38 - (f % 3) * 3, PAL.CYAN4, PAL.GOLD2, true);
    drawSparkle(fg, 54, 8 + (f % 2), PAL.GOLD2, PAL.PINK3, f % 2 === 0);
    return { bg, fg };
  },

  // --- ESTP: 커서 파쿠르 레이싱 ---
  estp_s1(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const turbo = new PixelCanvas();
    const flameLen = [16, 22, 26, 23, 19, 25][f];
    const tipX = Math.max(6, 36 - flameLen);
    turbo.fillTri(36, 40, 36, 56, tipX, 48 + (f % 2), PAL.ORANGE);
    turbo.fillTri(36, 43, 36, 53, tipX + 5, 45 - (f % 2), PAL.RED);
    turbo.fillTri(36, 45, 36, 54, tipX + 6, 49, PAL.GOLD2);
    turbo.fillTri(36, 47, 36, 51, tipX + 11, 49, PAL.WHITE);
    turbo.outlineAll();
    bg.blit(turbo);

    const sShift = (f * 4) % 16;
    drawRibbonArc(bg, [[7 + sShift, 20], [24 + sShift, 20]], PAL.CYAN3, PAL.WHITE, 2);
    drawRibbonArc(bg, [[76 + (sShift % 9), 24], [96 + (sShift % 9), 24]], PAL.GOLD2, PAL.WHITE, 2);
    drawRibbonArc(bg, [[78, 40], [103, 40]], PAL.ORANGE, PAL.GOLD2, 2);

    // Row 1 front_props: 6-frame kicking skid dust plumes + forward nitro sparks (zero static dust!)
    const skid = new PixelCanvas();
    const drift = f * 2;
    skid.fillCircle(Math.max(12, 30 - drift), 58 - (f % 2), 4 + (f === 2 ? 1 : 0), f % 2 === 0 ? PAL.GOLD2 : PAL.ORANGE);
    skid.fillCircle(Math.max(8, 22 - Math.floor(drift * 0.8)), 59 - (f % 3), 3, PAL.CREAM);
    if (f >= 2) {
      skid.fillCircle(Math.max(14, 34 - drift), 54 - (f - 2), 3, PAL.WHITE);
    }
    skid.outlineAll();
    fg.blit(skid);
    // Forward racing speed spark
    drawSparkle(fg, 80 + f * 3, 48 - (f % 3) * 4, PAL.GOLD2, PAL.WHITE, f === 2 || f === 5);
    return { bg, fg };
  },

  estp_s2(f) {
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // 6-frame progressive launch ring & animated neon pulse traveling across the parabolic vault ribbons!
    const rings = new PixelCanvas();
    const rExpand = [0, 4, 8, 11, 14, 6][f];
    rings.strokeEllipse(56, 60, 18 + rExpand, 3, f >= 2 && f <= 4 ? PAL.CYAN4 : PAL.CYAN3, 0.48);
    rings.strokeEllipse(56, 55 - Math.min(4, f), 12 + Math.floor(rExpand * 0.7), 2, PAL.GOLD2, 0.48);
    rings.outlineAll();
    bg.blit(rings);

    const leftArc = [], rightArc = [];
    const shiftY = [2, 0, -2, -1, 1, 0][f];
    for (let t = 0; t <= 10; t++) {
      const u = (t / 10) * 0.72 - 1.0;
      leftArc.push([Math.round(56 + u * 44), Math.max(8, Math.round(14 + shiftY + u * u * 44))]);
      const uR = 0.28 + (t / 10) * 0.72;
      rightArc.push([Math.round(56 + uR * 44), Math.max(8, Math.round(14 + shiftY + uR * uR * 44))]);
    }
    drawRibbonArc(bg, leftArc, f < 3 ? PAL.ORANGE : PAL.GOLD1, PAL.GOLD2, 3);
    drawRibbonArc(bg, rightArc, f >= 3 ? PAL.CYAN4 : PAL.CYAN3, PAL.WHITE, 3);
    const cometX = 14 + Math.round((f / 5) * 84);
    const cu = (cometX - 56) / 44;
    const cometY = Math.max(6, Math.round(10 + cu * cu * 44));
    drawSparkle(fg, cometX, cometY, PAL.WHITE, PAL.GOLD2, true);
    drawSparkle(fg, 18, 22 + (f % 3) * 2, PAL.GOLD2, PAL.ORANGE, false);
    drawSparkle(fg, 94, 22 + ((f + 1) % 3) * 2, PAL.CYAN4, PAL.GOLD2, false);
    return { bg, fg };
  },

  estp_s3(f) {
    // TIER C FULL REDESIGN: Extreme Adrenaline Hoverboard Sonic-Boom Finale! (0% overlap with ENTP s2!)
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    // Giant expanding Sonic-Boom Ring behind crow on f2..f5!
    const boom = new PixelCanvas();
    const bRad = 18 + (f % 4) * 6;
    boom.strokeCircle(56, 38, Math.min(28, bRad), f % 2 === 0 ? PAL.CYAN4 : PAL.GOLD2, 2.2);
    boom.outlineAll();
    bg.blit(boom);

    // Roaring Orange-Cyan curved flame drift arcs sweeping left & right!
    const shift = (f % 3) * 2;
    drawRibbonArc(bg, [[10, 48 - shift], [22, 40 - shift], [36, 46]], PAL.ORANGE, PAL.GOLD2, 3);
    drawRibbonArc(bg, [[12, 34 + shift], [24, 26 + shift], [38, 32]], PAL.CYAN3, PAL.WHITE, 2);
    drawRibbonArc(bg, [[76, 46], [90, 40 - shift], [102, 48 - shift]], PAL.CYAN3, PAL.CYAN4, 3);
    drawRibbonArc(bg, [[74, 32], [88, 26 + shift], [100, 34 + shift]], PAL.GOLD2, PAL.WHITE, 2);

    // Neon Cyan-Orange Turbo Hoverboard Deck riding cleanly under crow's feet (y >= 54, ZERO torso/face overlap!)
    const hBob = [0, -1, -1, -1, 0, -1][f];
    fg.stamp(PROPS.HOVERBOARD, 39, 55 + hBob, {
      '1': PAL.DARK2, '2': PAL.OUTLINE, '3': PAL.CYAN3, '4': PAL.ORANGE, '5': f % 2 === 0 ? PAL.GOLD2 : PAL.WHITE,
    }, true);
    drawSparkle(fg, 16, 20 + (f % 3) * 2, PAL.GOLD2, PAL.ORANGE, true);
    drawSparkle(fg, 96, 20 + ((f + 1) % 3) * 2, PAL.CYAN4, PAL.WHITE, true);
    return { bg, fg };
  },

  // --- ESFP: 작업표시줄 버스킹 라이브 ---
  esfp_s1(f) {
    // TIER A POLISH: Disco mirrorball lowered to y=4 safe margin + solid-framed dual neon spotlights readable on light & dark!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const colA = [PAL.PINK2, PAL.CYAN3, PAL.GOLD2][f % 3];
    const colB = [PAL.CYAN3, PAL.GOLD2, PAL.PINK2][f % 3];
    const sway = Math.round(Math.sin((f / FRAMES) * Math.PI * 2) * 12);
    drawBeamCone(bg, 56, 15, 16 + sway, 60, 38 + sway, 60, PAL.DARK2, colA, colA, f);
    drawBeamCone(bg, 56, 15, 74 - sway, 60, 96 - sway, 60, PAL.DARK2, colB, colB, f + 1);

    const floorRing = new PixelCanvas();
    floorRing.strokeEllipse(56, 60, 38, 3, colA, 0.5);
    floorRing.outlineAll();
    bg.blit(floorRing);

    const facetCycle = [
      { '1': PAL.SILV2, '2': PAL.PINK2, '3': PAL.CYAN3, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.CYAN3, '3': PAL.GOLD2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.GOLD2, '3': PAL.PINK2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.PURP2, '3': PAL.CYAN4, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.PINK3, '3': PAL.GOLD2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.CYAN4, '3': PAL.PINK2, '4': PAL.WHITE, '5': PAL.SILV1 },
    ][f];
    const ballDx = [0, 1, 0, -1, 0, 1][f];
    fg.stamp(PROPS.DISCO_BALL, 49 + ballDx, 4, facetCycle, true);
    drawSparkle(fg, 20 + f * 2, [26, 20, 14, 18, 24, 29][f], PAL.PINK2, PAL.WHITE, f % 2 === 0);
    drawSparkle(fg, 92 - f * 2, [16, 22, 28, 24, 18, 14][f], PAL.CYAN3, PAL.GOLD2, f % 2 === 1);
    return { bg, fg };
  },

  esfp_s2(f) {
    // Full 6-frame equalizer + 6-frame bouncing music notes & sparkling disco mirrorball!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const eq = new PixelCanvas();
    const heights = [
      [12, 20, 10, 16, 18, 12, 22, 10],
      [18, 12, 22, 10, 12, 20, 14, 18],
      [10, 24, 14, 18, 22, 10, 16, 20],
      [20, 14, 18, 12, 14, 24, 12, 14],
      [14, 18, 24, 16, 10, 16, 22, 12],
      [22, 10, 12, 20, 18, 14, 10, 22],
    ][f];
    const xs = [6, 14, 22, 30, 74, 82, 90, 98];
    const barCols = [PAL.PINK2, PAL.CYAN3, PAL.GOLD2, PAL.PURP2, PAL.CYAN3, PAL.PINK2, PAL.GOLD2, PAL.PURP2];
    for (let i = 0; i < 8; i++) {
      const h = heights[i];
      const bx = xs[i];
      eq.fillRect(bx, 61 - h, 6, h, barCols[i]);
      eq.fillRect(bx, 61 - h, 6, 2, PAL.WHITE);
    }
    eq.fillRect(6, 60, 98, 2, PAL.CYAN3);
    eq.outlineAll();
    bg.blit(eq);

    const facetCycle = [
      { '1': PAL.SILV2, '2': PAL.PINK2, '3': PAL.CYAN3, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.GOLD2, '3': PAL.PINK2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.CYAN3, '3': PAL.PURP2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.PINK3, '3': PAL.GOLD2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.CYAN4, '3': PAL.PINK2, '4': PAL.WHITE, '5': PAL.SILV1 },
      { '1': PAL.SILV2, '2': PAL.GOLD2, '3': PAL.CYAN3, '4': PAL.WHITE, '5': PAL.SILV1 },
    ][f];
    fg.stamp(PROPS.DISCO_BALL, 49, 4, facetCycle, true);
    const nWaveL = [18, 14, 11, 13, 17, 20][f];
    const nWaveR = [12, 16, 20, 18, 14, 11][f];
    fg.stamp(NOTE_SINGLE, 82 + (f % 3), nWaveR, { '1': PAL.PINK2, '2': PAL.WHITE }, true);
    fg.stamp(NOTE_SINGLE, 16 + ((f + 1) % 3), nWaveL, { '1': PAL.CYAN3, '2': PAL.GOLD2 }, true);
    drawSparkle(fg, 32 + (f % 3) * 2, 8 + (f % 2) * 3, PAL.GOLD2, PAL.WHITE, f % 2 === 0);
    return { bg, fg };
  },

  esfp_s3(f) {
    // TIER A FINALE POLISH: Overhead Lighting Truss Bar at y=4 + Solid-framed Encore Spotlight + Mic snug at crow's hand (x=70)!
    const bg = new PixelCanvas();
    const fg = new PixelCanvas();
    const col = [PAL.PINK2, PAL.GOLD2, PAL.CYAN3][f % 3];
    // Solid-framed triangular encore spotlight beam starting cleanly from overhead truss bar (y=8)!
    drawBeamCone(bg, 56, 8, 18, 60, 94, 60, PAL.DARK2, col, col, f);

    // Overhead Stage Lighting Truss Bar at y=4 (safe margin!)
    const truss = new PixelCanvas();
    truss.fillRect(36, 4, 40, 4, PAL.DARK3);
    truss.fillRect(38, 5, 36, 2, PAL.SILV2);
    truss.fillRect(42, 7, 6, 3, PAL.PINK2);
    truss.fillRect(53, 7, 6, 3, PAL.WHITE);
    truss.fillRect(64, 7, 6, 3, PAL.CYAN3);
    truss.outlineAll();
    bg.blit(truss);

    const ring = new PixelCanvas();
    ring.strokeEllipse(56, 60, 42, 3, PAL.GOLD2, 0.5);
    ring.outlineAll();
    bg.blit(ring);

    // Stage mic cleanly in right flank (x=77, ZERO face/wing overlap!)
    fg.stamp(PROPS.STAGE_MIC, 77, 35 + (f % 2) * 2, {
      '1': PAL.DARK3, '2': PAL.SILV2, '3': PAL.PINK2, '4': PAL.WHITE, '5': PAL.GOLD2, '6': PAL.CYAN3,
    }, true);
    const bounce = (f % 2 === 0) ? -2 : 2;
    fg.stamp(NOTE_DOUBLE, 87, 13 + bounce, { '1': PAL.PINK2, '2': PAL.GOLD2 }, true);
    fg.stamp(NOTE_DOUBLE, 10, 17 - bounce, { '1': PAL.CYAN3, '2': PAL.WHITE }, true);
    drawSparkle(fg, 22, 42 + (f % 3), PAL.GOLD2, PAL.PINK2, true);
    drawSparkle(fg, 96, 40 - (f % 3), PAL.CYAN4, PAL.GOLD2, true);
    return { bg, fg };
  },
};
