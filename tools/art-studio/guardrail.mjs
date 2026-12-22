import { mapToPalette, thresholdAlpha } from '../lib/pixelgrid.mjs';

export const ANCHOR_MARKER_COLORS = {
  head: [255, 0, 255],   // #ff00ff magenta
  neck: [0, 255, 255],   // #00ffff cyan
  feet: [0, 255, 0],     // #00ff00 green
  hold: [255, 255, 0],   // #ffff00 yellow
};

function rgbHex(r, g, b) {
  return ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

function buildPaletteSet(palette) {
  return new Set((palette ?? []).map((h) => String(h).replace(/^#/, '').trim().toLowerCase()));
}

export function inspectImagePixels(img, palette = [], options = {}) {
  const { margin = 0, expectBottomBaseline = false } = options;
  const palSet = buildPaletteSet(palette);
  const { width, height, data } = img;

  let opaqueCount = 0;
  let semiAlphaCount = 0;
  const offPaletteMap = new Map();
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let marginViolations = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const a = data[at + 3];
      if (a === 0) continue;
      if (a < 255) semiAlphaCount++;
      opaqueCount++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (margin > 0 && (x < margin || y < margin || x >= width - margin || y >= height - margin)) {
        marginViolations++;
      }
      if (palSet.size > 0) {
        const hex = rgbHex(data[at], data[at + 1], data[at + 2]);
        if (!palSet.has(hex)) {
          offPaletteMap.set(hex, (offPaletteMap.get(hex) ?? 0) + 1);
        }
      }
    }
  }

  const offPaletteColors = [...offPaletteMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex, count]) => ({ hex: `#${hex}`, count }));

  const bounds = maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, maxY } : null;
  const baselineFloating = expectBottomBaseline && bounds !== null && bounds.maxY < height - 1;

  return {
    width,
    height,
    opaqueCount,
    semiAlphaCount,
    offPaletteCount: offPaletteColors.reduce((s, c) => s + c.count, 0),
    offPaletteColors: offPaletteColors.slice(0, 12),
    offPaletteUnique: offPaletteColors.length,
    marginViolations,
    bounds,
    baselineFloating,
  };
}

export function diffImages(beforeImg, afterImg) {
  if (!beforeImg || !afterImg) return null;
  if (beforeImg.width !== afterImg.width || beforeImg.height !== afterImg.height) {
    return { sizeMismatch: true, changedPixels: -1, diffRatio: 1 };
  }
  const total = beforeImg.width * beforeImg.height;
  let changed = 0;
  for (let i = 0; i < beforeImg.data.length; i += 4) {
    if (
      beforeImg.data[i] !== afterImg.data[i] ||
      beforeImg.data[i + 1] !== afterImg.data[i + 1] ||
      beforeImg.data[i + 2] !== afterImg.data[i + 2] ||
      beforeImg.data[i + 3] !== afterImg.data[i + 3]
    ) {
      changed++;
    }
  }
  return {
    sizeMismatch: false,
    changedPixels: changed,
    totalPixels: total,
    diffRatio: total > 0 ? Math.round((changed / total) * 10000) / 10000 : 0,
  };
}

