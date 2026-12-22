#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { estimateCost, keepGenerated, prepOrigin, registerAsset, spend } from './lib/assets.mjs';
import { isArtistLocked } from './art-studio/state.mjs';
import { emit, fail, log, main } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { parseCsv } from './lib/csv.mjs';
import { loadEnv, rel } from './lib/env.mjs';
import { cellDoubt, extractPalette, parseCell, parseKinds, parsePalette, prepImage } from './lib/pixelgrid.mjs';
import { decodePng, encodePng } from './lib/png.mjs';
import { requireProject } from './lib/project.mjs';

loadEnv();

const API = 'https://api.openai.com/v1/images';

function anchorPath(p) {
  return path.join(p.gdd, 'art', 'style-anchor.png');
}

async function generate({ prompt, size, anchor, transparent }) {
  const config = loadConfig().paid.image;
  const key = process.env[config.envKey]?.trim();
  if (!key) fail(`.env 의 ${config.envKey} 가 비어 있습니다. 에셋 없이 도형 대체(ShapeSprite)로 계속하세요`);
  let res;
  if (anchor) {
    const form = new FormData();
    form.append('model', config.model);
    form.append('prompt', prompt);
    form.append('size', size);
    form.append('quality', config.quality);
    if (transparent) form.append('background', 'transparent');
    form.append('image[]', new Blob([readFileSync(anchor)], { type: 'image/png' }), 'anchor.png');
    res = await fetch(`${API}/edits`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
  } else {
    res = await fetch(`${API}/generations`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.model, prompt, size, quality: config.quality, n: 1, ...(transparent ? { background: 'transparent' } : {}) }),
    });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) fail(`이미지 API 오류 ${res.status}: ${body.error?.message ?? ''}`);
  const b64 = body.data?.[0]?.b64_json;
  if (!b64) fail('이미지 API 응답에 이미지가 없습니다');
  return Buffer.from(b64, 'base64');
}

function readPrompt(flags) {
  if (!flags['prompt-file']) fail('--prompt-file <파일> 을 주세요(프롬프트는 편집 도구로 파일에 씁니다)');
  return readFileSync(String(flags['prompt-file']), 'utf8').trim();
}

function guard(slug, count, flags, note) {
  const cost = estimateCost(loadConfig().paid.image.estimatedCostPerImage, count, flags.size);
  const check = spend(slug, cost, { check: true, note });
  if (!check.allowed) {
    emit({ allowed: false, estimated: cost, total: check.total, cap: check.cap, fallback: '도형 대체(ShapeSprite)로 계속합니다' });
    process.exit(1);
  }
  if (flags['dry-run']) {
    emit({ allowed: true, dryRun: true, estimated: cost, total: check.total, cap: check.cap });
    process.exit(0);
  }
  return cost / count;
}

async function style([slug], flags) {
  const p = requireProject(slug);
  const count = Number(flags.count ?? 3);
  const prompt = readPrompt(flags);
  const each = guard(slug, count, flags, 'style candidates');
  const dir = path.join(p.studio, 'style-candidates', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'prompt.txt'), prompt);
  const files = [];
  for (let i = 1; i <= count; i++) {
    const png = await generate({ prompt, size: String(flags.size ?? '1024x1024') });
    const f = path.join(dir, `${i}.png`);
    writeFileSync(f, png);
    spend(slug, each, { note: `style ${i}` });
    files.push(rel(f));
    log(`후보 ${i}: ${rel(f)}`);
  }
  emit({ candidates: files, next: '변경분 인터뷰에서 CD 가 고르면 npm run art -- pick <slug> <파일>' });
}

async function pick([slug, file]) {
  const p = requireProject(slug);
  if (!file || !existsSync(file)) fail('고른 후보 파일 경로를 주세요');
  mkdirSync(path.dirname(anchorPath(p)), { recursive: true });
  copyFileSync(file, anchorPath(p));
  emit({ anchor: rel(anchorPath(p)), next: 'design/gdd/art.md 에 기준 이미지 경로와 고른 이유를 적고 다시 잠그세요' });
}

