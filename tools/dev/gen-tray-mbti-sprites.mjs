// 사용법: node tools/dev/gen-tray-mbti-sprites.mjs <slug> [--contacts] [--contacts-dir <dir>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  PAL, PixelCanvas, FRAMES, FRAME_W, FRAME_H,
  saveSpriteSheet, loadSpriteCanvas, writeUpscaledPng,
} from './tray-sprites-lib.mjs';
import { isArtistLocked } from '../art-studio/state.mjs';
import { ANALYST_SCENES, DIPLOMAT_SCENES } from './tray-scenes-nt-nf.mjs';
import { SENTINEL_SCENES, EXPLORER_SCENES } from './tray-scenes-sj-sp.mjs';

function parseCli(argv) {
  let slug = '';
  let contactsDir = '';
  let makeContacts = false;
  let forceLocked = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--contacts') {
      makeContacts = true;
    } else if (arg === '--force-locked') {
      forceLocked = true;
    } else if (arg === '--contacts-dir' && i + 1 < argv.length) {
      contactsDir = argv[++i];
    } else if (!arg.startsWith('--') && !slug) {
      slug = arg;
    }
  }
  if (!slug) {
    console.error('사용법: node tools/dev/gen-tray-mbti-sprites.mjs <slug> [--contacts] [--contacts-dir <dir>] [--force-locked]');
    process.exit(1);
  }
  return { slug, contactsDir, makeContacts, forceLocked };
}

const ROOT = process.cwd();
const CLI = parseCli(process.argv.slice(2));
const IMG_DIR = path.join(ROOT, 'projects', CLI.slug, 'game', 'assets', 'images');
const ARTIFACT_DIR = CLI.contactsDir
  ? CLI.contactsDir
  : path.join(ROOT, 'projects', CLI.slug, '.studio', 'tray-contacts');

const ALL_SCENES = {
  ...ANALYST_SCENES,
  ...DIPLOMAT_SCENES,
  ...SENTINEL_SCENES,
  ...EXPLORER_SCENES,
};

const GROUPS = [
  { name: 'analysts',  mbti: ['intj', 'intp', 'entj', 'entp'] },
  { name: 'diplomats', mbti: ['infj', 'infp', 'enfp', 'enfj'] },
  { name: 'sentinels', mbti: ['istj', 'isfj', 'estj', 'esfj'] },
  { name: 'explorers', mbti: ['istp', 'isfp', 'estp', 'esfp'] },
];