export function autoFixImage(img, palette = [], { fixAlpha = false, fixPalette = false } = {}) {
  let cur = img;
  if (fixAlpha) {
    cur = thresholdAlpha(cur, 128);
  }
  if (fixPalette && palette.length > 0) {
    cur = mapToPalette(cur, palette.map((h) => String(h).replace(/^#/, '').toLowerCase()));
  }
  return cur;
}

export function extractAnchorsFromImage(img) {
  const found = {};
  const { width, height, data } = img;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (data[at + 3] < 128) continue;
      const r = data[at];
      const g = data[at + 1];
      const b = data[at + 2];
      for (const [key, [mr, mg, mb]] of Object.entries(ANCHOR_MARKER_COLORS)) {
        if (Math.abs(r - mr) <= 12 && Math.abs(g - mg) <= 12 && Math.abs(b - mb) <= 12) {
          found[key] = { x, y };
        }
      }
    }
  }
  return found;
}

export function validateAsepriteContract(slot, ase, palette = [], { extractedImages = [], baselineImages = [] } = {}) {
  const rejects = [];
  const warnings = [];

  // HARD REJECT 1: Canvas size must strictly match slot canvas contract
  if (ase.width !== slot.canvas.width || ase.height !== slot.canvas.height) {
    rejects.push({
      code: 'CANVAS_SIZE',
      message: `캔버스 크기 불일치: 기대 ${slot.canvas.width}x${slot.canvas.height}, 실제 ${ase.width}x${ase.height}`,
    });
  }

  // HARD REJECT 2: Frame count must match slot frame contract
  const expectedFrames = slot.expectedFrames ?? 1;
  if (ase.frames.length !== expectedFrames) {
    rejects.push({
      code: 'FRAME_COUNT',
      message: `프레임 수 불일치: 기대 ${expectedFrames}프레임, 실제 ${ase.frames.length}프레임`,
    });
  }

  // HARD REJECT 3: Required layers must exist (case-insensitive)
  const layerNames = new Set(ase.layers.filter((l) => l.type === 0).map((l) => l.name.toLowerCase()));
  for (const reqLayer of slot.requiredLayers ?? []) {
    if (!layerNames.has(reqLayer.toLowerCase())) {
      rejects.push({
        code: 'MISSING_LAYER',
        message: `필수 레이어 누락: "${reqLayer}" 레이어가 필요합니다(현재: ${[...layerNames].join(', ') || '없음'})`,
      });
    }
  }

  // HARD REJECT 4: Required tags if defined
  if (slot.requiredTags?.length) {
    const tagNames = new Set(ase.tags.map((t) => t.name.toLowerCase()));
    for (const reqTag of slot.requiredTags) {
      if (!tagNames.has(reqTag.toLowerCase())) {
        rejects.push({
          code: 'MISSING_TAG',
          message: `필수 애니메이션 태그 누락: "${reqTag}" 태그가 필요합니다`,
        });
      }
    }
  }

  // Pixel inspection on extracted images (Soft warnings + empty check)
  let totalSemiAlpha = 0;
  let totalOffPalette = 0;
  let totalMargin = 0;
  const allOffColors = new Map();
  let emptyFrames = 0;
  let floatingFrames = 0;
  const diffs = [];

  extractedImages.forEach((entry, idx) => {
    const stat = inspectImagePixels(entry.image, palette, {
      margin: slot.safeMargin ?? 0,
      expectBottomBaseline: Boolean(slot.bottomBaseline),
    });
    if (stat.opaqueCount === 0 && !entry.allowEmpty) emptyFrames++;
    totalSemiAlpha += stat.semiAlphaCount;
    totalOffPalette += stat.offPaletteCount;
    totalMargin += stat.marginViolations;
    if (stat.baselineFloating) floatingFrames++;
    for (const c of stat.offPaletteColors) {
      allOffColors.set(c.hex, (allOffColors.get(c.hex) ?? 0) + c.count);
    }
    if (baselineImages[idx]) {
      diffs.push(diffImages(baselineImages[idx], entry.image));
    }
  });

  if (extractedImages.length > 0 && emptyFrames === extractedImages.length) {
    rejects.push({
      code: 'EMPTY_CANVAS',
      message: '편집 레이어에 그려진 픽셀이 하나도 없습니다(_ 접두어 가이드 레이어는 제외됩니다)',
    });
  }

  if (totalSemiAlpha > 0) {
    warnings.push({
      code: 'SEMI_ALPHA',
      fixable: true,
      count: totalSemiAlpha,
      message: `반투명 알파 픽셀 ${totalSemiAlpha}개 감지 (픽셀 아트 가장자리 번짐 주의 — 원클릭 알파 정리 가능)`,
    });
  }

  if (totalOffPalette > 0 && palette.length > 0) {
    const top = [...allOffColors.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([hex]) => hex);
    warnings.push({
      code: 'OFF_PALETTE',
      fixable: true,
      count: totalOffPalette,
      colors: top,
      message: `잠금 팔레트(${palette.length}색) 외 색상 ${allOffColors.size}종(${totalOffPalette}px) 사용: ${top.join(', ')} — 원클릭 팔레트 스냅 가능`,
    });
  }

  if (totalMargin > 0) {
    warnings.push({
      code: 'MARGIN_CLIP',
      fixable: false,
      count: totalMargin,
      message: `가장자리 ${slot.safeMargin}px 안전 여백 침범 픽셀 ${totalMargin}개 감지`,
    });
  }

  if (floatingFrames > 0) {
    warnings.push({
      code: 'BASELINE_FLOAT',
      fixable: false,
      count: floatingFrames,
      message: `하단 발끝 기준선(y=${slot.canvas.height - 1})에 닿지 않고 떠 있는 프레임 ${floatingFrames}개 감지`,
    });
  }

  return {
    ok: rejects.length === 0,
    rejects,
    warnings,
    metrics: {
      canvas: `${ase.width}x${ase.height}`,
      frames: ase.frames.length,
      layers: ase.layers.map((l) => l.name),
      tags: ase.tags.map((t) => `${t.name}(${t.from}-${t.to})`),
      semiAlphaPixels: totalSemiAlpha,
      offPalettePixels: totalOffPalette,
      marginViolations: totalMargin,
      diffs,
    },
  };
}

export function validateSinglePngContract(slot, img, palette = [], { expectedWidth, expectedHeight, beforeImg = null } = {}) {
  const rejects = [];
  const warnings = [];
  const w = expectedWidth ?? slot.canvas.width;
  const h = expectedHeight ?? slot.canvas.height;

  if (img.width !== w || img.height !== h) {
    rejects.push({
      code: 'CANVAS_SIZE',
      message: `PNG 크기 불일치: 기대 ${w}x${h}, 실제 ${img.width}x${img.height}`,
    });
  }

  const stat = inspectImagePixels(img, palette, {
    margin: slot.safeMargin ?? 0,
    expectBottomBaseline: Boolean(slot.bottomBaseline),
  });

  if (stat.opaqueCount === 0) {
    rejects.push({ code: 'EMPTY_CANVAS', message: '투명한 빈 이미지입니다' });
  }
  if (stat.semiAlphaCount > 0) {
    warnings.push({
      code: 'SEMI_ALPHA',
      fixable: true,
      count: stat.semiAlphaCount,
      message: `반투명 알파 픽셀 ${stat.semiAlphaCount}개 감지 — 원클릭 알파 정리 가능`,
    });
  }
  if (stat.offPaletteCount > 0 && palette.length > 0) {
    warnings.push({
      code: 'OFF_PALETTE',
      fixable: true,
      count: stat.offPaletteCount,
      colors: stat.offPaletteColors.slice(0, 6).map((c) => c.hex),
      message: `잠금 팔레트 외 색상 ${stat.offPaletteUnique}종(${stat.offPaletteCount}px) 감지 — 원클릭 팔레트 스냅 가능`,
    });
  }
  if (stat.marginViolations > 0) {
    warnings.push({
      code: 'MARGIN_CLIP',
      fixable: false,
      count: stat.marginViolations,
      message: `가장자리 ${slot.safeMargin}px 안전 여백 침범 ${stat.marginViolations}px`,
    });
  }
  if (stat.baselineFloating) {
    warnings.push({
      code: 'BASELINE_FLOAT',
      fixable: false,
      count: 1,
      message: `하단 기준선(y=${h - 1})에 닿지 않음`,
    });
  }

  return {
    ok: rejects.length === 0,
    rejects,
    warnings,
    metrics: {
      canvas: `${img.width}x${img.height}`,
      frames: 1,
      semiAlphaPixels: stat.semiAlphaCount,
      offPalettePixels: stat.offPaletteCount,
      marginViolations: stat.marginViolations,
      diffs: beforeImg ? [diffImages(beforeImg, img)] : [],
    },
  };
}
