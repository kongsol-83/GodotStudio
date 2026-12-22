#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { detectAseprite } from './art-studio/aseprite-cli.mjs';
import {
  applyCompiledOutputs,
  compileAsepriteBuffer,
  ensureWorkAseprite,
  promoteStagedSlot,
  workAsepritePath,
} from './art-studio/compiler.mjs';
import { loadContract } from './art-studio/contract.mjs';
import { exportArtKit, importArtKit } from './art-studio/kit.mjs';
import { pingAssetReload, sendGameCommand } from './art-studio/probe-bridge.mjs';
import { publishStaticSite } from './art-studio/publish.mjs';
import { createArtStudioServer } from './art-studio/server.mjs';
import { getSlotState, loadManifest, saveManifest, updateSlotState } from './art-studio/state.mjs';
import { emit, fail, log, main } from './lib/cli.mjs';
import { loadEnv, rel } from './lib/env.mjs';
import { requireProject } from './lib/project.mjs';

loadEnv();

function openBrowser(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } else {
    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(cmd, [url], { detached: true, stdio: 'ignore' });
    child.unref();
  }
}

async function serve([slug], flags) {
  const p = requireProject(slug);
  const port = Number(flags.port ?? 4317);
  const envPw = String(process.env.ART_STUDIO_PASSWORD ?? '').trim();
  const password = flags['require-auth'] ? envPw : '';
  const app = createArtStudioServer(p, { port, enableWatcher: true, password });
  const info = await app.listen();
  const c = app.getContract();
  const ase = detectAseprite(loadManifest(p).settings.asepritePath);
  log(`Art Studio 가동됨: ${info.url}`);
  log(`프로젝트: ${c.title} (${c.slots.length} 슬롯 / ${c.totalAssets} 에셋 / ${c.palette.length}색 팔레트)`);
  log(
    password
      ? '인증 잠금: 활성 (--require-auth)'
      : `로컬 자동 접속: 활성 (127.0.0.1 전용${envPw ? ' · .env 비밀번호는 라이브 publish 암호화 전용' : ''})`,
  );
  log(`Aseprite: ${ase.installed ? ase.path : '미감지 (순수 JS .aseprite 파서 + PNG 드롭 모드로 동작)'}`);
  log('종료하려면 Ctrl+C 를 누르세요.');
  if (!flags['no-open']) openBrowser(info.url);
  await new Promise((resolve) => {
    const stop = async () => {
      await app.close();
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

async function status([slug]) {
  const p = requireProject(slug);
  const contract = loadContract(p);
  const manifest = loadManifest(p);
  const counts = { total: contract.slots.length, draft: 0, todo: 0, wip: 0, review: 0, approved: 0, keep: 0, lockedAssets: Object.keys(manifest.lockedAssets).length };
  for (const s of contract.slots) {
    const st = getSlotState(manifest, s.id);
    counts[st.status] = (counts[st.status] ?? 0) + 1;
  }
  emit({
    slug: p.slug,
    title: contract.title,
    totalAssets: contract.totalAssets,
    paletteColors: contract.palette.length,
    categories: contract.categories.map((c) => ({ id: c.id, label: c.label, slots: contract.slots.filter((s) => s.category === c.id).length })),
    counts,
    aseprite: detectAseprite(manifest.settings.asepritePath),
  });
}

async function init([slug], flags) {
  const p = requireProject(slug);
  const contract = loadContract(p);
  const targets = flags.slot
    ? [contract.slotsById.get(String(flags.slot))].filter(Boolean)
    : contract.slots;
  if (!targets.length) fail(`슬롯을 찾을 수 없습니다: ${flags.slot}`);
  const created = [];
  for (const slot of targets) {
    const file = ensureWorkAseprite(p, contract, slot, { overwrite: Boolean(flags.overwrite) });
    created.push(rel(file));
  }
  emit({ ok: true, count: created.length, sample: created.slice(0, 8) });
}

async function compile([slug, slotId], flags) {
  const p = requireProject(slug);
  const contract = loadContract(p);
  const slot = contract.slotsById.get(slotId);
  if (!slot) fail(`슬롯을 찾을 수 없습니다: ${slotId ?? '(없음)'}`);
  const file = flags.file ? path.resolve(String(flags.file)) : workAsepritePath(p, slot);
  if (!existsSync(file)) fail(`.aseprite 파일이 없습니다: ${file}`);
  const compiled = compileAsepriteBuffer(p, contract, slot, readFileSync(file), {
    fixAlpha: Boolean(flags['fix-alpha']),
    fixPalette: Boolean(flags['fix-palette']),
  });
  let applyRes = null;
  if (compiled.report.ok && !flags['dry-run']) {
    applyRes = applyCompiledOutputs(p, slot, compiled, { stageOnly: Boolean(flags['stage-only']) });
  }
  const manifest = loadManifest(p);
  updateSlotState(manifest, slot, { lastReport: compiled.report });
  saveManifest(p, manifest);
  emit({ ok: compiled.report.ok, slotId, report: compiled.report, applied: applyRes });
  if (!compiled.report.ok) process.exit(1);
}

async function approve([slug, slotId], flags) {
  const p = requireProject(slug);
  const contract = loadContract(p);
  const slot = contract.slotsById.get(slotId);
  if (!slot) fail(`슬롯을 찾을 수 없습니다: ${slotId ?? '(없음)'}`);
  const manifest = loadManifest(p);
  const promoted = promoteStagedSlot(p, contract, slot);
  const updated = updateSlotState(manifest, slot, {
    status: 'approved',
    artistLocked: !flags['no-lock'],
    approvedAt: new Date().toISOString(),
  });
  saveManifest(p, manifest);
  pingAssetReload(p, slot.assetIds, `cli-approve:${slot.id}`);
  emit({ ok: true, slotId, state: updated, promoted });
}

async function unlock([slug, slotId]) {
  const p = requireProject(slug);
  const contract = loadContract(p);
  const slot = contract.slotsById.get(slotId);
  if (!slot) fail(`슬롯을 찾을 수 없습니다: ${slotId ?? '(없음)'}`);
  const manifest = loadManifest(p);
  const updated = updateSlotState(manifest, slot, { artistLocked: false });
  saveManifest(p, manifest);
  emit({ ok: true, slotId, state: updated });
}

async function exportKitCmd([slug], flags) {
  const p = requireProject(slug);
  const contract = loadContract(p);
  const manifest = loadManifest(p);
  const statuses = flags.statuses ? String(flags.statuses).split(',').map((s) => s.trim()).filter(Boolean) : null;
  const slotIds = flags.slots ? String(flags.slots).split(',').map((s) => s.trim()).filter(Boolean) : null;
  const kit = exportArtKit(p, contract, manifest, { statuses, slotIds });
  if (flags.out) {
    const outAbs = path.resolve(String(flags.out));
    writeFileSync(outAbs, kit.zipBuf);
    emit({ ok: true, file: rel(outAbs), slotCount: kit.slotCount, bytes: kit.bytes });
    return;
  }
  emit({ ok: true, file: rel(kit.outPath), slotCount: kit.slotCount, bytes: kit.bytes });
}

async function importKitCmd([slug, zipFile], flags) {
  const p = requireProject(slug);
  if (!zipFile || !existsSync(zipFile)) fail(`ZIP 파일이 없습니다: ${zipFile ?? '(없음)'}`);
  const contract = loadContract(p);
  const manifest = loadManifest(p);
  const summary = importArtKit(p, contract, manifest, readFileSync(zipFile), {
    fixAlpha: Boolean(flags['fix-alpha']),
    fixPalette: Boolean(flags['fix-palette']),
    autoApply: Boolean(flags['auto-apply']),
  });
  emit({ ok: summary.rejected === 0, ...summary });
  if (summary.rejected > 0) process.exit(1);
}

async function remote([slug, cmd], flags) {
  const p = requireProject(slug);
  if (!cmd) fail('실행할 리모컨 명령을 주세요(예: ping, preview.evolution, preview.tray, preview.haggle, screenshot)');
  const args = flags.args ? JSON.parse(String(flags.args)) : {};
  const ack = await sendGameCommand(p, cmd, args);
  emit(ack);
  if (!ack.ok) process.exit(1);
}

async function publish([slug], flags) {
  const p = requireProject(slug);
  const outDir = flags.out ? path.resolve(String(flags.out)) : path.resolve(process.cwd(), 'docs');
  const password = String(process.env.ART_STUDIO_PASSWORD ?? '').trim();
  const res = publishStaticSite(p, outDir, {
    password: flags['allow-public'] ? '' : password,
    allowPublic: Boolean(flags['allow-public']),
  });
  emit({ ok: true, ...res, outDir: rel(res.outDir) });
}

await main(
  {
    serve,
    status,
    init,
    compile,
    approve,
    unlock,
    'export-kit': exportKitCmd,
    'import-kit': importKitCmd,
    publish,
    remote,
  },
  `사용법: npm run art-studio -- <명령> <slug> ...
  serve <slug> [--port 4317] [--no-open] [--require-auth]        웹 아트 스튜디오 실행(로컬 127.0.0.1은 자동 접속, --require-auth 시 잠금)
  status <slug>                                                  슬롯·카테고리·잠금·Aseprite 현황 조회
  init <slug> [--slot <id>] [--overwrite]                        가드레일 .aseprite 템플릿 생성(_REF_ORIGINAL + 팔레트 내장)
  compile <slug> <slotId> [--file <ase>] [--fix-alpha] [--fix-palette] [--stage-only] [--dry-run]   검수 및 컴파일
  approve <slug> <slotId> [--no-lock]                            슬롯 승인 + 아티스트 잠금(덮어쓰기 차단)
  unlock <slug> <slotId>                                         아티스트 잠금 해제
  export-kit <slug> [--statuses todo,wip] [--slots a,b] [--out <zip>]   아트팀 전달용 Art Kit ZIP 내보내기
  import-kit <slug> <zip> [--auto-apply] [--fix-alpha] [--fix-palette]  아트팀 납품 ZIP 일괄 검수·반입
  publish <slug> [--out docs] [--allow-public]                   GitHub Pages 암호화(AES-256-GCM) 라이브 번들 생성(.env ART_STUDIO_PASSWORD 사용)
  remote <slug> <cmd> [--args '{...}']                           실행 중인 게임에 장면 프리뷰·캡처 명령 전송`,
);
