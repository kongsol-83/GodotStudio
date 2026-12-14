// 사용법: node tools/dev/uid-cache.mjs <slug> [--fix] 게임의 스크립트마다 곁의 .uid 파일에 적힌 UID 가 .godot/uid_cache.bin 에 그 경로로 올라 있는지 대 본다. 어긋난 것(표에 없다, 다른 경로로 올라 있다, .uid 파일이 없다)과 표의 머리에 적힌 개수 뒤로 잘린 항목(cut)을 낸다. 엔진은 머리의 개수만큼만 읽는다. 헤드리스 부팅의 「invalid UID ... using text path instead」 경고가 어느 쪽에서 오는지 가를 때 쓴다. 떠 있는 에디터와 창 없는 임포트가 같은 표에 번갈아 덧붙이면 머리의 개수가 실제보다 작아진다. --fix 는 머리의 개수 네 바이트만 실제 항목 수로 고친다(항목은 건드리지 않는다). 떠 있는 에디터가 센 개수는 그대로라 에디터가 새 파일을 만들면 다시 잘리고, 에디터를 다시 띄워야 끝난다. 어긋난 것이 있으면 종료 코드 1 이다
import { closeSync, existsSync, openSync, readFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { gdFiles } from '../lib/lint.mjs';
import { requireProject } from '../lib/project.mjs';

const [slug, flag] = process.argv.slice(2);
const fix = flag === '--fix';
if (!slug) {
  console.error('사용법: node tools/dev/uid-cache.mjs <slug> [--fix]');
  process.exit(2);
}
const p = requireProject(slug);
const cacheFile = path.join(p.game, '.godot', 'uid_cache.bin');
if (!existsSync(cacheFile)) {
  console.error(`표가 없다: ${cacheFile}`);
  process.exit(1);
}
const buf = readFileSync(cacheFile);
const count = buf.readUInt32LE(0);
const byId = new Map();
// 머리의 개수 뒤에 남은 항목. 엔진은 머리의 개수만큼만 읽으므로 이 경로들의 UID 는 실행할 때 표에 없다
const cut = [];
let at = 4;
let read = 0;
while (at + 12 <= buf.length) {
  const id = buf.readBigInt64LE(at);
  const len = buf.readUInt32LE(at + 8);
  const res = buf.subarray(at + 12, at + 12 + len).toString('utf8');
  if (read < count) byId.set(id, res);
  else cut.push(res);
  at += 12 + len;
  read++;
}

// core/io/resource_uid.cpp 의 text_to_id 와 같은 셈. a~y 가 0~24, 0~8 이 25~33 이다
function decode(text) {
  let uid = 0n;
  for (const ch of text.replace(/^uid:\/\//, '')) {
    const c = ch.charCodeAt(0);
    uid = uid * 34n + BigInt(c >= 97 ? c - 97 : c - 48 + 25);
  }
  return uid & 0x7fffffffffffffffn;
}

const off = [];
let total = 0;
for (const file of gdFiles(p.game)) {
  total++;
  const res = 'res://' + path.relative(p.game, file).split(path.sep).join('/');
  if (!existsSync(`${file}.uid`)) {
    off.push({ res, why: '.uid 파일이 없다' });
    continue;
  }
  const text = readFileSync(`${file}.uid`, 'utf8').trim();
  const found = byId.get(decode(text));
  if (found === undefined) off.push({ res, uid: text, why: '표에 없다' });
  else if (found !== res) off.push({ res, uid: text, why: `표에서는 ${found}` });
}
console.log(JSON.stringify({ header: count, read, scripts: total, cut, off }, null, 1));
if (fix && cut.length) {
  if (at !== buf.length) {
    console.error('표의 끝이 항목의 경계와 맞지 않아 고치지 않았다');
    process.exit(1);
  }
  const head = Buffer.alloc(4);
  head.writeUInt32LE(read, 0);
  const handle = openSync(cacheFile, 'r+');
  writeSync(handle, head, 0, 4, 0);
  closeSync(handle);
  console.log(`머리의 개수를 ${count} 에서 ${read} 로 고쳤다. 다시 돌려 확인한다`);
  process.exit(0);
}
process.exit(off.length || cut.length ? 1 : 0);
