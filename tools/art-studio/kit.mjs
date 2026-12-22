import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { applyCompiledOutputs, buildTemplateAseprite, compileAsepriteBuffer, replaceSinglePng, workAsepritePath } from './compiler.mjs';
import { atomicWriteFile, getSlotState, saveManifest, studioPaths, updateSlotState } from './state.mjs';
import { decodeZip, encodeZip } from './zip.mjs';

function buildGplPalette(slug, palette) {
  const lines = ['GIMP Palette', `Name: ${slug} Locked Palette`, 'Columns: 8', '#'];
  for (const hex of palette ?? []) {
    const clean = hex.replace(/^#/, '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    lines.push(`${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t#${clean}`);
  }
  return lines.join('\n') + '\n';
}

function buildArtistReadme(contract, slots) {
  return [
    `========================================================`,
    `  ${contract.title} — GodotStudio Art Kit (아트팀 전용)`,
    `========================================================`,
    ``,
    `1. 작업 방법`,
    `   - work/<카테고리>/<슬롯ID>.aseprite 파일을 Aseprite로 엽니다.`,
    `   - 모든 파일에는 잠금 밑그림(_REF_ORIGINAL), 안전 가이드(_GUIDE_SAFE),`,
    `     그리고 프로젝트 잠금 팔레트(${contract.palette.length}색)가 이미 세팅되어 있습니다.`,
    `   - '_'(언더스코어)로 시작하는 가이드 레이어는 익스포트 시 자동 제외되니`,
    `     절대 이름을 바꾸거나 지우지 말고, 편집 레이어(ART 또는 지정 레이어)에만 작업하세요.`,
    ``,
    `2. 절대 지키셔야 할 규격 (위반 시 자동 반려)`,
    `   - 캔버스 크기(가로x세로) 변경 금지`,
    `   - 프레임 수 / 필수 레이어명(ART, back_stage, front_props 등) / 태그명 유지`,
    `   - 픽셀 아트 외곽선 번짐 방지를 위해 반투명 브러시 지양`,
    ``,
    `3. 까마귀 앵커(_ANCHORS 레이어가 있는 파일)`,
    `   - 머리(#ff00ff), 목(#00ffff), 발(#00ff00), 물건(#ffff00) 1px 점을`,
    `     변경된 자세에 맞춰 옮겨두면 악세서리/물건 좌표가 게임에 자동 반영됩니다.`,
    ``,
    `4. 납품 방법`,
    `   - 작업이 끝난 work/ 폴더를 그대로 ZIP으로 압축해 디렉터에게 전달하시면`,
    `     Art Studio에서 전량 자동 검수 후 원클릭으로 게임에 반영됩니다.`,
    ``,
    `포함된 슬롯 수: ${slots.length}개`,
    `전체 슬롯 브리프는 함께 들어 있는 preview.html을 브라우저로 열어 확인하세요.`,
    ``,
  ].join('\r\n');
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildKitPreviewHtml(contract, manifest, slots) {
  const cards = slots.map((slot) => {
    const st = getSlotState(manifest, slot.id);
    const firstAsset = contract.assetsById.get(slot.assetIds[0]);
    const thumbB64 = firstAsset && existsSync(firstAsset.absPath)
      ? `data:image/png;base64,${readFileSync(firstAsset.absPath).toString('base64')}`
      : '';
    return `
      <div class="card">
        <div class="thumbs">
          <div class="box dark">${thumbB64 ? `<img src="${thumbB64}" />` : ''}</div>
          <div class="box light">${thumbB64 ? `<img src="${thumbB64}" />` : ''}</div>
        </div>
        <div class="meta">
          <div class="title">${escapeHtml(slot.label)}</div>
          <div class="spec">${slot.canvas.width}x${slot.canvas.height} · ${slot.expectedFrames}F · 레이어: ${escapeHtml((slot.requiredLayers ?? []).join(', '))}</div>
          <div class="file">work/${escapeHtml(slot.category)}/${escapeHtml(slot.id)}.aseprite</div>
          ${st.note ? `<div class="note">디렉터 메모: ${escapeHtml(st.note)}</div>` : ''}
          ${slot.brief ? `<div class="brief">${escapeHtml(slot.brief)}</div>` : ''}
        </div>
      </div>`;
  }).join('\n');

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(contract.title)} — Art Kit 브리프</title>
<style>
  body { font-family: "Malgun Gothic", sans-serif; background:#0d0c27; color:#f5f3f0; margin:0; padding:24px; }
  h1 { margin:0 0 8px; color:#47f4e9; }
  .sub { color:#b9b8c6; margin-bottom:20px; font-size:14px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:14px; }
  .card { background:#1c1b37; border:1px solid #3a2d55; border-radius:10px; padding:12px; display:flex; gap:12px; }
  .thumbs { display:flex; flex-direction:column; gap:6px; }
  .box { width:72px; height:72px; border-radius:6px; display:flex; align-items:center; justify-content:center; border:1px solid #4e3e72; }
  .box.dark { background:#121126; }
  .box.light { background:#f0eef5; }
  .box img { max-width:64px; max-height:64px; image-rendering:pixelated; }
  .title { font-weight:700; font-size:14px; color:#fdd636; }
  .spec { font-size:12px; color:#aefbf3; margin:3px 0; }
  .file { font-family:monospace; font-size:11px; color:#cdacfa; word-break:break-all; }
  .note { margin-top:6px; background:#361d33; border-left:3px solid #f55ba6; padding:5px 8px; font-size:12px; color:#fdc7d8; }
  .brief { margin-top:5px; font-size:12px; color:#b9b8c6; }
</style>
</head>
<body>
  <h1>${escapeHtml(contract.title)} — Art Kit (${slots.length} 슬롯)</h1>
  <div class="sub">work/ 폴더의 .aseprite 파일을 Aseprite로 열어 작업한 뒤, work/ 폴더를 압축해 회신해 주세요.</div>
  <div class="grid">${cards}</div>
</body>
</html>`;
}

export function exportArtKit(project, contract, manifest, options = {}) {
  const { slotIds = null, statuses = null } = options;
  let selected = contract.slots;

  if (Array.isArray(slotIds) && slotIds.length > 0) {
    const set = new Set(slotIds);
    selected = selected.filter((s) => set.has(s.id));
  } else if (Array.isArray(statuses) && statuses.length > 0) {
    const set = new Set(statuses);
    selected = selected.filter((s) => set.has(getSlotState(manifest, s.id).status));
  }

  const entries = [];
  const kitManifest = {
    version: 1,
    slug: project.slug,
    title: contract.title,
    exportedAt: new Date().toISOString(),
    palette: contract.palette,
    slots: [],
  };

  for (const slot of selected) {
    const workPath = workAsepritePath(project, slot);
    const aseBuf = existsSync(workPath)
      ? readFileSync(workPath)
      : buildTemplateAseprite(project, contract, slot);
    const relAse = `work/${slot.category}/${slot.id}.aseprite`;
    entries.push({ name: relAse, data: aseBuf });

    const st = getSlotState(manifest, slot.id);
    kitManifest.slots.push({
      id: slot.id,
      label: slot.label,
      category: slot.category,
      format: slot.format,
      canvas: slot.canvas,
      expectedFrames: slot.expectedFrames,
      requiredLayers: slot.requiredLayers,
      file: relAse,
      status: st.status,
      note: st.note,
      brief: slot.brief,
    });
  }

  entries.push({ name: 'kit-manifest.json', data: Buffer.from(JSON.stringify(kitManifest, null, 2) + '\n', 'utf8') });
  entries.push({ name: 'palette.gpl', data: Buffer.from(buildGplPalette(project.slug, contract.palette), 'utf8') });
  entries.push({ name: 'README.txt', data: Buffer.from(buildArtistReadme(contract, selected), 'utf8') });
  entries.push({ name: 'preview.html', data: Buffer.from(buildKitPreviewHtml(contract, manifest, selected), 'utf8') });

  const zipBuf = encodeZip(entries);
  const paths = studioPaths(project);
  mkdirSync(paths.kits, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `${project.slug}-art-kit-${stamp}.zip`;
  const outPath = path.join(paths.kits, fileName);
  atomicWriteFile(outPath, zipBuf);

  return { fileName, outPath, slotCount: selected.length, bytes: zipBuf.length, zipBuf };
}

export function importArtKit(project, contract, manifest, zipBuf, options = {}) {
  const { fixAlpha = false, fixPalette = false, autoApply = false } = options;
  const entries = decodeZip(zipBuf);
  const results = [];

  for (const entry of entries) {
    const base = path.basename(entry.name);
    if (base.endsWith('.aseprite')) {
      const slotId = base.slice(0, -'.aseprite'.length);
      const slot = contract.slotsById.get(slotId);
      if (!slot) {
        results.push({ file: entry.name, slotId, skipped: true, reason: '계약에 없는 슬롯 ID' });
        continue;
      }
      // Save incoming .aseprite to work directory
      const targetAse = workAsepritePath(project, slot);
      atomicWriteFile(targetAse, entry.data);

      try {
        const compiled = compileAsepriteBuffer(project, contract, slot, entry.data, { fixAlpha, fixPalette });
        if (compiled.report.ok) {
          applyCompiledOutputs(project, slot, compiled, { stageOnly: !autoApply });
          updateSlotState(manifest, slot, {
            status: 'review',
            lastReport: compiled.report,
            stagedAt: new Date().toISOString(),
          });
        } else {
          updateSlotState(manifest, slot, { lastReport: compiled.report });
        }
        results.push({
          file: entry.name,
          slotId,
          ok: compiled.report.ok,
          applied: compiled.report.ok && autoApply,
          staged: compiled.report.ok && !autoApply,
          rejects: compiled.report.rejects,
          warnings: compiled.report.warnings,
        });
      } catch (err) {
        results.push({ file: entry.name, slotId, ok: false, error: err.message });
      }
    } else if (base.endsWith('.png')) {
      const assetId = base.slice(0, -'.png'.length);
      const slot = contract.slots.find((s) => s.assetIds.includes(assetId));
      if (!slot) continue;
      try {
        const res = replaceSinglePng(project, contract, slot, assetId, entry.data, {
          fixAlpha,
          fixPalette,
          stageOnly: !autoApply,
        });
        if (res.report.ok) {
          updateSlotState(manifest, slot, {
            status: 'review',
            lastReport: res.report,
            stagedAt: new Date().toISOString(),
          });
        }
        results.push({
          file: entry.name,
          slotId: slot.id,
          assetId,
          ok: res.report.ok,
          applied: Boolean(res.applied),
          staged: Boolean(res.staged),
          rejects: res.report.rejects,
          warnings: res.report.warnings,
        });
      } catch (err) {
        results.push({ file: entry.name, slotId: slot.id, assetId, ok: false, error: err.message });
      }
    }
  }

  saveManifest(project, manifest);
  return {
    total: results.length,
    passed: results.filter((r) => r.ok).length,
    rejected: results.filter((r) => !r.ok && !r.skipped).length,
    results,
  };
}