// Lightweight mirror of CrowActing body bounce/squash so contact sheets reflect live in-game feel!
const CONTACT_ACTING = {
  intj_s1: { dx: [-1, 0, 1, 1, 0, -1], dy: [0, 0, -1, 0, 0, -1], flip: [false, false, false, true, true, true] },
  intj_s2: { dx: [0, 1, 1, 0, -1, 0], dy: [0, -1, 0, 0, -1, 0] },
  intj_s3: { dx: [0, 2, 3, 2, 0, 1], dy: [0, 1, 2, 1, 0, 0] },
  intp_s1: { dx: [0, 1, 0, -1, 0, 1], dy: [-1, -3, -4, -3, -1, 0] },
  intp_s2: { dx: [0, 0, 0, 0, 0, 0], dy: [0, 1, 1, -4, -2, 0] },
  intp_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [1, 2, 2, 1, 1, 2] },
  entj_s1: { dx: [0, 3, 1, 0, 3, 1], dy: [0, 2, -2, 0, 2, -2] },
  entj_s2: { dx: [0, 1, 2, 1, 0, -1], dy: [0, -2, 0, -2, 0, -1] },
  entj_s3: { dx: [0, 2, 2, 0, 1, 0], dy: [0, -2, 1, 0, -2, 1] },
  entp_s1: { dx: [-1, 2, 0, -2, 2, 0], dy: [0, -3, 0, -3, -1, 0] },
  entp_s2: { dx: [-3, 0, 3, 0, -3, 0], dy: [-2, -5, -2, -5, -2, -4], ghost: PAL.PINK2 },
  entp_s3: { dx: [0, 2, 0, 2, 0, 1], dy: [0, -2, 1, -2, 1, 0] },
  infj_s1: { dx: [-1, 0, 1, 1, 0, -1], dy: [0, -1, -2, -1, 0, 0] },
  infj_s2: { dx: [0, 0, 0, 0, 0, 0], dy: [0, -1, -1, 0, 0, -1] },
  infj_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [1, 1, 0, 0, 1, 1] },
  infp_s1: { dx: [0, 1, 2, 1, 0, 1], dy: [1, 2, 1, 2, 1, 1] },
  infp_s2: { dx: [0, 0, 0, 1, 1, 0], dy: [1, 2, 2, 0, 0, 2], flip: [true, true, true, false, false, true] },
  infp_s3: { dx: [0, 1, 1, 0, -1, -1], dy: [-2, -4, -5, -4, -2, -3] },
  enfp_s1: { dx: [0, 0, 0, 0, 0, 0], dy: [0, -5, -7, -3, -6, -2], flip: [false, false, true, true, false, false], ghost: PAL.GOLD2 },
  enfp_s2: { dx: [-1, 1, 2, 0, -1, 1], dy: [0, -5, -2, -5, 0, -3] },
  enfp_s3: { dx: [-2, 0, 2, 0, -2, 0], dy: [-2, -6, -3, -6, -2, -4] },
  enfj_s1: { dx: [0, 1, 0, -1, 0, 1], dy: [-1, -3, -2, -3, -1, -2] },
  enfj_s2: { dx: [0, 0, 0, 0, 0, 0], dy: [0, -5, 1, 0, -5, 1] },
  enfj_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [0, 1, 1, 0, 0, 1] },
  istj_s1: { dx: [0, 1, 2, 1, 0, 0], dy: [0, 1, 1, 0, 0, 1] },
  istj_s2: { dx: [0, 1, 0, 1, 0, 1], dy: [0, -2, 0, -2, 0, -2] },
  istj_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [0, 0, -1, 0, 0, 0] },
  isfj_s1: { dx: [0, 1, 2, 1, 0, 0], dy: [1, 2, 1, 2, 1, 1] },
  isfj_s2: { dx: [0, 0, 0, 0, 0, 0], dy: [0, 1, 1, 0, 0, 1] },
  isfj_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [2, 3, 3, 2, 2, 3] },
  estj_s1: { dx: [0, 2, 0, 2, 0, 1], dy: [0, 1, -2, 1, -2, 0] },
  estj_s2: { dx: [0, 3, 1, 0, 3, 1], dy: [0, 2, -3, 0, 2, -3] },
  estj_s3: { dx: [0, 1, 2, 1, 0, 1], dy: [0, -2, 0, -2, 0, -2] },
  esfj_s1: { dx: [0, 1, 0, -1, 0, 1], dy: [0, -3, 0, -3, 0, -2] },
  esfj_s2: { dx: [-1, 1, 2, 1, -1, 0], dy: [0, -4, -1, -4, 0, -2] },
  esfj_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [0, -4, 0, -4, -1, 0] },
  istp_s1: { dx: [0, 1, 0, 0, -1, 0], dy: [0, 0, -1, 0, 0, 0] },
  istp_s2: { dx: [0, 1, 3, 1, 0, 3], dy: [0, -1, 2, 0, -1, 2] },
  istp_s3: { dx: [0, 0, 0, 0, 0, 0], dy: [2, 3, 3, 2, 2, 3] },
  isfp_s1: { dx: [0, 2, 3, 1, -1, 0], dy: [0, -1, 0, 1, 0, -1] },
  isfp_s2: { dx: [0, 1, 1, 0, 0, 1], dy: [0, 0, -1, 0, 0, 0] },
  isfp_s3: { dx: [-1, 0, 1, 1, 0, -1], dy: [0, -2, -2, 0, 1, 0] },
  estp_s1: { dx: [-1, 2, 4, 2, -1, 3], dy: [0, -2, -1, -2, 0, -1], ghost: PAL.ORANGE },
  estp_s2: { dx: [0, 1, 2, 1, 0, -1], dy: [0, -6, -8, -4, -7, -2], ghost: PAL.CYAN3 },
  estp_s3: { dx: [-3, 1, 4, 0, -3, 2], dy: [-1, -4, -2, -5, -1, -3], ghost: PAL.CYAN3 },
  esfp_s1: { dx: [0, 0, 0, 0, 0, 0], dy: [0, -5, -7, -2, -5, 0], flip: [false, false, true, true, false, false] },
  esfp_s2: { dx: [-2, 0, 2, 0, -2, 0], dy: [0, -4, 0, -4, 0, -4], flip: [false, false, false, true, true, true] },
  esfp_s3: { dx: [0, 1, 0, -1, 0, 1], dy: [0, -5, -2, -6, -1, -4] },
};

