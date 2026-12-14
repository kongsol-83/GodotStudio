// 사용법: node tools/dev/strings-locale.mjs <slug> <열> [문자열 ID 정규식] 문자열 표에서 그 언어 열이 빈 행, 값을 끼우는 자리가 ko 열과 안 맞는 행, 한글이 남은 행을 낸다(ko 열과 글자가 같은 행은 일부러 같게 둔 것으로 보고 뺀다). 끼우는 자리는 % 꼴이면 종류와 순서가 ko 와 같아야 하고 {0} 꼴이면 번호가 ko 의 자리 수 안이어야 한다. 하나라도 있으면 종료 코드 1 이다
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv } from '../lib/csv.mjs';
import { requireProject, PROJECTS } from '../lib/project.mjs';

const [slug, column, pattern] = process.argv.slice(2);
if (!slug || !column) {
  console.error('사용법: node tools/dev/strings-locale.mjs <slug> <열> [문자열 ID 정규식]');
  process.exit(2);
}
requireProject(slug);
const rows = parseCsv(readFileSync(join(PROJECTS, slug, 'game', 'data', 'strings.csv'), 'utf8'));
const head = rows[0].map((h) => h.replace(/^\ufeff/, '').trim());
const at = head.indexOf(column);
const base = head.indexOf('ko');
if (at < 0 || base < 0) {
  console.error(`strings.csv 에 ${at < 0 ? column : 'ko'} 열이 없다`);
  process.exit(2);
}
const re = pattern ? new RegExp(pattern) : null;
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/;
const percents = (text) => [...text.matchAll(/%(?:%|[-+ 0]*\d*(?:\.\d+)?([sdfcxoXe]))/g)].filter((m) => m[1]).map((m) => m[1]);
const braces = (text) => [...text.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]));

let seen = 0;
const blank = [];
const slots = [];
const hangul = [];
for (const row of rows.slice(1)) {
  const id = row[0] ?? '';
  if (!id || (re && !re.test(id))) continue;
  seen++;
  const ko = row[base] ?? '';
  const text = row[at] ?? '';
  if (text === '') {
    blank.push(id);
    continue;
  }
  const want = percents(ko);
  const marks = braces(text);
  const got = percents(text);
  if (marks.length) {
    if (got.length || marks.some((n) => n >= want.length) || new Set(marks).size !== want.length) slots.push(`${id}: ko 는 자리 ${want.length}개, ${column} 은 {${marks.join('},{')}}${got.length ? ' 와 % 꼴이 섞였다' : ''}`);
  } else if (got.join(',') !== want.join(',')) {
    slots.push(`${id}: ko 는 %${want.join(' %') || '(없음)'}, ${column} 은 %${got.join(' %') || '(없음)'}`);
  }
  // ko 열과 글자가 같은 행은 일부러 같게 둔 것이다(언어의 제 이름, 두 언어로 적은 항목 이름)
  if (column !== 'ko' && text !== ko && HANGUL.test(text)) hangul.push(id);
}
for (const id of blank) console.log(`BLANK  ${id}`);
for (const line of slots) console.log(`SLOT   ${line}`);
for (const id of hangul) console.log(`HANGUL ${id}`);
console.log(`${seen}행, ${column} 열이 빈 행 ${blank.length}, 끼우는 자리가 안 맞는 행 ${slots.length}, 한글이 남은 행 ${hangul.length}`);
process.exitCode = blank.length + slots.length + hangul.length > 0 ? 1 : 0;
