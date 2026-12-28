// 아트 스튜디오 사운드 미리듣기의 서버 쪽. sounds.csv(재생 규칙) · assets.csv(오디오 에셋) · 수학 합성 레시피(.studio/sfx-src/*.json)를
// 한 목록으로 묶고, 파일별 분석(라우드니스·참 피크·레시피 검사)과 스펙트로그램 PNG 를 캐시해 돌려준다.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { analyze, recipeSounds, renderSpectrogram } from '../dev/sfx-analyze.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { encodePng } from '../lib/png.mjs';

export const SOUND_CATEGORIES = [
  { id: 'moment', label: '🐦 까마귀 모먼트' },
  { id: 'voice', label: '🗣 보이스 블립' },
  { id: 'haggle', label: '🤝 흥정·결과' },
  { id: 'ui', label: '🖱 UI·찌르기' },
  { id: 'system', label: '🎖 시스템·연출' },
  { id: 'bgm', label: '🎼 BGM·기타' },
];

const CATEGORY_RULES = [
  ['moment', /^(crow_(purr|gulp|thud|splash|knock|tap|stone)|mimic_)/],
  ['voice', /^voice_/],
  ['haggle', /^(push|tell_|settle|break|bluff_|extra|buy|tension_tick|tier_|stamp)/],
  ['ui', /^(poke|press|tab|row|close)/],
];

export function soundCategoryOf(id) {
  for (const [cat, re] of CATEGORY_RULES) if (re.test(id)) return cat;
  return 'system';
}

function readRows(file) {
  if (!existsSync(file)) return [];
  const rows = parseCsv(readFileSync(file, 'utf8'));
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const obj = {};
    header.forEach((h, i) => { obj[h] = (r[i] ?? '').trim(); });
    return obj;
  });
}

function resToAbs(project, resPath) {
  return resPath.startsWith('res://') ? path.join(project.game, resPath.slice('res://'.length)) : path.resolve(project.game, resPath);
}

// WAV 머리말만 읽어 길이·표본율·채널을 얻는다(전체 디코드 없이)
export function wavHeader(file) {
  if (!existsSync(file) || !file.toLowerCase().endsWith('.wav')) return null;
  const b = readFileSync(file);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF') return null;
  let p = 12;
  let fmt = null;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(p + 8), channels: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    else if (id === 'data') {
      if (!fmt) return null;
      const bytes = Math.min(size, b.length - p - 8);
      return { ...fmt, ms: Math.round((bytes / ((fmt.channels * fmt.bits) / 8) / fmt.rate) * 10000) / 10 };
    }
    p += 8 + size + (size & 1);
  }
  return null;
}

// 수학 합성 레시피: .studio/sfx-src/*.json 의 모든 소리·변형을 에셋 ID → 정의로 펼친다
function loadRecipes(project) {
  const dir = path.join(project.root, '.studio', 'sfx-src');
  const map = new Map();
  if (!existsSync(dir)) return map;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    try {
      const recipe = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
      if (!recipe?.sounds) continue;
      for (const [id, def] of recipeSounds(recipe)) map.set(id, { def, recipe: name, tonalCenter: recipe.tonal_center ?? '' });
    } catch { /* 깨진 레시피는 건너뛴다 */ }
  }
  return map;
}

export function loadSoundCatalog(project) {
  const assets = new Map();
  for (const r of readRows(path.join(project.data, 'assets.csv'))) {
    if (r.kind === 'audio') assets.set(r.id, { id: r.id, res: r.path, abs: resToAbs(project, r.path), source: r.source, license: r.license });
  }
  const recipes = loadRecipes(project);
  const used = new Set();
  const fileInfo = (assetId) => {
    const a = assets.get(assetId);
    const rec = recipes.get(assetId);
    const exists = Boolean(a && existsSync(a.abs));
    const header = exists ? wavHeader(a.abs) : null;
    return {
      assetId,
      exists,
      ext: a ? path.extname(a.abs).slice(1).toLowerCase() : '',
      ms: header?.ms ?? null,
      rate: header?.rate ?? null,
      channels: header?.channels ?? null,
      bits: header?.bits ?? null,
      source: a?.source ?? '',
      license: a?.license ?? '',
      role: rec?.def.role ?? '',
      math: rec?.def.math ?? '',
      recipe: rec?.recipe ?? '',
      hasChecks: Boolean(rec?.def.expect),
    };
  };

  const sounds = [];
  for (const r of readRows(path.join(project.data, 'sounds.csv'))) {
    if (!r.id) continue;
    const ids = [r.asset, ...String(r.variants ?? '').split('|')].map((s) => s.trim()).filter(Boolean);
    ids.forEach((i) => used.add(i));
    sounds.push({
      id: r.id,
      category: soundCategoryOf(r.id),
      volumeDb: Number(r.volume_db || 0),
      pitchJitter: Number(r.pitch_jitter || 0),
      maxVoices: Math.max(1, Number(r.max_voices || 1)),
      files: ids.map(fileInfo),
    });
  }
  const tracks = [...assets.values()]
    .filter((a) => !used.has(a.id))
    .map((a) => ({ ...fileInfo(a.id), id: a.id, category: 'bgm', bytes: existsSync(a.abs) ? statSync(a.abs).size : 0 }));
  return { categories: SOUND_CATEGORIES, sounds, tracks, assets, recipes };
}