function flipCanvasX(src) {
  const out = new PixelCanvas(src.w, src.h);
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const si = (y * src.w + x) * 4;
      const di = (y * src.w + (src.w - 1 - x)) * 4;
      out.data[di] = src.data[si];
      out.data[di + 1] = src.data[si + 1];
      out.data[di + 2] = src.data[si + 2];
      out.data[di + 3] = src.data[si + 3];
    }
  }
  return out;
}

function makeGhost(src, tintCol) {
  const out = new PixelCanvas(src.w, src.h);
  for (let y = 0; y < src.h; y++) {
    // Crisp horizontal scanline pixel afterimage (reads cleanly as speed silhouette!)
    if ((y & 1) === 1) continue;
    for (let x = 0; x < src.w; x++) {
      const si = (y * src.w + x) * 4;
      if (src.data[si + 3] < 128) continue;
      out.px(x, y, tintCol);
    }
  }
  return out;
}

function main() {
  const makeContacts = process.argv.includes('--contacts');
  const generated = [];
  const allSheetFrames = {};

  const errors = [];
  let maxIslandsGlobal = 0;
  let minFramesGlobal = FRAMES;
  let minRowFramesGlobal = FRAMES;
  for (const [key, builder] of Object.entries(ALL_SCENES)) {
    const bgFrames = [];
    const fgFrames = [];
    const frameHashes = new Set();
    const bgHashes = new Set();
    const fgHashes = new Set();
    let emptyBg = 0;
    let emptyFg = 0;
    for (let f = 0; f < FRAMES; f++) {
      const { bg, fg } = builder(f);
      bgFrames.push(bg);
      fgFrames.push(fg);
      let bgOp = 0;
      let fgOp = 0;
      for (let i = 3; i < bg.data.length; i += 4) if (bg.data[i] >= 128) bgOp++;
      for (let i = 3; i < fg.data.length; i += 4) if (fg.data[i] >= 128) fgOp++;
      if (bgOp === 0) emptyBg++;
      if (fgOp === 0) emptyFg++;
      bgHashes.add(crypto.createHash('sha1').update(bg.data).digest('hex'));
      fgHashes.add(crypto.createHash('sha1').update(fg.data).digest('hex'));
      const hash = crypto.createHash('sha1').update(bg.data).update(fg.data).digest('hex');
      frameHashes.add(hash);
    }
    if (frameHashes.size < minFramesGlobal) minFramesGlobal = frameHashes.size;
    if (bgHashes.size < minRowFramesGlobal) minRowFramesGlobal = bgHashes.size;
    if (fgHashes.size < minRowFramesGlobal) minRowFramesGlobal = fgHashes.size;
    if (emptyBg > 0) errors.push(`${key}: Row 0 (back_stage) has ${emptyBg} blank frames`);
    if (emptyFg > 0) errors.push(`${key}: Row 1 (front_props) has ${emptyFg} blank frames`);
    if (bgHashes.size < 4) errors.push(`${key}: Row 0 (back_stage) too few distinct frames (${bgHashes.size} < 4)`);
    if (fgHashes.size < 4) errors.push(`${key}: Row 1 (front_props) too few distinct frames (${fgHashes.size} < 4)`);
    if (frameHashes.size < 5) {
      errors.push(`${key}: too few distinct animation frames (${frameHashes.size} < 5)`);
    }
    const outPath = path.join(IMG_DIR, `tray_act_${key}.png`);
    const assetId = `tray_act_${key}`;
    const lock = isArtistLocked(path.join(ROOT, 'projects', CLI.slug), assetId);
    if (lock && !CLI.forceLocked) {
      console.log(`SKIP (artist-locked): ${assetId} [${lock.slotId}]`);
      allSheetFrames[key] = { bgFrames, fgFrames };
      continue;
    }
    try {
      const meta = saveSpriteSheet(outPath, bgFrames, fgFrames);
      if (meta.maxIslands > maxIslandsGlobal) maxIslandsGlobal = meta.maxIslands;
      generated.push(`tray_act_${key}`);
      allSheetFrames[key] = { bgFrames, fgFrames };
    } catch (err) {
      errors.push(err.message);
    }
  }
  if (errors.length > 0) {
    console.error(`VALIDATION FAILED (${errors.length} scenes):\n` + errors.map(e => '  - ' + e).join('\n'));
    process.exit(1);
  }

  console.log(`Generated ${generated.length} palette-locked 6-frame 2-row sprite strips (672x128) cleanly! minDistinctFrames=${minFramesGlobal}/${FRAMES}, minPerRowDistinct=${minRowFramesGlobal}/${FRAMES}, maxConnectedIslandsPerLayer=${maxIslandsGlobal}`);

  if (makeContacts) {
    const chibi = loadSpriteCanvas(path.join(IMG_DIR, 'evo_03_chibi_0.png'));
    const baby = loadSpriteCanvas(path.join(IMG_DIR, 'evo_01_crow_0.png'));
    const master = loadSpriteCanvas(path.join(IMG_DIR, 't3_hacker_0.png'));
    const actors = [baby, chibi, master]; // show baby on Act 1, chibi on Act 2, master on Act 3!

    for (const grp of GROUPS) {
      // 4 MBTIs x 3 Acts = 12 rows, 6 frames across = 6 columns of 112x64
      const rows = grp.mbti.length * 3;
      const cellW = FRAME_W + 2;
      const cellH = FRAME_H + 2;
      const sheet = new PixelCanvas(FRAMES * cellW + 4, rows * cellH + 4);
      // Split background: left 3 frames dark desktop (#1c1b37), right 3 frames bright desktop (#e4e8f0)
      for (let r = 0; r < rows; r++) {
        for (let f = 0; f < FRAMES; f++) {
          const ox = 2 + f * cellW;
          const oy = 2 + r * cellH;
          const isLight = f >= 3;
          const bgCol = isLight ? [0xe8, 0xec, 0xf4] : [0x18, 0x16, 0x2c];
          sheet.fillRect(ox, oy, FRAME_W, FRAME_H, bgCol);
          sheet.strokeRect(ox - 1, oy - 1, FRAME_W + 2, FRAME_H + 2, isLight ? [0xb8, 0xc0, 0xd0] : [0x36, 0x30, 0x58]);

          const mbti = grp.mbti[Math.floor(r / 3)];
          const stIdx = r % 3;
          const key = `${mbti}_s${stIdx + 1}`;
          const { bgFrames, fgFrames } = allSheetFrames[key];
          const act = CONTACT_ACTING[key] || { dx: [0,0,0,0,0,0], dy: [0,0,0,0,0,0] };
          const dx = act.dx[f] || 0;
          const dy = act.dy[f] || 0;
          const flipped = act.flip ? Boolean(act.flip[f]) : false;

          const frameCv = new PixelCanvas(FRAME_W, FRAME_H);
          // Ground shadow
          const shR = Math.max(8, 16 + dy);
          frameCv.fillEllipse(56 + dx, 62, shR, 2, PAL.OUTLINE, true, f);
          // Back stage
          frameCv.blit(bgFrames[f]);
          // Optional afterimage ghost
          let crowSpr = actors[stIdx];
          if (flipped) crowSpr = flipCanvasX(crowSpr);
          if (act.ghost) {
            const ghost = makeGhost(crowSpr, act.ghost);
            frameCv.blit(ghost, 32 + dx - 8, 16 + dy + 1);
          }
          // Crow body
          frameCv.blit(crowSpr, 32 + dx, 16 + dy);
          // Front props
          frameCv.blit(fgFrames[f]);

          // Blit composed frame onto contact sheet cell
          sheet.blit(frameCv, ox, oy);
        }
      }
      const contactPath = path.join(ARTIFACT_DIR, `contact_${grp.name}.png`);
      writeUpscaledPng(contactPath, sheet, 2);
      console.log(`Wrote 2x contact sheet: ${contactPath}`);
    }
  }
}

main();