async function gen([slug, id], flags) {
  const p = requireProject(slug);
  if (!/^[a-z][a-z0-9_]*$/.test(id ?? '')) fail('에셋 ID 는 소문자, 숫자, _ 만 씁니다');
  const lock = isArtistLocked(p.root, id);
  if (lock && !flags['force-locked']) fail(`에셋 "${id}" 은(는) Art Studio 에서 아티스트 승인 잠금(${lock.slotId}) 상태입니다. 덮어쓰려면 --force-locked 를 붙이세요`);
  const anchor = anchorPath(p);
  if (!existsSync(anchor) && !flags['no-anchor']) fail('스타일 기준 이미지가 없습니다. 변경분 인터뷰에서 CD 가 고른 뒤 만듭니다(npm run art -- style / pick)');
  const prompt = readPrompt(flags);
  const plan = flags.kind !== undefined ? prepPlan(p, id, flags) : null;
  if (plan) plan.origin = prepOrigin({ given: givenOrigin(flags), existing: registeredAsset(p, id), model: modelName(), generated: true });
  const each = guard(slug, 1, flags, `asset ${id}`);
  const png = await generate({ prompt, size: String(flags.size ?? '1024x1024'), anchor: existsSync(anchor) ? anchor : null, transparent: Boolean(flags.transparent) });
  if (plan) {
    mkdirSync(path.dirname(plan.files.src), { recursive: true });
    const kept = keepGenerated(plan.files, png);
    if (kept) log(`같은 ID 의 앞 원본을 남겼습니다: ${rel(kept)}`);
    writeFileSync(plan.files.src, png);
    writeFileSync(plan.files.prompt, prompt);
    spend(slug, each, { note: `asset ${id}` });
    log(`원본: ${rel(plan.files.src)}. 정리가 멈추면 유료 호출 없이 npm run art -- prep ${slug} ${id} --kind ${plan.kind.kind} --cell <화소> 로 잇습니다`);
    emit({ ...runPrep(p, plan, png, plan.origin), ...(kept ? { kept: rel(kept) } : {}) });
    return;
  }
  const dir = path.join(p.game, 'assets', 'images');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.png`);
  writeFileSync(file, png);
  writeFileSync(path.join(dir, `${id}.prompt.txt`), prompt);
  spend(slug, each, { note: `asset ${id}` });
  const config = loadConfig().paid.image;
  registerAsset(p, { id, resPath: `res://assets/images/${id}.png`, kind: 'image', source: `${config.provider} ${config.model}`, license: 'generated' });
  emit({ asset: id, file: rel(file), registered: 'data/assets.csv' });
}

const SHRINK_WARNING = 1.5;

function artFiles(p, id) {
  const srcDir = path.join(p.studio, 'art-src');
  return {
    src: path.join(srcDir, `${id}.png`),
    prompt: path.join(srcDir, `${id}.prompt.txt`),
    record: path.join(srcDir, `${id}.prep.json`),
    kinds: path.join(p.gdd, 'art', 'sprite-kinds.csv'),
    palette: palettePath(p),
    image: path.join(p.game, 'assets', 'images', `${id}.png`),
  };
}

function palettePath(p) {
  return path.join(p.gdd, 'art', 'palette.hex');
}

function prepPlan(p, id, flags) {
  if (!/^[a-z][a-z0-9_]*$/.test(id ?? '')) fail('에셋 ID 는 소문자, 숫자, _ 만 씁니다');
  if (typeof flags.kind !== 'string') fail('--kind <종류> 를 주세요');
  const files = artFiles(p, id);
  if (!existsSync(files.kinds)) fail(`그림 종류 표가 없습니다. ${rel(files.kinds)} 를 만드세요(열 kind,width,height,mode,anchor)`);
  const kinds = parseKinds(readFileSync(files.kinds, 'utf8'), rel(files.kinds));
  const kind = kinds.find((k) => k.kind === flags.kind);
  if (!kind) fail(`종류 ${flags.kind} 가 ${rel(files.kinds)} 에 없습니다. 있는 종류: ${kinds.map((k) => k.kind).join(', ') || '(없음)'}`);
  let palette = null;
  let paletteHash = null;
  if (!flags['no-palette']) {
    if (!existsSync(files.palette)) fail(`팔레트가 없습니다. ${rel(files.palette)} 를 만드세요(npm run art -- palette ${p.slug}). 팔레트에 맞추지 않으려면 --no-palette 를 붙이세요`);
    const bytes = readFileSync(files.palette);
    palette = parsePalette(bytes.toString('utf8'), rel(files.palette));
    paletteHash = createHash('sha256').update(bytes).digest('hex');
  }
  return { id, files, kind, palette, paletteHash, cell: flags.cell !== undefined ? parseCell(flags.cell) : null };
}

function registeredAsset(p, id) {
  const file = path.join(p.data, 'assets.csv');
  if (!existsSync(file)) return null;
  const rows = parseCsv(readFileSync(file, 'utf8'));
  const header = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const row = rows.slice(1).find((r) => r[header.indexOf('id')] === id);
  return row ? { source: row[header.indexOf('source')] ?? '', license: row[header.indexOf('license')] ?? '' } : null;
}

function modelName() {
  const paid = loadConfig().paid.image;
  return `${paid.provider} ${paid.model}`;
}

