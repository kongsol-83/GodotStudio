#!/usr/bin/env node
// 사용법: node tools/dev/gen-habit-sprites.mjs <slug> [--forms evo_01_crow,t3_oracle] [--all] [--repack-only] [--dry-run]
/**
 * 50종 진화체 × 핵심 10종 버릇 전용 3프레임(캐릭터당 30장, 총 1,500장) 128×128 도트 애니메이션 파이프라인.
 * - 레퍼런스 락: projects/<slug>/.studio/art-src/evo_128_raw/<form_id>.png
 * - 시트 규격: 1536×1024 3×2 (셀당 512×512 → 4× 슈퍼샘플링 128×128, 시트 5장/캐릭터)
 * - 정규화: 투명화 + 이진 알파 + 발끝 기준선(botPad=3) + Oklab palette.hex 64색 양자화 + 1px #0d0c27 외곽선 보존
 * - 출력: game/assets/images/hab_<form_id>.png (768×640 = 6×5 아틀라스, 캐릭터당 1파일) + QA 컨택트 시트
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { estimateCost, registerAsset, spend } from '../lib/assets.mjs';
import { loadConfig } from '../lib/config.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { loadEnv, rel } from '../lib/env.mjs';
import { countColors, crop, makeImage, mapToPalette, parsePalette, thresholdAlpha, usedRect } from '../lib/pixelgrid.mjs';
import { decodePng, encodePng } from '../lib/png.mjs';
import { requireProject } from '../lib/project.mjs';

loadEnv();

const SLUG = process.argv.find((a, i) => i >= 2 && !a.startsWith('-')) || '';
if (!SLUG) {
  console.error('사용법: node tools/dev/gen-habit-sprites.mjs <slug> [--forms ...] [--all]');
  process.exit(1);
}
const API = 'https://api.openai.com/v1/images/edits';
const SHEET_SIZE = '1536x1024';
const CELL_TARGET = 128;
const BOT_PAD = 3;
const MAX_DRAW_H = 114;
const MAX_DRAW_W = 118;
const OUTLINE_RGB = [0x0d, 0x0c, 0x27];

const SHEET_SPECS = [
  {
    id: 's1',
    row: 0,
    title: 'H03 Barter + H04 Wait',
    birdPoses: [
      'TOP-LEFT: Leaning forward politely holding out a tiny golden coin in its yellow beak, eager sparkling eyes.',
      'TOP-CENTER: Stepping slightly back with stubby wings neatly tucked at sides, looking expectantly forward.',
      'TOP-RIGHT: Joyful celebratory hop with both stubby wings raised high and happy closed-arc smiling eyes.',
      'BOTTOM-LEFT: Sitting super stiff and upright with wings pressed tightly to body, trembling with puffed cheeks trying hard to wait.',
      'BOTTOM-CENTER: Leaning eagerly forward toward a snack with huge starry hungry eyes and one tiny glistening blue drool drop at beak corner.',
      'BOTTOM-RIGHT: Big triumphant victory jump with wings flung wide open and ecstatic beaming smile.',
    ],
    humanPoses: [
      'TOP-LEFT: Leaning gently forward politely offering a small shiny golden coin with both hands, eager sparkling eyes.',
      'TOP-CENTER: Stepping slightly back with hands clasped neatly together, looking expectantly forward.',
      'TOP-RIGHT: Joyful celebratory jump with both arms raised high and beaming happy smile.',
      'BOTTOM-LEFT: Sitting/standing super stiff and upright with hands clasped tightly in front of chest, cheeks puffed trying desperately to wait.',
      'BOTTOM-CENTER: Leaning eagerly forward with wide starry hungry eyes and one tiny glistening blue drool drop at corner of mouth.',
      'BOTTOM-RIGHT: Big triumphant victory jump with arms and wings spread wide open and ecstatic beaming smile.',
    ],
  },
  {
    id: 's2',
    row: 1,
    title: 'H09 Corner Sulk + H11 Head Nuzzle',
    birdPoses: [
      'TOP-LEFT: 3/4 back view walking/turning away toward the left in dramatic sulking pose, drooping tail and wings.',
      'TOP-CENTER: Tiny crouched back-view sitting huddled facing away in dramatic wall time-out remorse, one small cyan sweat drop near head.',
      'TOP-RIGHT: Body still facing away, but turning head sharply back over wing with one cheeky guilty eye peeking at the viewer.',
      'BOTTOM-LEFT: Leaning far forward bowing head low to present the top of its head to be petted, cute upward eyes.',
      'BOTTOM-CENTER: Pushing the crown of its head even deeper forward with blissful closed-arc eyes and bright rosy cheeks.',
      'BOTTOM-RIGHT: Cozy delighted bounce lifting head happily with glowing warm smile after being petted.',
    ],
    humanPoses: [
      'TOP-LEFT: 3/4 back view turning away toward the left in dramatic sulking pose, shoulders slightly hunched.',
      'TOP-CENTER: Small crouched back-view sitting huddled facing away in dramatic wall time-out remorse, one small cyan sweat drop near head.',
      'TOP-RIGHT: Body still facing away, turning head back over shoulder with one cheeky guilty eye peeking sideways at the viewer.',
      'BOTTOM-LEFT: Leaning forward bowing head low to eagerly offer the top of its head for headpats, cute hopeful upward glance.',
      'BOTTOM-CENTER: Leaning head gently forward nuzzling with blissful closed happy eyes and warm rosy blush.',
      'BOTTOM-RIGHT: Cozy delighted bounce with head tilted joyfully and beaming affectionate smile.',
    ],
  },
  {
    id: 's3',
    row: 2,
    title: 'H12 Fake Dizzy + H14 Fetch Carry',
    birdPoses: [
      'TOP-LEFT: Exaggerated theatrical staggering wobble leaning off-balance with both wings flailing dramatically pretending to be dizzy.',
      'TOP-CENTER: Slumped dramatically flat/crouched on the ground pretending to have fainted, both eyes tightly shut.',
      'TOP-RIGHT: Still slumped pretending to faint on the ground, LEFT eye tightly shut but RIGHT eye slyly half-open peeking up at the viewer.',
      'BOTTOM-LEFT: Low eager pouncing crouch leaning forward ready to sprint after a toy.',
      'BOTTOM-CENTER: Energetic mid-air forward dash leap flapping wings with a tiny shiny golden button held in its yellow beak.',
      'BOTTOM-RIGHT: Proud chest-puffed landing pose with the tiny golden button resting neatly by its feet and huge proud smile.',
    ],
    humanPoses: [
      'TOP-LEFT: Exaggerated theatrical staggering wobble leaning off-balance with arms flailing dramatically pretending to be dizzy.',
      'TOP-CENTER: Slumped dramatically sitting/collapsed on the ground pretending to have fainted, both eyes tightly shut.',
      'TOP-RIGHT: Still slumped pretending on the ground, ONE eye tightly shut while the OTHER eye is slyly half-open peeking up at the viewer.',
      'BOTTOM-LEFT: Low energetic sprinter crouch leaning forward ready to chase.',
      'BOTTOM-CENTER: Dynamic mid-air forward dash leap holding a small shiny golden button tightly in hands.',
      'BOTTOM-RIGHT: Proud landing pose presenting the small shiny golden button neatly at its feet with hands on hips and proud grin.',
    ],
  },
  {
    id: 's4',
    row: 3,
    title: 'H18 Bluff Wink + H20 Fashion Runway',
    birdPoses: [
      'TOP-LEFT: Leaning slyly sideways with ONE eye sharply winked shut and the other eye sparkling mischievously, one wingtip raised near beak in a secret shh pose.',
      'TOP-CENTER: Confident smug side-glance wink puffing chest proudly like a clever accomplice.',
      'TOP-RIGHT: Cheerful celebratory wink-hop raising one wing victoriously with a cheeky grin.',
      'BOTTOM-LEFT: Confident stylish fashion catwalk stride stepping forward with chin raised proudly.',
      'BOTTOM-CENTER: Stylish 3/4 back-turn runway spin looking fabulously back over the wing.',
      'BOTTOM-RIGHT: Dazzling showstopper finale pose with both wings spread dramatically and radiant star smile.',
    ],
    humanPoses: [
      'TOP-LEFT: Leaning slyly sideways with ONE eye sharply winked shut, mischievous smirk, one index finger held to lips in a secret shh gesture.',
      'TOP-CENTER: Confident smug side-glance wink with one hand on hip like a clever accomplice.',
      'TOP-RIGHT: Cheerful celebratory wink-hop flashing a playful victory peace-sign gesture.',
      'BOTTOM-LEFT: Confident stylish fashion catwalk strut stepping forward with poised posture.',
      'BOTTOM-CENTER: Stylish 3/4 back-turn runway spin looking fabulously back over the shoulder.',
      'BOTTOM-RIGHT: Dazzling showstopper idol finale pose with arms and wings flared gracefully and radiant star smile.',
    ],
  },
  {
    id: 's5',
    row: 4,
    title: 'H24 Silent-Film Mime + H25 Mimicry Trio',
    birdPoses: [
      'TOP-LEFT: Comical exaggerated tiptoe sneak creeping on tip-toes with wide silent-film eyes.',
      'TOP-CENTER: Comically exaggerated silent shout pose with beak wide open and both wings waving frantically.',
      'TOP-RIGHT: Grand theatrical old-cinema curtain-call bow sweeping one wing dramatically across its chest.',
      'BOTTOM-LEFT: Cute playful cat-mimic pose curled low like a loafing cat with one stubby wing raised like a pawing kitty.',
      'BOTTOM-CENTER: Leaning eagerly forward furiously tapping downward with both wings/beak as if speed-typing on an invisible keyboard.',
      'BOTTOM-RIGHT: Bouncy joyful rhythm dance hopping playfully side-to-side mimicking jingling coins.',
    ],
    humanPoses: [
      'TOP-LEFT: Comical exaggerated tiptoe silent-film sneak creeping dramatically with wide expressive eyes.',
      'TOP-CENTER: Comically exaggerated silent shout pose with mouth wide open and both hands waving frantically near face.',
      'TOP-RIGHT: Grand theatrical old-cinema curtain-call bow with one arm swept gracefully across waist.',
      'BOTTOM-LEFT: Cute playful cat-mimic pose curling both hands near cheeks like kitty paws with adorable playful grin.',
      'BOTTOM-CENTER: Leaning forward furiously tapping both hands in mid-air as if speed-typing on an invisible keyboard.',
      'BOTTOM-RIGHT: Bouncy joyful rhythm dance hopping playfully with arms swinging like jingling coins.',
    ],
  },
];

function parseArgs(argv) {
  const out = { forms: [], all: false, dryRun: false, force: false, repackOnly: false, concurrency: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') out.all = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--force') out.force = true;
    else if (a === '--repack-only') out.repackOnly = true;
    else if (a === '--forms' && argv[i + 1]) out.forms = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--concurrency' && argv[i + 1]) out.concurrency = Math.max(1, Math.min(8, Number(argv[++i]) || 3));
  }
  return out;
}

function loadEvolutions(p) {
  const rows = parseCsv(readFileSync(path.join(p.data, 'evolutions.csv'), 'utf8'));
  const hdr = rows[0].map((c) => c.trim());
  const idIdx = hdr.indexOf('id');
  const asset0Idx = hdr.indexOf('asset_0');
  return rows.slice(1).filter((r) => r[idIdx]).map((r) => ({
    id: r[idIdx].trim(),
    asset0: (r[asset0Idx] ?? '').trim(),
    isBird: r[idIdx].trim() === 'evo_01_crow' || r[idIdx].trim() === 'evo_02_chip',
  }));
}

function buildPrompt(form, spec) {
  const poses = form.isBird ? spec.birdPoses : spec.humanPoses;
  const charDesc = form.isBird
    ? 'the EXACT chubby dark-navy pixel-art baby crow bird character from the reference image (keep exact feather silhouette, yellow beak, pink cheeks, neon pink tail tag/chip, golden eyes, and proportions)'
    : 'the EXACT chibi dark-fantasy crow humanoid pixel-art character from the reference image (keep the exact hairstyle, face, eyes, outfit, wings, halo/hat/accessories, and proportions — do NOT redesign or alter clothing)';
  return [
    `Create a clean 3 columns × 2 rows (6 equal panels) 2D pixel-art character sprite sheet on a 100% transparent background for ${charDesc}.`,
    'CRITICAL LAYOUT RULES:',
    '- Exactly 6 poses arranged neatly in a 3×2 grid (3 on top row, 3 on bottom row) with generous transparent padding around EVERY pose so no wings, hair, halo, or props ever touch panel edges or neighboring sprites.',
    '- NO grid lines, NO borders, NO boxes, NO text, NO labels, NO drop shadows on the floor, NO background scenery — pure floating character sprites on transparent background only.',
    '- Consistent chibi pixel-art scale across all 6 panels matching the reference image pixel density, crisp 1px dark navy (#0d0c27) outer outline, cel-shaded neo-noir pixel art, no anti-aliased fuzzy glow.',
    'EXACT 6 POSES:',
    ...poses.map((line) => `- ${line}`),
  ].join('\n');
}

async function generateSheet({ apiKey, model, quality, refPath, prompt }) {
  const refBytes = readFileSync(refPath);
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const form = new FormData();
      form.append('model', model);
      form.append('prompt', prompt);
      form.append('size', SHEET_SIZE);
      form.append('quality', quality);
      form.append('background', 'transparent');
      form.append('image[]', new Blob([refBytes], { type: 'image/png' }), 'ref.png');
      const res = await fetch(API, { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt < 4) {
          await new Promise((r) => setTimeout(r, attempt * 4000));
          continue;
        }
        throw new Error(`API ${res.status}: ${body.error?.message ?? 'unknown error'}`);
      }
      const b64 = body.data?.[0]?.b64_json;
      if (!b64) throw new Error('API response missing b64_json');
      return Buffer.from(b64, 'base64');
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, attempt * 4000));
    }
  }
  throw new Error('generateSheet retries exhausted');
}

// 만약 배경이 흰색(또는 반투명 흰색 워시 alpha 100~255)으로 나왔을 경우 가장자리 flood-fill로 투명화(이미 투명하면 그대로 유지)
function ensureTransparentBg(img) {
  const { width, height, data } = img;
  let cornersWhite = 0;
  let semiWash = false;
  const corners = [0, width - 1, (height - 1) * width, height * width - 1];
  for (const idx of corners) {
    const o = idx * 4;
    if (data[o + 3] >= 80 && data[o] >= 220 && data[o + 1] >= 220 && data[o + 2] >= 220) {
      cornersWhite++;
      if (data[o + 3] < 230) semiWash = true;
    }
  }
  if (cornersWhite < 2) return img;
  const out = { width, height, data: new Uint8Array(data) };
  const visited = new Uint8Array(width * height);
  const stack = [];
  const push = (x, y) => {
    const idx = y * width + x;
    if (visited[idx]) return;
    const o = idx * 4;
    const a = out.data[o + 3];
    const r = out.data[o], g = out.data[o + 1], b = out.data[o + 2];
    const isBrightBg = r >= 205 && g >= 205 && b >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 36;
    const isWashPixel = semiWash && a < 210;
    if (a < 30 || isBrightBg || isWashPixel) {
      visited[idx] = 1;
      stack.push(idx);
    }
  };
  for (let x = 0; x < width; x++) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y++) { push(0, y); push(width - 1, y); }
  while (stack.length) {
    const idx = stack.pop();
    out.data[idx * 4 + 3] = 0;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) push(x - 1, y);
    if (x + 1 < width) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y + 1 < height) push(x, y + 1);
  }
  // semiWash 시트에서는 잔여 1-2px 밝은 핑크/흰색 프린지(alpha < 215)도 정리한다
  if (semiWash) {
    for (let i = 0; i < out.data.length; i += 4) {
      if (out.data[i + 3] > 0 && out.data[i + 3] < 210) out.data[i + 3] = 0;
    }
  }
  return out;
}

// 4x 박스 다운샘플 + 이진 알파 + 중앙 정렬 + 발끝 기준선(botPad=3) + Oklab palette.hex 양자화 + 1px 외곽선 보강
// maxScaleCap: 같은 시트(6패널) 내 웅크린 포즈가 서 있는 포즈보다 과대 확대되지 않도록 비율 상한을 통일한다
function normalizePanel(panelImg, palette, maxScaleCap = Infinity) {
  const clean = thresholdAlpha(ensureTransparentBg(panelImg), 128);
  const rect = usedRect(clean);
  if (!rect || rect.width < 16 || rect.height < 16) {
    return { img: makeImage(CELL_TARGET, CELL_TARGET), ok: false, reason: 'empty_panel', rect };
  }
  const cropped = crop(clean, rect);
  const fitScale = Math.min(MAX_DRAW_W / cropped.width, MAX_DRAW_H / cropped.height);
  const scale = Math.min(fitScale, maxScaleCap);
  const tw = Math.max(1, Math.min(MAX_DRAW_W, Math.round(cropped.width * scale)));
  const th = Math.max(1, Math.min(MAX_DRAW_H, Math.round(cropped.height * scale)));

  // 고품질 영역 평균 다운샘플 (알파 >= 0.45일 때만 불투명 채택 → 깨끗한 실루엣)
  const scaled = makeImage(tw, th);
  for (let ty = 0; ty < th; ty++) {
    const sy0 = (ty * cropped.height) / th;
    const sy1 = ((ty + 1) * cropped.height) / th;
    for (let tx = 0; tx < tw; tx++) {
      const sx0 = (tx * cropped.width) / tw;
      const sx1 = ((tx + 1) * cropped.width) / tw;
      let rSum = 0, gSum = 0, bSum = 0, opaqueW = 0, totalW = 0;
      const yMin = Math.floor(sy0), yMax = Math.min(cropped.height - 1, Math.ceil(sy1) - 1);
      const xMin = Math.floor(sx0), xMax = Math.min(cropped.width - 1, Math.ceil(sx1) - 1);
      for (let sy = yMin; sy <= yMax; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = xMin; sx <= xMax; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = Math.max(0.0001, wx * wy);
          totalW += w;
          const o = (sy * cropped.width + sx) * 4;
          if (cropped.data[o + 3] >= 128) {
            opaqueW += w;
            rSum += cropped.data[o] * w;
            gSum += cropped.data[o + 1] * w;
            bSum += cropped.data[o + 2] * w;
          }
        }
      }
      if (opaqueW >= totalW * 0.42 && opaqueW > 0) {
        const o = (ty * tw + tx) * 4;
        scaled.data[o] = Math.round(rSum / opaqueW);
        scaled.data[o + 1] = Math.round(gSum / opaqueW);
        scaled.data[o + 2] = Math.round(bSum / opaqueW);
        scaled.data[o + 3] = 255;
      }
    }
  }

  // Oklab 팔레트 양자화 (palette.hex 64색 잠금)
  const quantized = mapToPalette(scaled, palette);

  // 1px 고립 잡점 제거(상하좌우 이웃이 모두 투명인 1px 섬 제거)
  const cleaned = makeImage(tw, th);
  cleaned.data.set(quantized.data);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const o = (y * tw + x) * 4;
      if (quantized.data[o + 3] === 0) continue;
      let nbr = 0;
      if (x > 0 && quantized.data[(y * tw + x - 1) * 4 + 3] > 0) nbr++;
      if (x + 1 < tw && quantized.data[(y * tw + x + 1) * 4 + 3] > 0) nbr++;
      if (y > 0 && quantized.data[((y - 1) * tw + x) * 4 + 3] > 0) nbr++;
      if (y + 1 < th && quantized.data[((y + 1) * tw + x) * 4 + 3] > 0) nbr++;
      if (nbr === 0) cleaned.data[o + 3] = 0;
    }
  }

  // 128×128 캔버스에 중앙 가로 정렬 + botPad=3 바닥 밀착
  const dst = makeImage(CELL_TARGET, CELL_TARGET);
  const ox = Math.floor((CELL_TARGET - tw) / 2);
  const oy = Math.max(2, CELL_TARGET - BOT_PAD - th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const so = (y * tw + x) * 4;
      if (cleaned.data[so + 3] === 0) continue;
      const dx = ox + x;
      const dy = oy + y;
      if (dx >= 0 && dx < CELL_TARGET && dy >= 0 && dy < CELL_TARGET) {
        const doff = (dy * CELL_TARGET + dx) * 4;
        dst.data[doff] = cleaned.data[so];
        dst.data[doff + 1] = cleaned.data[so + 1];
        dst.data[doff + 2] = cleaned.data[so + 2];
        dst.data[doff + 3] = 255;
      }
    }
  }

  // 외곽 1px #0d0c27 보강 (투명과 맞닿은 밝은 경계만 안전하게 어두운 외곽선 정리, 이미 어두운 픽셀 유지)
  const finalImg = makeImage(CELL_TARGET, CELL_TARGET);
  finalImg.data.set(dst.data);
  let opaqueCount = 0;
  for (let y = 0; y < CELL_TARGET; y++) {
    for (let x = 0; x < CELL_TARGET; x++) {
      const o = (y * CELL_TARGET + x) * 4;
      if (dst.data[o + 3] === 0) continue;
      opaqueCount++;
      const edge =
        x === 0 || x === CELL_TARGET - 1 || y === 0 || y === CELL_TARGET - 1 ||
        dst.data[(y * CELL_TARGET + x - 1) * 4 + 3] === 0 ||
        dst.data[(y * CELL_TARGET + x + 1) * 4 + 3] === 0 ||
        dst.data[((y - 1) * CELL_TARGET + x) * 4 + 3] === 0 ||
        dst.data[((y + 1) * CELL_TARGET + x) * 4 + 3] === 0;
      if (edge) {
        const lum = dst.data[o] * 0.299 + dst.data[o + 1] * 0.587 + dst.data[o + 2] * 0.114;
        if (lum > 110) {
          finalImg.data[o] = OUTLINE_RGB[0];
          finalImg.data[o + 1] = OUTLINE_RGB[1];
          finalImg.data[o + 2] = OUTLINE_RGB[2];
        }
      }
    }
  }

  const edgeBleed = rect.x <= 1 || rect.y <= 1 || rect.x + rect.width >= panelImg.width - 1 || rect.y + rect.height >= panelImg.height - 1;
  return {
    img: finalImg,
    ok: opaqueCount >= 900,
    edgeBleed,
    opaqueCount,
    colors: countColors(finalImg),
  };
}

function packFormAtlas(p, form, rawDir, outDir, qaDir, palette) {
  const atlas = makeImage(CELL_TARGET * 6, CELL_TARGET * 5);
  const qa = makeImage(CELL_TARGET * 6 + 14, CELL_TARGET * 5 + 12);
  // 다크/라이트 듀얼 체커 QA 배경 (짝수행 다크, 홀수행 라이트-그레이로 명암 양쪽 실루엣 검수)
  for (let y = 0; y < qa.height; y++) {
    const rowIdx = Math.floor(Math.max(0, y - 2) / (CELL_TARGET + 2));
    const dark = (rowIdx % 2) === 0;
    const bg = dark ? [0x1c, 0x1b, 0x37] : [0xe2, 0xe0, 0xeb];
    for (let x = 0; x < qa.width; x++) {
      const o = (y * qa.width + x) * 4;
      qa.data[o] = bg[0];
      qa.data[o + 1] = bg[1];
      qa.data[o + 2] = bg[2];
      qa.data[o + 3] = 255;
    }
  }

  const report = [];
  // 1차 패스: 5개 시트(30패널)의 원시 bbox를 측정해 캐릭터 고유 기준 스케일(최소~중앙값)을 계산 → 웅크림/기절 컷의 과대 확대 방지!
  const rawPanels = [];
  const fitScales = [];
  for (const spec of SHEET_SPECS) {
    const rawPath = path.join(rawDir, `${form.id}_${spec.id}.png`);
    if (!existsSync(rawPath)) {
      report.push({ sheet: spec.id, ok: false, reason: 'missing_raw' });
      continue;
    }
    const raw = decodePng(readFileSync(rawPath));
    const cw = Math.floor(raw.width / 3);
    const ch = Math.floor(raw.height / 2);
    for (let py = 0; py < 2; py++) {
      for (let px = 0; px < 3; px++) {
        const colIdx = py * 3 + px;
        const panel = crop(raw, { x: px * cw, y: py * ch, width: cw, height: ch });
        const clean = thresholdAlpha(ensureTransparentBg(panel), 128);
        const rect = usedRect(clean);
        if (rect && rect.width >= 16 && rect.height >= 16) {
          fitScales.push(Math.min(MAX_DRAW_W / rect.width, MAX_DRAW_H / rect.height));
        }
        rawPanels.push({ spec, colIdx, panel });
      }
    }
  }
  fitScales.sort((a, b) => a - b);
  const medianScale = fitScales.length ? fitScales[Math.floor(fitScales.length * 0.45)] : Infinity;
  const maxScaleCap = medianScale * 1.07;

  for (const { spec, colIdx, panel } of rawPanels) {
    const norm = normalizePanel(panel, palette, maxScaleCap);
    report.push({ sheet: spec.id, cell: colIdx, ok: norm.ok, edgeBleed: norm.edgeBleed, opaque: norm.opaqueCount, colors: norm.colors });
    const ax0 = colIdx * CELL_TARGET;
    const ay0 = spec.row * CELL_TARGET;
    for (let y = 0; y < CELL_TARGET; y++) {
      const srcOff = y * CELL_TARGET * 4;
      const dstOff = ((ay0 + y) * atlas.width + ax0) * 4;
      atlas.data.set(norm.img.data.subarray(srcOff, srcOff + CELL_TARGET * 4), dstOff);
    }
    const qx0 = 2 + colIdx * (CELL_TARGET + 2);
    const qy0 = 2 + spec.row * (CELL_TARGET + 2);
    for (let y = 0; y < CELL_TARGET; y++) {
      for (let x = 0; x < CELL_TARGET; x++) {
        const so = (y * CELL_TARGET + x) * 4;
        if (norm.img.data[so + 3] === 0) continue;
        const doff = ((qy0 + y) * qa.width + (qx0 + x)) * 4;
        qa.data[doff] = norm.img.data[so];
        qa.data[doff + 1] = norm.img.data[so + 1];
        qa.data[doff + 2] = norm.img.data[so + 2];
        qa.data[doff + 3] = 255;
      }
    }
  }

  mkdirSync(outDir, { recursive: true });
  mkdirSync(qaDir, { recursive: true });
  const atlasId = `hab_${form.id}`;
  const atlasPath = path.join(outDir, `${atlasId}.png`);
  const qaPath = path.join(qaDir, `pilot_${form.id}_atlas_qa.png`);
  writeFileSync(atlasPath, encodePng(atlas));
  writeFileSync(qaPath, encodePng(qa));
  const cfg = loadConfig().paid.image;
  registerAsset(p, {
    id: atlasId,
    resPath: `res://assets/images/${atlasId}.png`,
    kind: 'image',
    source: `${cfg.provider} ${cfg.model}+prep`,
    license: 'generated',
  });
  const fails = report.filter((r) => !r.ok);
  const bleeds = report.filter((r) => r.edgeBleed);
  return { form: form.id, atlas: rel(atlasPath), qa: rel(qaPath), panels: report.length, fails: fails.length, bleeds: bleeds.length };
}

async function runPool(items, limit, fn) {
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const p = requireProject(SLUG);
  const allEvos = loadEvolutions(p);
  const targets = args.all ? allEvos : allEvos.filter((e) => args.forms.includes(e.id));
  if (!targets.length) {
    console.error('대상 진화체가 없습니다. --forms evo_01_crow,t3_oracle 또는 --all 을 지정하세요.');
    process.exit(1);
  }

  const rawDir = path.join(p.studio, 'art-src', 'evo_128_habits_raw');
  const refDir = path.join(p.studio, 'art-src', 'evo_128_raw');
  const outDir = path.join(p.game, 'assets', 'images');
  const qaDir = path.join(p.studio, 'evidence', 'habits');
  const palette = parsePalette(readFileSync(path.join(p.gdd, 'art', 'palette.hex'), 'utf8'));
  mkdirSync(rawDir, { recursive: true });

  const jobs = [];
  for (const form of targets) {
    const refPath = path.join(refDir, `${form.id}.png`);
    if (!existsSync(refPath)) throw new Error(`레퍼런스 시트 없음: ${rel(refPath)}`);
    for (const spec of SHEET_SPECS) {
      const outRaw = path.join(rawDir, `${form.id}_${spec.id}.png`);
      if (!args.repackOnly && (args.force || !existsSync(outRaw))) {
        jobs.push({ form, spec, refPath, outRaw });
      }
    }
  }

  const cfg = loadConfig().paid.image;
  const perSheetCost = estimateCost(cfg.estimatedCostPerImage, 1, SHEET_SIZE);
  const totalCost = Math.round(perSheetCost * jobs.length * 10000) / 10000;
  const check = spend(SLUG, totalCost, { check: true, note: `habit 3x2 sheets (${jobs.length})` });

  console.log(JSON.stringify({
    forms: targets.length,
    sheetsNeeded: jobs.length,
    perSheetCost,
    estimatedCost: totalCost,
    spendCheck: check,
    dryRun: args.dryRun,
    repackOnly: args.repackOnly,
  }, null, 2));

  if (args.dryRun) return;
  if (!args.repackOnly && jobs.length > 0 && !check.allowed) {
    console.error(`지출 상한 초과! 필요: $${totalCost}, 현재: $${check.total}/$${check.cap}`);
    process.exit(1);
  }

  if (!args.repackOnly && jobs.length > 0) {
    const apiKey = process.env[cfg.envKey]?.trim();
    if (!apiKey) throw new Error(`.env 의 ${cfg.envKey} 가 비어 있습니다`);
    let done = 0;
    await runPool(jobs, args.concurrency, async (job) => {
      const prompt = buildPrompt(job.form, job.spec);
      const png = await generateSheet({ apiKey, model: cfg.model, quality: cfg.quality, refPath: job.refPath, prompt });
      writeFileSync(job.outRaw, png);
      spend(SLUG, perSheetCost, { note: `habit 3x2 ${job.form.id}_${job.spec.id} (${cfg.model})` });
      done++;
      console.log(`[${done}/${jobs.length}] GENERATED ${job.form.id}_${job.spec.id} (${job.spec.title})`);
    });
  }

  const packed = targets.map((form) => packFormAtlas(p, form, rawDir, outDir, qaDir, palette));
  console.log(JSON.stringify({ packed }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