export function findAudioAsset(project, assetId) {
  const cat = loadSoundCatalog(project);
  const a = cat.assets.get(assetId);
  return a && existsSync(a.abs) ? a : null;
}

const analysisCache = new Map();
const spectrogramCache = new Map();

function stamp(file) {
  const st = statSync(file);
  return `${st.mtimeMs}:${st.size}`;
}

// 파일 하나의 분석. 레시피가 있으면 expect 검사(checks)가 따라온다. PCM16 WAV 가 아니면 { error }
export function soundAnalysis(project, assetId, catalog = loadSoundCatalog(project)) {
  const asset = catalog.assets.get(assetId);
  if (!asset || !existsSync(asset.abs)) return null;
  const key = stamp(asset.abs);
  const hit = analysisCache.get(assetId);
  if (hit && hit.key === key) return hit.value;
  let value;
  if (!asset.abs.toLowerCase().endsWith('.wav')) value = { error: 'WAV 가 아니라 분석하지 않습니다(스트리밍 재생만 지원)' };
  else {
    try {
      const rec = catalog.recipes.get(assetId);
      const r = analyze(asset.abs, rec?.def ?? null);
      value = {
        length_ms: r.length_ms, rate: r.rate, channels: r.channels,
        lufs200: r.lufs200, lufs200_k: r.lufs200_k, lufs200_a: r.lufs200_a,
        peak_db: r.peak_db, true_peak_db: r.true_peak_db, rms_db: r.rms_db, crest_db: r.crest_db,
        centroid_hz: r.centroid_hz, above150_ratio: r.above150_ratio, attack_ms: r.attack_ms, stereo_corr: r.stereo_corr,
        clipped_samples: r.clipped_samples,
        checks: r.checks.map((c) => ({ name: c.name, ok: c.ok, detail: c.detail })),
      };
    } catch (err) {
      value = { error: String(err.message ?? err) };
    }
  }
  analysisCache.set(assetId, { key, value });
  return value;
}

// 목록의 믹스 막대용: 소리마다 변형 평균 스피커 L200·A 가중 L200 (WAV 만)
export function soundLevels(project) {
  const catalog = loadSoundCatalog(project);
  const out = {};
  for (const s of catalog.sounds) {
    const vals = s.files.filter((f) => f.exists && f.ext === 'wav').map((f) => soundAnalysis(project, f.assetId, catalog)).filter((a) => a && !a.error);
    if (!vals.length) continue;
    const mean = (k) => Math.round((vals.reduce((acc, v) => acc + v[k], 0) / vals.length) * 100) / 100;
    out[s.id] = { lufs200: mean('lufs200'), lufs200_a: mean('lufs200_a'), effective: Math.round((mean('lufs200') + s.volumeDb) * 100) / 100, effective_a: Math.round((mean('lufs200_a') + s.volumeDb) * 100) / 100 };
  }
  return out;
}

export function soundSpectrogramPng(project, assetId) {
  const asset = findAudioAsset(project, assetId);
  if (!asset || !asset.abs.toLowerCase().endsWith('.wav')) return null;
  const key = stamp(asset.abs);
  const hit = spectrogramCache.get(assetId);
  if (hit && hit.key === key) return hit.buf;
  const buf = encodePng(renderSpectrogram(asset.abs));
  spectrogramCache.set(assetId, { key, buf });
  return buf;
}

export function parseByteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!(start <= end) || start >= size) return null;
  return { start, end };
}

export const AUDIO_MIME = { wav: 'audio/wav', ogg: 'audio/ogg', mp3: 'audio/mpeg' };
