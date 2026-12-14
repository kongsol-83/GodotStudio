// 사용법: node tools/dev/build-size.mjs <slug> 내보낸 Windows 빌드(build/windows)에 무엇이 얼마나 들었는지 낸다. 빌드 폴더의 파일, 사본 폴더(.studio/export/staging)의 가져온 리소스(.godot/imported)를 종류별로 묶은 크기, 가장 큰 것 셋을 낸다. 이어서 game/assets 의 파일 가운데 에셋 표(assets.csv)의 path 와 license_file 이 가리키지 않는 것, 에셋 표의 ID 가운데 다른 표와 코드와 씬 어디에도 글자로 안 나오는 것을 낸다. 표가 가리키지 않는데 꾸러미에 드는 파일이 있으면 종료 코드 1 이다. 경로가 없거나 경로가 전문 파일(license_file)과 같은 행(고지 행)은 ID 쪽에서 뺀다. ID 쪽은 이름을 조립해 부르는 코드가 있을 수 있어 후보로만 낸다
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { projectPaths } from '../lib/project.mjs';

const [slug] = process.argv.slice(2);
if (!slug) {
  console.error('사용법: node tools/dev/build-size.mjs <slug>');
  process.exit(2);
}
const p = projectPaths(slug);
const out = path.join(p.root, 'build', 'windows');
if (!existsSync(out)) {
  console.error('빌드가 없습니다. npm run export -- build <slug>');
  process.exit(2);
}

function walk(dir, skip = () => false) {
  const files = [];
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (skip(full)) continue;
    const st = statSync(full);
    if (st.isDirectory()) files.push(...walk(full, skip));
    else files.push({ file: full, size: st.size });
  }
  return files;
}
const kb = (n) => `${(n / 1024).toFixed(1)}KB`;
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)}MB`;
const sum = (list) => list.reduce((a, f) => a + f.size, 0);

const built = walk(out);
console.log(`빌드 폴더 ${mb(sum(built))}`);
const top = [];
for (const name of readdirSync(out)) {
  const full = path.join(out, name);
  const size = statSync(full).isDirectory() ? sum(walk(full)) : statSync(full).size;
  console.log(`  ${name}${statSync(full).isDirectory() ? '/' : ''}  ${mb(size)}`);
  top.push({ name, size });
}

const staging = path.join(p.studio, 'export', 'staging');
const source = existsSync(staging) ? staging : p.game;
const KINDS = { ctex: '그림', sample: '소리', oggvorbisstr: '소리', mp3str: '소리', fontdata: '폰트' };
const groups = new Map();
for (const f of walk(path.join(source, '.godot', 'imported'))) {
  if (f.file.endsWith('.md5')) continue;
  const kind = KINDS[path.extname(f.file).slice(1)] ?? `그 밖(${path.extname(f.file)})`;
  const g = groups.get(kind) ?? { size: 0, count: 0, files: [] };
  g.size += f.size;
  g.count++;
  g.files.push(f);
  groups.set(kind, g);
}
console.log(`꾸러미에 드는 가져온 리소스 (${path.relative(p.root, source)}/.godot/imported)`);
for (const [kind, g] of groups) {
  console.log(`  ${kind}  ${kb(g.size)}  ${g.count}개`);
  const big = g.files.sort((a, b) => b.size - a.size)[0];
  top.push({ name: `${kind} 가운데 ${path.basename(big.file).replace(/-[0-9a-f]{32}/, '')}`, size: big.size });
}
const licenses = walk(path.join(source, 'assets', 'licenses'));
console.log(`  전문  ${kb(sum(licenses))}  ${licenses.length}개`);
const scripts = walk(source, (f) => f.includes(`${path.sep}.godot`) || f.includes(`${path.sep}addons`)).filter((f) => /\.(gd|tscn|tres)$/.test(f.file));
console.log(`  스크립트와 씬(원본 크기)  ${kb(sum(scripts))}  ${scripts.length}개`);
console.log('가장 큰 것 셋');
for (const t of top.sort((a, b) => b.size - a.size).slice(0, 3)) console.log(`  ${t.name}  ${mb(t.size)}`);

const assetsCsv = readFileSync(path.join(p.game, 'data', 'assets.csv'), 'utf8');
const assetFiles = walk(path.join(p.game, 'assets')).filter((f) => !f.file.endsWith('.import') && !f.file.endsWith('.uid'));
const loose = assetFiles.filter((f) => !assetsCsv.includes(`res://${path.relative(p.game, f.file).split(path.sep).join('/')}`));
// 엔진이 가져간 파일(.import 가 옆에 있다)만 꾸러미에 든다. 글 파일 같은 나머지는 내보내기 설정이 따로 싣지 않으면 빠진다
const packed = loose.filter((f) => existsSync(`${f.file}.import`));
console.log(`에셋 표가 가리키지 않는 파일 ${loose.length}개 (game/assets ${assetFiles.length}개 가운데). 그 가운데 꾸러미에 드는 것 ${packed.length}개`);
for (const f of loose) console.log(`  ${path.relative(p.game, f.file)}  ${kb(f.size)}  ${packed.includes(f) ? '꾸러미에 든다' : '리소스가 아니라 꾸러미에 안 든다'}`);

const ids = assetsCsv.split(/\r?\n/).slice(1).filter((l) => l.split(',')[1] && !l.endsWith(`,${l.split(',')[1]}`)).map((l) => l.split(',')[0]).filter(Boolean);
const texts = walk(p.game, (f) => f.includes(`${path.sep}.godot`) || f.includes(`${path.sep}addons`))
  .filter((f) => /\.(gd|tscn|tres|csv|godot)$/.test(f.file) && path.basename(f.file) !== 'assets.csv')
  .map((f) => readFileSync(f.file, 'utf8'))
  .join('\n');
const words = new Set(texts.match(/[A-Za-z0-9_]+/g));
const unnamed = ids.filter((id) => !words.has(id));
console.log(`다른 표와 코드와 씬에 글자로 안 나오는 에셋 ID ${unnamed.length}개 (${ids.length}개 가운데, 후보)`);
if (unnamed.length) console.log(`  ${unnamed.join(', ')}`);
process.exitCode = packed.length ? 1 : 0;
