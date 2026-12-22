import { existsSync, mkdirSync, readFileSync, watch } from 'node:fs';
import path from 'node:path';

import { applyCompiledOutputs, compileAsepriteBuffer } from './compiler.mjs';
import { getSlotState, loadManifest, saveManifest, studioPaths, updateSlotState } from './state.mjs';

export function startWorkWatcher(project, getContract, onEvent = () => {}) {
  const paths = studioPaths(project);
  mkdirSync(paths.work, { recursive: true });

  const timers = new Map();
  const suppressUntil = new Map();

  const processFile = (filename) => {
    if (!filename || !filename.endsWith('.aseprite')) return;
    const slotId = filename.slice(0, -'.aseprite'.length);
    const fullPath = path.join(paths.work, filename);
    if (!existsSync(fullPath)) return;
    if ((suppressUntil.get(slotId) ?? 0) > Date.now()) return;

    const contract = getContract();
    const slot = contract.slotsById.get(slotId);
    if (!slot) return;

    let buf;
    try {
      buf = readFileSync(fullPath);
    } catch {
      return;
    }

    const manifest = loadManifest(project);
    const prev = getSlotState(manifest, slotId);

    try {
      const compiled = compileAsepriteBuffer(project, contract, slot, buf, {
        fixAlpha: Boolean(manifest.settings.autoFixAlpha),
        fixPalette: Boolean(manifest.settings.autoFixPalette),
      });

      let applied = false;
      if (compiled.report.ok) {
        const stageOnly = !manifest.settings.autoApplyOnPass;
        applyCompiledOutputs(project, slot, compiled, { stageOnly });
        applied = !stageOnly;
      }

      const nextStatus = compiled.report.ok
        ? (prev.status === 'approved' ? 'review' : (prev.status === 'draft' || prev.status === 'todo' ? 'wip' : prev.status))
        : prev.status;

      const updated = updateSlotState(manifest, slot, {
        status: nextStatus,
        lastReport: compiled.report,
        stagedAt: compiled.report.ok ? new Date().toISOString() : prev.stagedAt,
      });
      saveManifest(project, manifest);

      onEvent({
        type: 'slot_compiled',
        slotId,
        ok: compiled.report.ok,
        applied,
        report: compiled.report,
        state: updated,
        at: new Date().toISOString(),
      });
    } catch (err) {
      const errReport = {
        ok: false,
        rejects: [{ code: 'PARSE_ERROR', message: `Aseprite 파싱 오류: ${err.message}` }],
        warnings: [],
        metrics: {},
      };
      const updated = updateSlotState(manifest, slot, { lastReport: errReport });
      saveManifest(project, manifest);
      onEvent({
        type: 'slot_compiled',
        slotId,
        ok: false,
        applied: false,
        report: errReport,
        state: updated,
        at: new Date().toISOString(),
      });
    }
  };

  const watcher = watch(paths.work, (_eventType, filename) => {
    if (!filename || !String(filename).endsWith('.aseprite')) return;
    const name = String(filename);
    clearTimeout(timers.get(name));
    timers.set(
      name,
      setTimeout(() => {
        timers.delete(name);
        processFile(name);
      }, 220),
    );
  });

  return {
    suppress(slotId, ms = 800) {
      suppressUntil.set(slotId, Date.now() + ms);
    },
    close() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      watcher.close();
    },
  };
}
