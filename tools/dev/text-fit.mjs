// 사용법: node tools/dev/text-fit.mjs <slug> <문자열 ID 정규식> <폭 픽셀> <글자 크기> [줄 수 한도] 문자열 표의 ko 문구를 font_main 의 글자 폭으로 재서 띄어쓰기 줄바꿈으로 몇 줄이 되는지 낸다. 한도를 넘거나 폭보다 긴 낱말이 있으면 종료 코드 1 이다
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv } from '../lib/csv.mjs';
import { requireProject, PROJECTS } from '../lib/project.mjs';

const [slug, pattern, widthArg, sizeArg, limitArg] = process.argv.slice(2);
if (!slug || !pattern || !widthArg || !sizeArg) {
  console.error('사용법: node tools/dev/text-fit.mjs <slug> <문자열 ID 정규식> <폭 픽셀> <글자 크기> [줄 수 한도]');
  process.exit(2);
}
requireProject(slug);
const game = join(PROJECTS, slug, 'game');
const width = Number(widthArg);
const size = Number(sizeArg);
const limit = limitArg ? Number(limitArg) : 0;

function table(name) {
  const rows = parseCsv(readFileSync(join(game, 'data', name), 'utf8'));
  const head = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const fontRow = table('assets.csv').find((r) => r.id === 'font_main');
if (!fontRow) {
  console.error('assets.csv 에 font_main 이 없다');
  process.exit(2);
}
const font = readFileSync(join(game, fontRow.path.replace('res://', '')));

const tables = {};
for (let i = 0, n = font.readUInt16BE(4); i < n; i++) {
  const at = 12 + i * 16;
  tables[font.toString('latin1', at, at + 4)] = font.readUInt32BE(at + 8);
}
const unitsPerEm = font.readUInt16BE(tables.head + 18);
const metricCount = font.readUInt16BE(tables.hhea + 34);

function cmapLookup() {
  const cmap = tables.cmap;
  const count = font.readUInt16BE(cmap + 2);
  let best = null;
  for (let i = 0; i < count; i++) {
    const sub = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    const format = font.readUInt16BE(sub);
    if (format === 12) best = { format, sub };
    else if (format === 4 && !best) best = { format, sub };
  }
  if (!best) throw new Error('cmap 형식 4 나 12 가 없다');
  const { format, sub } = best;
  if (format === 12) {
    const groups = font.readUInt32BE(sub + 12);
    return (code) => {
      for (let g = 0; g < groups; g++) {
        const at = sub + 16 + g * 12;
        const start = font.readUInt32BE(at);
        const end = font.readUInt32BE(at + 4);
        if (code >= start && code <= end) return font.readUInt32BE(at + 8) + code - start;
      }
      return 0;
    };
  }
  const segs = font.readUInt16BE(sub + 6) / 2;
  const ends = sub + 14;
  const starts = ends + segs * 2 + 2;
  const deltas = starts + segs * 2;
  const offsets = deltas + segs * 2;
  return (code) => {
    for (let s = 0; s < segs; s++) {
      const end = font.readUInt16BE(ends + s * 2);
      if (code > end) continue;
      const start = font.readUInt16BE(starts + s * 2);
      if (code < start) return 0;
      const delta = font.readUInt16BE(deltas + s * 2);
      const offset = font.readUInt16BE(offsets + s * 2);
      if (offset === 0) return (code + delta) & 0xffff;
      const glyph = font.readUInt16BE(offsets + s * 2 + offset + (code - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
}

const glyphOf = cmapLookup();
const missing = new Set();

function advance(ch) {
  const glyph = glyphOf(ch.codePointAt(0));
  if (glyph === 0) missing.add(ch);
  const index = Math.min(glyph, metricCount - 1);
  return Math.round((font.readUInt16BE(tables.hmtx + index * 4) * size) / unitsPerEm);
}

function measure(text) {
  let total = 0;
  for (const ch of text) total += advance(ch);
  return total;
}

function wrap(text) {
  const space = advance(' ');
  const lines = [];
  let line = '';
  let used = 0;
  let tooWide = false;
  for (const word of text.split(' ')) {
    const w = measure(word);
    if (w > width) tooWide = true;
    if (line !== '' && used + space + w > width) {
      lines.push({ line, used });
      line = word;
      used = w;
    } else {
      used += line === '' ? w : space + w;
      line = line === '' ? word : `${line} ${word}`;
    }
  }
  if (line !== '') lines.push({ line, used });
  return { lines, tooWide };
}

const re = new RegExp(pattern);
let failed = 0;
let seen = 0;
for (const row of table('strings.csv')) {
  if (!re.test(row.id)) continue;
  seen++;
  const { lines, tooWide } = wrap(row.ko);
  const over = (limit > 0 && lines.length > limit) || tooWide;
  if (over) failed++;
  console.log(`${over ? 'FAIL' : 'OK  '} ${row.id} ${lines.length}줄 (${[...row.ko].length}자)`);
  for (const { line, used } of lines) console.log(`       ${String(used).padStart(4)}px  ${line}`);
}
if (missing.size) console.log(`폰트에 없는 글자: ${[...missing].join(' ')}`);
console.log(`${seen}행, 넘친 행 ${failed}, 폭 ${width}px, 글자 ${size}px, 한도 ${limit || '없음'}`);
process.exitCode = failed > 0 ? 1 : 0;