function givenOrigin(flags) {
  for (const name of ['source', 'source-file', 'license']) {
    if (flags[name] !== undefined && typeof flags[name] !== 'string') fail(`--${name} 에 값을 주세요`);
  }
  if (flags.source !== undefined && flags['source-file'] !== undefined) fail('--source 와 --source-file 은 하나만 주세요');
  let source = flags.source;
  if (flags['source-file'] !== undefined) {
    if (!existsSync(flags['source-file'])) fail(`--source-file 파일이 없습니다: ${flags['source-file']}`);
    source = readFileSync(flags['source-file'], 'utf8').replace(/^\ufeff/, '').trim();
  }
  return { ...(source !== undefined ? { source } : {}), ...(flags.license !== undefined ? { license: flags.license } : {}) };
}

// 그림을 먼저 메모리에서 정리한다. 칸을 못 믿어 멈출 때 파일이 하나도 바뀌지 않게, 쓰는 일은 부르는 쪽이 정리가 끝난 뒤에 한다
function runPrep(p, plan, bytes, origin, before = () => {}) {
  const { id, files, kind } = plan;
  const result = prepImage(decodePng(bytes, rel(files.src)), plan);
  before();
  if (Math.max(result.shrink.x, result.shrink.y) >= SHRINK_WARNING) {
    log(`칸 격자(${result.grid.width}x${result.grid.height})가 상자(${kind.width}x${kind.height})의 ${Math.max(result.shrink.x, result.shrink.y)}배입니다. 정수배가 아닌 축소는 외곽선이 굵어지거나 뭉개집니다. 프롬프트에 상자의 칸 수를 적어 다시 뽑는 쪽이 낫습니다`);
  }
  mkdirSync(path.dirname(files.image), { recursive: true });
  writeFileSync(files.image, encodePng(result.image));
  const record = {
    asset: id,
    kind,
    src: rel(files.src),
    cell: result.cell,
    cellGiven: Boolean(plan.cell),
    grid: result.grid,
    shrink: result.shrink,
    size: result.size,
    colors: result.colors,
    palette: plan.palette ? rel(files.palette) : null,
    paletteHash: plan.paletteHash,
    source: origin.source,
    license: origin.license,
    at: new Date().toISOString(),
  };
  writeFileSync(files.record, JSON.stringify(record, null, 2) + '\n');
  registerAsset(p, { id, resPath: `res://assets/images/${id}.png`, kind: 'image', source: origin.source, license: origin.license });
  return { asset: id, file: rel(files.image), src: rel(files.src), size: result.size, cell: result.cell, colors: result.colors };
}

async function prep([slug, id], flags) {
  const p = requireProject(slug);
  const lock = isArtistLocked(p.root, id);
  if (lock && !flags['force-locked']) fail(`에셋 "${id}" 은(는) Art Studio 에서 아티스트 승인 잠금(${lock.slotId}) 상태입니다. 덮어쓰려면 --force-locked 를 붙이세요`);
  const plan = prepPlan(p, id, flags);
  const { files } = plan;
  if (flags.src !== undefined && typeof flags.src !== 'string') fail('--src <png> 에 파일 경로를 주세요');
  const from = flags.src ? path.resolve(flags.src) : null;
  if (from && !existsSync(from)) fail(`--src 파일이 없습니다: ${flags.src}`);
  if (!from && !existsSync(files.src)) fail(`원본이 없습니다: ${rel(files.src)}. --src <png> 로 주거나 gen --kind 로 뽑으세요`);
  const bytes = readFileSync(from ?? files.src);
  const replaces = Boolean(from) && from !== files.src && !(existsSync(files.src) && readFileSync(files.src).equals(bytes));
  const generated = !replaces && existsSync(files.prompt);
  const origin = prepOrigin({ given: givenOrigin(flags), existing: registeredAsset(p, id), model: modelName(), generated, replaces });
  const keeps = replaces && existsSync(files.src) && existsSync(files.prompt);
  if (flags['dry-run']) {
    emit({
      dryRun: true,
      reads: [rel(from ?? files.src), rel(files.kinds), ...(plan.palette ? [rel(files.palette)] : [])],
      writes: [...(replaces ? [rel(files.src)] : []), rel(files.image), rel(files.record), rel(path.join(p.data, 'assets.csv'))],
      keepsGenerated: keeps,
      source: origin.source,
      license: origin.license,
      kind: plan.kind,
    });
    return;
  }
  let kept = null;
  const out = runPrep(p, plan, bytes, origin, () => {
    if (!replaces) return;
    mkdirSync(path.dirname(files.src), { recursive: true });
    kept = keepGenerated(files, bytes);
    if (kept) log(`gen 이 낸 원본을 남겼습니다: ${rel(kept)}`);
    writeFileSync(files.src, bytes);
  });
  emit({ ...out, ...(kept ? { kept: rel(kept) } : {}) });
}

