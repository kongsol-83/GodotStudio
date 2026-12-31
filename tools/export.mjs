#!/usr/bin/env node
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { nextAttempt } from './lib/check.mjs';
import { emit, fail, log, main } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { loadTables, setValue, swappedValue } from './lib/datatable.mjs';
import { CACHE, rel } from './lib/env.mjs';
import { godot, godotPaths, godotTag, logErrors } from './lib/godot.mjs';
import { stripStudioOnly } from './lib/export-strip.mjs';
import { download, fileHash, getText } from './lib/net.mjs';
import { run } from './lib/proc.mjs';
import { requireProject } from './lib/project.mjs';

const PRESET = 'Windows Desktop';
const EXCLUDED_DIRS = ['.godot', path.join('addons', 'godot_ai')];

async function templates() {
  const config = loadConfig();
  const gp = godotPaths(config);
  if (existsSync(path.join(gp.templates, 'windows_release_x86_64.exe'))) return log(`내보내기 템플릿 있음: ${rel(gp.templates)}`);
  const tag = godotTag(config);
  const name = `Godot_v${tag}_export_templates.tpz`;
  const base = `https://github.com/godotengine/godot/releases/download/${tag}`;
  const expected = (await getText(`${base}/SHA512-SUMS.txt`)).split(/\r?\n/).find((l) => l.endsWith(name))?.split(/\s+/)[0];
  if (!expected) fail(`SHA512-SUMS 에 ${name} 이 없습니다`);
  const tpz = path.join(CACHE, 'downloads', name);
  if (!existsSync(tpz) || fileHash(tpz, 'sha512') !== expected) {
    log(`내보내기 템플릿 내려받는 중(약 1.3GB): ${name}`);
    await download(`${base}/${name}`, tpz);
  }
  if (fileHash(tpz, 'sha512') !== expected) fail('내보내기 템플릿의 SHA512 가 맞지 않습니다');
  const tmp = path.join(CACHE, 'downloads', 'templates-extract');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const r = await run('tar', ['-xf', tpz, '-C', tmp, 'templates/version.txt', 'templates/windows_release_x86_64.exe', 'templates/windows_debug_x86_64.exe', 'templates/windows_release_x86_64_console.exe', 'templates/windows_debug_x86_64_console.exe']);
  if (r.code !== 0) fail(`템플릿 압축 해제 실패\n${r.stderr}`);
  mkdirSync(gp.templates, { recursive: true });
  cpSync(path.join(tmp, 'templates'), gp.templates, { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  log(`내보내기 템플릿 -> ${rel(gp.templates)} (Windows 만)`);
}

function presetCfg(release, demo = false) {
  const features = [release ? 'studio_release' : '', demo ? 'studio_demo' : ''].filter(Boolean).join(',');
  return `[preset.0]

name="${PRESET}"
platform="Windows Desktop"
runnable=true
dedicated_server=false
custom_features="${features}"
export_filter="all_resources"
include_filter="data/*.csv,data/*.sha256"
exclude_filter=""
export_path=""
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
encrypt_directory=false

[preset.0.options]

custom_template/debug=""
custom_template/release=""
debug/export_console_wrapper=${release ? 0 : 2}
binary_format/embed_pck=false
texture_format/s3tc_bptc=true
texture_format/etc2_astc=false
binary_format/architecture="x86_64"
application/modify_resources=false
`;
}

function collectLicenseFiles(dataDir, gameDir = '') {
  const rows = loadTables(dataDir).tables.assets?.rows ?? [];
  const seen = new Set();
  const byName = new Map();
  const list = [];
  for (const row of rows) {
    const raw = (row.license_file ?? '').trim();
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    if (!raw.startsWith('res://')) fail(`license_file 은 res:// 로 시작해야 합니다: ${raw}`);
    const relPath = raw.slice('res://'.length);
    const name = path.basename(relPath);
    if (byName.has(name) && byName.get(name) !== raw) fail(`license_file 파일 이름이 겹칩니다: ${name} (${byName.get(name)}, ${raw})`);
    byName.set(name, raw);
    list.push({ raw, relPath, name });
  }
  const steamLic = gameDir ? path.join(gameDir, 'addons', 'godotsteam', 'license.md') : '';
  if (steamLic && existsSync(steamLic) && !byName.has('GodotSteam-MIT.txt')) {
    byName.set('GodotSteam-MIT.txt', 'res://addons/godotsteam/license.md');
    list.push({ raw: 'res://addons/godotsteam/license.md', relPath: 'addons/godotsteam/license.md', name: 'GodotSteam-MIT.txt' });
  }
  return list;
}

// projects/<slug>/studio-only.txt: 한 줄에 game/ 기준 경로 하나. # 은 주석. !이름 은 출시 검사가 꾸러미에서 찾지 않을 이름(흔한 낱말)
function studioOnly(p) {
  const file = path.join(p.root, 'studio-only.txt');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\ufeff/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : [];
  const paths = lines.filter((l) => !l.startsWith('!')).map((l) => l.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''));
  const skipNames = new Set(lines.filter((l) => l.startsWith('!')).map((l) => l.slice(1).trim()));
  return { paths, skipNames };
}

function isStudioOnly(relPath, paths) {
  const r = relPath.split(path.sep).join('/');
  return paths.some((entry) => r === entry || r.startsWith(entry + '/') || r === entry + '.uid' || r === entry + '.import');
}

function studioOnlyNames(p, { paths, skipNames }) {
  const names = new Set();
  const add = (full) => {
    const base = path.basename(full);
    if (base.endsWith('.uid') || base.endsWith('.import')) return;
    const name = base.replace(/\.[^.]+$/, '');
    if (name && !skipNames.has(name)) names.add(name);
  };
  const walk = (full) => {
    if (!existsSync(full)) return;
    if (!statSync(full).isDirectory()) return add(full);
    for (const f of readdirSync(full)) walk(path.join(full, f));
  };
  for (const entry of paths) walk(path.join(p.game, ...entry.split('/')));
  return [...names];
}

function outDirFor(p, demo = false) {
  return path.join(p.root, 'build', demo ? 'windows-demo' : 'windows');
}

function exeBaseFor(slug, demo = false) {
  return demo ? `${slug}-demo` : slug;
}

function findSignTool() {
  if (process.env.SIGNTOOL_PATH && existsSync(process.env.SIGNTOOL_PATH)) return process.env.SIGNTOOL_PATH;
  const kitsRoot = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (existsSync(kitsRoot)) {
    const versions = readdirSync(kitsRoot).filter((d) => /^10\./.test(d)).sort().reverse();
    for (const v of versions) {
      const cand = path.join(kitsRoot, v, 'x64', 'signtool.exe');
      if (existsSync(cand)) return cand;
    }
  }
  return 'signtool.exe';
}

function buildSignArgs(targetFile) {
  const azureDlib = process.env.AZURE_CODESIGN_DLIB?.trim();
  const azureMeta = process.env.AZURE_CODESIGN_METADATA?.trim();
  const thumb = process.env.CODESIGN_THUMBPRINT?.trim();
  const subject = process.env.CODESIGN_SUBJECT?.trim();
  const pfx = process.env.CODESIGN_PFX?.trim();
  const pfxPass = process.env.CODESIGN_PFX_PASS ?? '';
  const tsDefault = azureDlib ? 'http://timestamp.acs.microsoft.com' : 'http://timestamp.digicert.com';
  const tsUrl = process.env.CODESIGN_TIMESTAMP_URL?.trim() || tsDefault;

  if (azureDlib && azureMeta) {
    return ['sign', '/v', '/fd', 'SHA256', '/tr', tsUrl, '/td', 'SHA256', '/dlib', azureDlib, '/dmdf', azureMeta, targetFile];
  }
  if (thumb) {
    const args = ['sign', '/v', '/fd', 'SHA256', '/sha1', thumb, '/tr', tsUrl, '/td', 'SHA256'];
    if (process.env.CODESIGN_CSP?.trim()) args.push('/csp', process.env.CODESIGN_CSP.trim());
    if (process.env.CODESIGN_KEY_CONTAINER?.trim()) args.push('/kc', process.env.CODESIGN_KEY_CONTAINER.trim());
    args.push(targetFile);
    return args;
  }
  if (subject) {
    return ['sign', '/v', '/fd', 'SHA256', '/n', subject, '/tr', tsUrl, '/td', 'SHA256', targetFile];
  }
  if (pfx) {
    const args = ['sign', '/v', '/fd', 'SHA256', '/f', pfx];
    if (pfxPass) args.push('/p', pfxPass);
    args.push('/tr', tsUrl, '/td', 'SHA256', targetFile);
    return args;
  }
  fail(
    '코드 서명 인증서 환경변수가 설정되지 않았습니다. .env 에 AZURE_CODESIGN_DLIB+AZURE_CODESIGN_METADATA 또는 CODESIGN_THUMBPRINT / CODESIGN_PFX 를 설정하세요 (docs/code-signing-setup.md 참고)',
  );
}

async function signBinary(targetFile) {
  const tool = findSignTool();
  const args = buildSignArgs(targetFile);
  log(`서명 중: ${rel(targetFile)}`);
  const r = await run(tool, args, { timeoutMs: 120000 });
  if (r.code !== 0) fail(`코드 서명 실패 (${path.basename(targetFile)})\n${r.stderr || r.stdout}`);
}

async function inspectSignature(filePath) {
  if (!existsSync(filePath)) return { file: rel(filePath), exists: false, status: 'Missing' };
  const esc = filePath.replace(/'/g, "''");
  const r = await run('pwsh', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature -FilePath '${esc}'; $cert = $s.SignerCertificate; [PSCustomObject]@{status=$s.Status.ToString(); subject=$(if($cert){$cert.Subject}else{''}); notAfter=$(if($cert){$cert.NotAfter.ToString('o')}else{''})} | ConvertTo-Json -Compress`], { timeoutMs: 30000 });
  if (r.code !== 0 || !r.stdout.trim()) return { file: rel(filePath), exists: true, status: 'Unknown', error: r.stderr.trim() };
  try {
    const info = JSON.parse(r.stdout.trim());
    return { file: rel(filePath), exists: true, ...info };
  } catch {
    return { file: rel(filePath), exists: true, status: 'Unknown', raw: r.stdout.trim() };
  }
}

async function sign([slug], flags) {
  const p = requireProject(slug);
  const demo = Boolean(flags.demo);
  const out = outDirFor(p, demo);
  const base = exeBaseFor(slug, demo);
  const targets = [
    path.join(out, `${base}.exe`),
    path.join(out, `${base}.console.exe`),
    path.join(out, 'data', 'crow_win_helper.exe'),
  ].filter((f) => existsSync(f));
  if (!targets.length) {
    const srcHelper = path.join(p.game, 'data', 'crow_win_helper.exe');
    if (flags['verify-only'] && existsSync(srcHelper)) {
      const sig = await inspectSignature(srcHelper);
      emit({ verifyOnly: true, targets: [sig], allValid: sig.status === 'Valid' });
      return sig.status === 'Valid' ? 0 : 1;
    }
    fail('서명할 빌드가 없습니다. 먼저 npm run export -- build <slug> --release 를 실행하세요');
  }
  if (!flags['verify-only']) {
    for (const file of targets) await signBinary(file);
    const outHelper = path.join(out, 'data', 'crow_win_helper.exe');
    if (existsSync(outHelper)) {
      log('주의: crow_win_helper.exe 는 PCK 해시 일치를 위해 build --release --sign 으로 패킹 전 서명하는 것을 권장합니다');
    }
  }
  const results = [];
  for (const file of targets) results.push(await inspectSignature(file));
  const allValid = results.length > 0 && results.every((r) => r.status === 'Valid');
  emit({ verifyOnly: Boolean(flags['verify-only']), targets: results, allValid });
  return allValid ? 0 : 1;
}

async function build([slug], flags) {
  const p = requireProject(slug);
  const config = loadConfig();
  if (!existsSync(path.join(godotPaths(config).templates, 'windows_release_x86_64.exe'))) fail('내보내기 템플릿이 없습니다. npm run export -- templates');
  const release = Boolean(flags.release);
  const demo = Boolean(flags.demo);
  const shouldSign = Boolean(flags.sign);
  const staging = path.join(p.studio, 'export', demo ? 'staging-demo' : 'staging');
  rmSync(staging, { recursive: true, force: true });
  const only = studioOnly(p);
  cpSync(p.game, staging, {
    recursive: true,
    filter: (src) =>
      !EXCLUDED_DIRS.some((d) => path.relative(p.game, src) === d || path.relative(p.game, src).startsWith(d + path.sep)) &&
      !isStudioOnly(path.relative(p.game, src), only.paths),
  });
  // 스튜디오 전용 스크립트만 읽는 데이터 행(이름이 그 스크립트의 맨이름을 담은 행)도 사본에서 뺀다
  const onlyNames = studioOnlyNames(p, only);
  const stagedData = path.join(staging, 'data');
  let droppedRows = 0;
  if (onlyNames.length && existsSync(stagedData)) {
    for (const f of readdirSync(stagedData).filter((n) => n.endsWith('.csv'))) {
      const file = path.join(stagedData, f);
      const lines = readFileSync(file, 'utf8').split('\n');
      const kept = lines.filter((line, i) => i === 0 || !onlyNames.some((name) => line.includes(name)));
      if (kept.length !== lines.length) {
        droppedRows += lines.length - kept.length;
        writeFileSync(file, kept.join('\n'));
      }
    }
  }
  if (droppedRows) log(`스튜디오 전용 데이터 행 ${droppedRows}개를 사본에서 뺐습니다`);
  // 데모 빌드(--demo)는 본편 전용 진화체·버릇 아틀라스·엔딩 CG·잠금 구역/상인/BGM·후반 대사 및 코드를 PCK 패킹 전 물리 제거해 크랙·스포일러 유출을 원천 차단한다
  let demoStripReport = null;
  if (demo) {
    demoStripReport = stripDemoContent(staging, p);
    log(`데모 전용 물리 스트리핑: 에셋 파일 ${demoStripReport.filesRemoved}개, assets.csv ${demoStripReport.assetRowsRemoved}행, 스포일러 데이터 ${demoStripReport.dataRowsRemoved}행 제거`);
  }
  // Windows 도우미(crow_win_helper.exe)는 --sign 시 PCK 패킹 전에 먼저 서명하고, 최종 SHA-256을 PCK 내부 불변 파일로 각인한다
  const stagedHelper = path.join(staging, 'data', 'crow_win_helper.exe');
  if (existsSync(stagedHelper)) {
    if (shouldSign) await signBinary(stagedHelper);
    const helperHash = fileHash(stagedHelper, 'sha256');
    writeFileSync(path.join(staging, 'data', 'crow_win_helper.sha256'), helperHash + '\n', 'utf8');
  }
  writeFileSync(path.join(staging, 'project.godot'), stripStudioOnly(readFileSync(path.join(staging, 'project.godot'), 'utf8')));
  writeFileSync(path.join(staging, 'export_presets.cfg'), presetCfg(release, demo));
  const out = outDirFor(p, demo);
  const base = exeBaseFor(slug, demo);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  log('임포트 중');
  const imp = await godot(['--headless', '--path', staging, '--import'], { timeoutMs: 600000 });
  const exe = path.join(out, `${base}.exe`);
  const tags = [release ? 'studio_release' : '', demo ? 'studio_demo' : ''].filter(Boolean).join(', ');
  log(`내보내는 중 (release${tags ? ', ' + tags : ''})`);
  const r = await godot(['--headless', '--path', staging, '--export-release', PRESET, exe], { timeoutMs: 600000 });
  const errors = logErrors(imp.stdout + imp.stderr + r.stdout + r.stderr);
  if (r.code !== 0 || !existsSync(exe)) fail(`내보내기 실패\n${errors.join('\n')}\n${r.stderr.slice(-2000)}`);
  const outData = path.join(out, 'data');
  if (release) {
    // studio_release 빌드는 PCK 내부 res://data 만 읽으므로 평문 CSV 사본을 외부 data/ 에 노출하지 않는다.
    const helperFiles = ['crow_win_helper.exe', 'crow_win_helper.sha256']
      .filter((f) => existsSync(path.join(staging, 'data', f)));
    if (helperFiles.length) {
      mkdirSync(outData, { recursive: true });
      for (const f of helperFiles) copyFileSync(path.join(staging, 'data', f), path.join(outData, f));
    }
  } else {
    cpSync(path.join(staging, 'data'), outData, { recursive: true, filter: (s) => !s.endsWith('.import') && !s.endsWith('.translation') });
  }
  let signatures = [];
  if (shouldSign) {
    await signBinary(exe);
    const consoleExe = path.join(out, `${base}.console.exe`);
    if (existsSync(consoleExe)) await signBinary(consoleExe);
    const checkList = [exe, consoleExe, path.join(out, 'data', 'crow_win_helper.exe')].filter((f) => existsSync(f));
    for (const f of checkList) signatures.push(await inspectSignature(f));
  }
  const licenseList = collectLicenseFiles(path.join(staging, 'data'), staging);
  const licenses = [];
  if (licenseList.length) {
    const licOut = path.join(out, 'licenses');
    mkdirSync(licOut, { recursive: true });
    for (const item of licenseList) {
      const src = path.join(staging, ...item.relPath.split('/'));
      if (!existsSync(src)) fail(`license_file 이 가리키는 파일이 없습니다: ${item.raw}`);
      copyFileSync(src, path.join(licOut, item.name));
      licenses.push(item.name);
    }
  }
  if (release) {
    log(`다음 단계 (Steam 패치노트 자동 작성): npm run patchnotes -- ${slug}${demo ? ' --demo' : ''}`);
  }
  emit({ exe: rel(exe), release, demo, signed: shouldSign, signatures, files: readdirSync(out), licenses, demoStrip: demoStripReport, errors });
}

function splitCsvRecords(text) {
  const records = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '""';
        i += 1;
      } else {
        inQuotes = !inQuotes;
        cur += ch;
      }
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      if (cur.trim().length > 0) records.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0) records.push(cur);
  return records;
}

function parseSimpleCsv(filePath) {
  if (!existsSync(filePath)) return { header: '', rows: [] };
  const lines = splitCsvRecords(readFileSync(filePath, 'utf8'));
  const header = lines[0] ?? '';
  const cols = header.split(',').map((s) => s.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw || !raw.trim()) continue;
    const parts = raw.split(',');
    const obj = { _raw: raw };
    for (let c = 0; c < cols.length; c++) obj[cols[c]] = (parts[c] ?? '').trim();
    rows.push(obj);
  }
  return { header, rows };
}

function stripDemoContent(staging, p) {
  const dataDir = path.join(staging, 'data');
  const demoCsv = parseSimpleCsv(path.join(dataDir, 'demo.csv'));
  const demoVals = new Map(demoCsv.rows.map((r) => [r.key, r.value]));
  const maxZoneOrder = Math.max(1, Number(demoVals.get('demo.max_zone_order') ?? 1) || 1);
  const maxSyncLv = Math.max(1, Number(demoVals.get('demo.max_sync_level') ?? 2) || 2);

  // 1) 허용 구역/상인/아이템과 잠금 구역/상인/아이템 산출 (데이터 드리븐)
  const zonesCsv = parseSimpleCsv(path.join(dataDir, 'zones.csv'));
  const allowedZones = new Set(zonesCsv.rows.filter((r) => Number(r.order || 1) <= maxZoneOrder).map((r) => r.id));
  const lockedZones = new Set(zonesCsv.rows.filter((r) => !allowedZones.has(r.id)).map((r) => r.id));

  const buyersCsv = parseSimpleCsv(path.join(dataDir, 'buyers.csv'));
  const lockedBuyers = new Set(
    buyersCsv.rows
      .filter((r) => r.unlock_zone && !allowedZones.has(r.unlock_zone))
      .map((r) => r.id),
  );

  const itemsCsv = parseSimpleCsv(path.join(dataDir, 'items.csv'));
  const lockedItems = new Set(
    itemsCsv.rows
      .filter((r) => r.zone && lockedZones.has(r.zone))
      .map((r) => r.id),
  );

  // 잠금 구역의 인프라 접두사(clocktower -> infra_clock 등) 포함 판별기
  const lockedZonePrefixes = [...lockedZones].flatMap((z) => (z === 'clocktower' ? [z, 'clock'] : z === 'neon_row' ? [z, 'neon'] : [z]));
  const isLockedAssetId = (id) => {
    if (!id) return false;
    if (id.startsWith('ending_')) return true;
    if (id === 'bgm_ending') return true;
    if (maxSyncLv <= 2) {
      if (/^(t[123]_|hab_t[123]_|evo_0[3-9]_|evo_10_|evo_dizzy_heads_t[123]_)/.test(id)) return true;
    }
    for (const b of lockedBuyers) {
      if (id.startsWith(`${b}_`) || id.startsWith(`side_${b}_`) || id === `bgm_shop_${b}`) return true;
    }
    for (const z of lockedZones) {
      if (id.startsWith(`roof_${z}_`)) return true;
    }
    for (const zp of lockedZonePrefixes) {
      if (id.startsWith(`infra_${zp}_`)) return true;
    }
    if (id.startsWith('item_') && lockedItems.has(id.slice(5))) return true;
    return false;
  };

  // 2) assets.csv 및 실제 이미지/오디오(+ .import) 물리 삭제
  let filesRemoved = 0;
  let assetRowsRemoved = 0;
  const removeWithImport = (absPath) => {
    if (existsSync(absPath)) {
      rmSync(absPath, { force: true });
      filesRemoved += 1;
    }
    if (existsSync(`${absPath}.import`)) rmSync(`${absPath}.import`, { force: true });
  };

  const assetsFile = path.join(dataDir, 'assets.csv');
  if (existsSync(assetsFile)) {
    const lines = readFileSync(assetsFile, 'utf8').split(/\r?\n/);
    const kept = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      const comma = line.indexOf(',');
      const id = (comma >= 0 ? line.slice(0, comma) : line).trim();
      const rest = comma >= 0 ? line.slice(comma + 1).trim() : '';
      const resPath = rest.split(',')[0].trim();
      if (isLockedAssetId(id)) {
        assetRowsRemoved += 1;
        if (resPath.startsWith('res://')) {
          removeWithImport(path.join(staging, ...resPath.slice(6).split('/')));
        }
      } else {
        kept.push(line);
      }
    }
    writeFileSync(assetsFile, kept.join('\n') + '\n', 'utf8');
  }

  // assets.csv 미등록 잔여 본편 파일도 파일명 패턴으로 이중 청소
  for (const sub of ['images', 'audio']) {
    const dir = path.join(staging, 'assets', sub);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (f.endsWith('.import')) continue;
      const stem = f.replace(/\.[^.]+$/, '');
      if (isLockedAssetId(stem)) removeWithImport(path.join(dir, f));
    }
  }

  // 3) 본편 전용 스포일러 데이터/문자열 물리 제거 (세이브 호환용 구조 표는 유지)
  let dataRowsRemoved = 0;
  for (const table of ['endings.csv', 'mbti_lines.csv']) {
    const tf = path.join(dataDir, table);
    if (!existsSync(tf)) continue;
    const lines = readFileSync(tf, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length > 1) {
      dataRowsRemoved += lines.length - 1;
      writeFileSync(tf, lines[0] + '\n', 'utf8');
    }
  }

  const stringsFile = path.join(dataDir, 'strings.csv');
  if (existsSync(stringsFile)) {
    const records = splitCsvRecords(readFileSync(stringsFile, 'utf8'));
    const kept = [records[0]];
    for (let i = 1; i < records.length; i++) {
      const rec = records[i];
      const key = rec.slice(0, Math.max(0, rec.indexOf(','))).trim();
      const isSpoiler =
        key.startsWith('ending.') ||
        key.startsWith('evo.t1_') ||
        key.startsWith('evo.t2_') ||
        key.startsWith('evo.t3_') ||
        key.startsWith('mbti.line.') ||
        (key.startsWith('habit.') && (key.endsWith('.mbti') || key.endsWith('.teen')));
      if (isSpoiler) dataRowsRemoved += 1;
      else kept.push(rec);
    }
    writeFileSync(stringsFile, kept.join('\n') + '\n', 'utf8');
  }

  // 4) 핵심 게이트·후반 코드 물리 하드닝 (단일 플래그 우회 차단)
  const demoGatePath = path.join(staging, 'core', 'demo_gate.gd');
  if (existsSync(demoGatePath)) {
    let src = readFileSync(demoGatePath, 'utf8');
    src = src.replace(
      /static func is_demo\(\) -> bool:[\s\S]*?(?=\nstatic func max_zone_order)/,
      `static func is_demo() -> bool:\n\treturn true\n\n`,
    );
    src = src.replace(
      /static func max_zone_order\(\) -> int:[\s\S]*?(?=\nstatic func is_zone_allowed)/,
      `static func max_zone_order() -> int:\n\treturn ${maxZoneOrder}\n\n`,
    );
    src = src.replace(
      /static func max_sync_level\(\) -> int:[\s\S]*?(?=\nstatic func is_advancement_allowed)/,
      `static func max_sync_level() -> int:\n\treturn ${maxSyncLv}\n\n`,
    );
    src = src.replace(
      /static func is_heist_allowed\(\) -> bool:[\s\S]*?(?=\nstatic func should_sync_steam_achievements)/,
      `static func is_heist_allowed() -> bool:\n\treturn false\n\n`,
    );
    writeFileSync(demoGatePath, src, 'utf8');
  }

  const heistPath = path.join(staging, 'units', 'invest', 'heist.gd');
  if (existsSync(heistPath)) {
    let src = readFileSync(heistPath, 'utf8');
    src = src.replace(/static func is_unlocked\(\) -> bool:[\s\S]*?(?=\nstatic func step)/, `static func is_unlocked() -> bool:\n\treturn false\n\n`);
    src = src.replace(/static func advance\(\) -> bool:[\s\S]*?(?=\nstatic func request_boss_haggle)/, `static func advance() -> bool:\n\treturn false\n\n`);
    src = src.replace(/static func request_boss_haggle\(\) -> bool:[\s\S]*?(?=\nstatic func finish)/, `static func request_boss_haggle() -> bool:\n\treturn false\n\n`);
    src = src.replace(/static func finish\([^\)]*\) -> bool:[\s\S]*?(?=\nstatic func save_data)/, `static func finish(_choice: String, _payout_override := -1, _buyer_id := "") -> bool:\n\treturn false\n\n`);
    writeFileSync(heistPath, src, 'utf8');
  }

  const growthPath = path.join(staging, 'units', 'crow', 'crow_growth.gd');
  if (existsSync(growthPath)) {
    let src = readFileSync(growthPath, 'utf8');
    src = src.replace(/static func can_resync\(\) -> bool:[\s\S]*?(?=\n# 전뇌 재조율)/, `static func can_resync() -> bool:\n\treturn false\n\n`);
    src = src.replace(
      /static func approve_advancement\(preferred_chip_uid := 0\) -> Dictionary:\r?\n\tvar info := pending_advancement\(\)/,
      `static func approve_advancement(preferred_chip_uid := 0) -> Dictionary:\n\tvar info := pending_advancement()\n\tif int(info.get("to_level", 0)) > ${maxSyncLv}:\n\t\treturn {"ok": false, "reason": "demo_locked"}`,
    );
    writeFileSync(growthPath, src, 'utf8');
  }

  return { filesRemoved, assetRowsRemoved, dataRowsRemoved, maxZoneOrder, maxSyncLv };
}

function dirSizeMB(dir) {
  let total = 0;
  for (const f of readdirSync(dir)) {
    const full = path.join(dir, f);
    const st = statSync(full);
    total += st.isDirectory() ? dirSizeMB(full) * 1024 * 1024 : st.size;
  }
  return total / 1024 / 1024;
}

async function check([slug], flags) {
  const p = requireProject(slug);
  const config = loadConfig();
  const demo = Boolean(flags?.demo);
  const out = outDirFor(p, demo);
  const base = exeBaseFor(slug, demo);
  const exe = path.join(out, `${base}.exe`);
  const consoleExe = path.join(out, `${base}.console.exe`);
  if (!existsSync(exe)) fail(`빌드가 없습니다. npm run export -- build <slug>${demo ? ' --release --demo' : ''}`);
  const runner = existsSync(consoleExe) ? consoleExe : exe;
  const evidenceRoot = path.join(p.evidence ?? path.join(p.studio, 'evidence'), demo ? '_release_demo' : '_release');
  const attempt = nextAttempt(evidenceRoot);
  const dir = path.join(evidenceRoot, String(attempt));
  mkdirSync(dir, { recursive: true });
  const items = {};

  const boot = await run(runner, ['--headless', '--quit-after', String(config.launch.bootFrames)], { timeoutMs: 120000 });
  const bootErrors = logErrors(boot.stdout + boot.stderr);
  items.BOOT = { verdict: boot.code === 0 && !bootErrors.length ? 'PASS' : 'FAIL', code: boot.code, errors: bootErrors };

  const size = dirSizeMB(out);
  const budget = config.release?.budgetMB ?? 300;
  items.SIZE = { verdict: size <= budget ? 'PASS' : 'FAIL', mb: Math.round(size * 10) / 10, budgetMB: budget };

  const pck = path.join(out, `${base}.pck`);
  const pckText = existsSync(pck) ? readFileSync(pck).toString('latin1') : '';
  const only = studioOnly(p);
  // 폴더 경로는 찾지 않는다. 남는 스크립트가 "있을 때만 붙인다"며 그 경로를 들고 있을 수 있다
  const wanted = ['addons/godot_ai', '_mcp_game_helper', ...studioOnlyNames(p, only)];
  const leaks = wanted.filter((s) => pckText.includes(s));
  items.STUDIO_ONLY_EXCLUDED = { verdict: pckText && !leaks.length ? 'PASS' : 'FAIL', leaks, searched: wanted.length, pck: existsSync(pck) };

  if (demo) {
    // 데모 PCK 내부에 본편 전용 진화체·버릇 아틀라스·엔딩 CG·잠금 상인/구역/BGM·엔딩 대사가 물리 제거되었는지 바이너리 전수 검사
    const forbidden = [
      'assets/images/hab_t1_',
      'assets/images/hab_t2_',
      'assets/images/hab_t3_',
      'assets/images/t1_',
      'assets/images/t2_',
      'assets/images/t3_',
      'assets/images/ending_',
      'assets/audio/bgm_ending.ogg',
      'assets/audio/bgm_shop_broker.ogg',
      'assets/audio/bgm_shop_captain.ogg',
      'assets/audio/bgm_shop_collector.ogg',
      'assets/audio/bgm_shop_watchmaker.ogg',
      'assets/images/broker_',
      'assets/images/roof_bazaar_',
      'ending.act1.',
    ];
    const demoLeaks = forbidden.filter((s) => pckText.includes(s));
    const demoPckMB = existsSync(pck) ? Math.round((statSync(pck).size / (1024 * 1024)) * 100) / 100 : 0;
    const fullPck = path.join(outDirFor(p, false), `${exeBaseFor(slug, false)}.pck`);
    const fullPckMB = existsSync(fullPck) ? Math.round((statSync(fullPck).size / (1024 * 1024)) * 100) / 100 : null;
    const smallerThanFull = fullPckMB == null || demoPckMB < fullPckMB;
    items.DEMO_STRIPPED = {
      verdict: pckText && !demoLeaks.length && smallerThanFull ? 'PASS' : 'FAIL',
      leaks: demoLeaks,
      searched: forbidden.length,
      demoPckMB,
      fullPckMB,
      savedMB: fullPckMB != null ? Math.round((fullPckMB - demoPckMB) * 100) / 100 : null,
    };
  }

  const dataDir = path.join(out, 'data');
  const hasExternalCsv = existsSync(dataDir) && readdirSync(dataDir).some((n) => n.endsWith('.csv'));
  const tableSource = hasExternalCsv ? dataDir : p.data;
  const { tables, values } = loadTables(tableSource);
  const key = [...values.values()].find((v) => ['int', 'float'].includes(v.type) && tables[v.table] && v.table !== 'studio')?.key;
  if (!key) items.EXTERNAL_DATA = { verdict: 'FAIL', why: '바꿔 볼 숫자 키가 없습니다' };
  else if (!hasExternalCsv) {
    // studio_release 빌드는 외부 data/ 에 평문 CSV가 없으며 PCK 내부 res://data 만 읽어야 한다
    const original = values.get(key).value;
    const dump = path.join(dir, 'dump.json');
    const r = await run(runner, ['--headless', '--', `--studio-dump=${dump.split(path.sep).join('/')}`], { timeoutMs: 60000 });
    const seen = existsSync(dump) ? JSON.parse(readFileSync(dump, 'utf8')) : null;
    const isReleaseLocked = seen && seen.data_dir === 'res://data' && Number(seen.data[key]) === Number(original);
    items.EXTERNAL_DATA = {
      verdict: isReleaseLocked ? 'PASS' : 'FAIL',
      mode: 'locked_pck_release_no_csv',
      key,
      externalCsvCount: 0,
      seen: seen?.data?.[key] ?? null,
      dataDir: seen?.data_dir ?? null,
      code: r.code,
    };
  } else {
    const original = values.get(key).value;
    const changed = swappedValue(values.get(key));
    setValue(dataDir, key, changed);
    const dump = path.join(dir, 'dump.json');
    const r = await run(runner, ['--headless', '--', `--studio-dump=${dump.split(path.sep).join('/')}`], { timeoutMs: 60000 });
    setValue(dataDir, key, original);
    const seen = existsSync(dump) ? JSON.parse(readFileSync(dump, 'utf8')) : null;
    const isReleaseLocked = seen && seen.data_dir === 'res://data' && Number(seen.data[key]) === Number(original);
    const isDevExternal = seen && Number(seen.data[key]) === Number(changed) && path.resolve(seen.data_dir) === path.resolve(dataDir);
    const ok = Boolean(isReleaseLocked || isDevExternal);
    items.EXTERNAL_DATA = {
      verdict: ok ? 'PASS' : 'FAIL',
      mode: isReleaseLocked ? 'locked_pck_release' : 'external_dev',
      key,
      changedTo: changed,
      seen: seen?.data?.[key] ?? null,
      dataDir: seen?.data_dir ?? null,
      code: r.code,
    };
  }

  const licProblems = [];
  const licFiles = [];
  for (const item of collectLicenseFiles(tableSource, p.game)) {
    const orig = path.join(p.game, ...item.relPath.split('/'));
    const bundled = path.join(out, 'licenses', item.name);
    licFiles.push(item.name);
    if (!existsSync(orig)) licProblems.push(`원본 없음: ${item.raw}`);
    else if (!existsSync(bundled)) licProblems.push(`동봉 파일 없음: licenses/${item.name}`);
    else if (fileHash(orig, 'sha256') !== fileHash(bundled, 'sha256')) licProblems.push(`내용 다름: licenses/${item.name}`);
  }
  items.LICENSES = { verdict: !licProblems.length ? 'PASS' : 'FAIL', files: licFiles, problems: licProblems };

  const outHelper = path.join(out, 'data', 'crow_win_helper.exe');
  const outSha = path.join(out, 'data', 'crow_win_helper.sha256');
  if (existsSync(outHelper)) {
    const actualSha = fileHash(outHelper, 'sha256');
    const expectedSha = existsSync(outSha) ? readFileSync(outSha, 'utf8').trim().split(/\s+/)[0].toLowerCase() : '';
    items.WIN_HELPER_SHA256 = { verdict: actualSha === expectedSha ? 'PASS' : 'FAIL', actual: actualSha, expected: expectedSha };
  }

  const signTargets = [exe, consoleExe, outHelper].filter((f) => existsSync(f));
  const sigReports = [];
  for (const f of signTargets) sigReports.push(await inspectSignature(f));
  const allSigned = sigReports.length > 0 && sigReports.every((s) => s.status === 'Valid');
  const requireSigned = Boolean(flags?.['require-signed']);
  items.CODE_SIGNING = {
    verdict: allSigned ? 'PASS' : (requireSigned ? 'FAIL' : 'PASS'),
    signed: allSigned,
    required: requireSigned,
    targets: sigReports,
  };

  const verdict = Object.values(items).every((i) => i.verdict === 'PASS') ? 'PASS' : 'FAIL';
  const result = { slug, attempt, time: new Date().toISOString(), build: rel(out), items, verdict };
  writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2));
  for (const [id, v] of Object.entries(items)) log(`  ${v.verdict.padEnd(6)} ${id}`);
  emit({ verdict, evidence: rel(path.join(dir, 'result.json')), items });
  return verdict === 'PASS' ? 0 : 1;
}

await main(
  { templates, build, sign, check },
  `사용법: npm run export -- <명령> [slug]
  templates                                   Godot 내보내기 템플릿(Windows)을 .cache 에 받는다
  build <slug> [--release] [--demo] [--sign]  Windows 출시/데모 빌드(--demo 시 studio_demo + build/windows-demo/)
  sign <slug> [--demo] [--verify-only]        빌드된 Windows 바이너리 서명 또는 서명 상태 검증
  check <slug> [--demo] [--require-signed]    출시/데모 검사: 부팅, 용량, 스튜디오 파일 제외, 데이터, 라이선스, 헬퍼 해시, 코드 서명`,
);