async function palette([slug], flags) {
  const p = requireProject(slug);
  if (flags.from !== undefined && typeof flags.from !== 'string') fail('--from <png> 에 파일 경로를 주세요');
  const from = flags.from ? path.resolve(flags.from) : anchorPath(p);
  if (!existsSync(from)) fail(`팔레트를 뽑을 그림이 없습니다: ${rel(from)}. --from <png> 로 주세요`);
  const count = Number(flags.colors ?? 32);
  if (!Number.isInteger(count) || count < 2 || count > 256) fail('--colors 는 2 에서 256 사이의 정수입니다');
  const file = palettePath(p);
  if (existsSync(file) && !flags.force && !flags['dry-run']) fail(`${rel(file)} 가 이미 있습니다. 손으로 고친 것을 덮어쓰지 않습니다. 다시 뽑으려면 --force 를 붙이세요`);
  const result = extractPalette(decodePng(readFileSync(from), rel(from)), count, { cell: flags.cell !== undefined ? parseCell(flags.cell) : null });
  const cell = { x: Math.round(result.cell.x * 100) / 100, y: Math.round(result.cell.y * 100) / 100 };
  const doubt = result.cell.reliable ? {} : { cellReliable: false, cellCandidates: result.cell.candidates };
  if (!result.cell.reliable) log(`${cellDoubt(result.cell)}\n팔레트는 이 값(가로 ${cell.x}, 세로 ${cell.y})으로 뽑았습니다. 이 값을 prep --cell 에 그대로 쓰지 마세요`);
  if (flags['dry-run']) {
    emit({ dryRun: true, reads: [rel(from)], writes: [rel(file)], cell, ...doubt, grid: result.grid, colors: result.colors });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  const head = `# ${rel(from)} 의 칸 격자 ${result.grid.width}x${result.grid.height} 에서 뽑은 ${result.colors.length}색. 한 줄에 rrggbb 하나, 첫 줄이 바깥 외곽선에 쓰는 가장 어두운 색`;
  writeFileSync(file, [head, ...result.colors, ''].join('\n'));
  emit({ file: rel(file), from: rel(from), cell, ...doubt, colors: result.colors.length, darkest: result.colors[0] });
}

await main(
  { style, pick, gen, prep, palette },
  `사용법: npm run art -- <명령> <slug> ...   유료 호출은 spend.json 의 지출 상한(npm run spend -- cap <slug> <USD>) 안에서만 한다. 상한에 닿으면 거부하고 도형 대체로 계속한다
  style <slug> --prompt-file <f> [--count 3] [--dry-run]   스타일 기준 이미지 후보
  pick <slug> <png>                                       CD 가 고른 후보를 design/gdd/art/style-anchor.png 로
  gen <slug> <asset-id> --prompt-file <f> [--transparent] [--size 1024x1024] [--dry-run]   기준 이미지를 앵커로 에셋 생성, assets.csv 등록
  gen <slug> <asset-id> --prompt-file <f> --kind <종류> ...   원본을 .studio/art-src/ 에 남기고 이어서 prep 을 돌린다. 같은 ID 의 앞 원본은 <id>.gen-<해시>.png 로 남는다
  prep <slug> <asset-id> --kind <종류> [--src <png>] [--cell <화소>] [--no-palette] [--source "<출처>" | --source-file <f>] [--license <라이선스>] [--dry-run]   원본을 게임 격자와 팔레트로 정리해 등록. 유료 호출 없음
  palette <slug> [--from <png>] [--colors 32] [--cell <화소>] [--force] [--dry-run]   기준 이미지에서 design/gdd/art/palette.hex 를 뽑는다
  종류는 design/gdd/art/sprite-kinds.csv (kind,width,height,mode,anchor), --cell 은 소수와 5.75x5.57 꼴을 받는다
  추정 비용은 1024x1024 기준 단가에 --size 의 화소 수 비율을 곱한다(3680x2064 는 7.24배). --dry-run 의 estimated 로 먼저 본다
  --src 로 gen 이 내지 않은 그림을 넣을 때는 출처를 준다. 따옴표가 든 출처는 --source-file 로 준다. gen 이 낸 원본은 덮이지 않고 <id>.gen-<해시>.png 로 남는다
  prep 은 칸 크기를 못 믿으면 후보를 내고 멈춘다. 원본에서 외곽선의 화소 굵기를 재서 --cell 로 준다`,
);
