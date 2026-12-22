import { existsSync, readFileSync, statSync } from 'node:fs';

import { atomicWriteFile, studioPaths } from './state.mjs';

let seq = 1;

export function pingAssetReload(project, assetIds = [], reason = 'art-studio') {
  const paths = studioPaths(project);
  const payload = {
    seq: ++seq,
    at: Date.now(),
    reason,
    assets: [...new Set(assetIds)],
  };
  atomicWriteFile(paths.reloadFlag, JSON.stringify(payload, null, 2) + '\n');
  return payload;
}

export async function sendGameCommand(project, cmd, args = {}, { timeoutMs = 2500 } = {}) {
  const paths = studioPaths(project);
  const id = `${Date.now()}_${++seq}`;
  const payload = { id, cmd, args, at: Date.now() };
  atomicWriteFile(paths.cmdFile, JSON.stringify(payload, null, 2) + '\n');

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(paths.ackFile)) {
      try {
        const ack = JSON.parse(readFileSync(paths.ackFile, 'utf8'));
        if (ack.id === id) return ack;
      } catch {
        // File may still be flushing; retry next tick
      }
    }
    await new Promise((r) => setTimeout(r, 60));
  }

  return {
    id,
    ok: false,
    offline: true,
    error: '실행 중인 게임 응답이 없습니다. 게임(play.cmd)을 켠 뒤 다시 시도하세요.',
  };
}

export function getLiveGameStatus(project) {
  const paths = studioPaths(project);
  if (!existsSync(paths.ackFile)) return { connected: false, lastSeenAt: null };
  try {
    const stat = statSync(paths.ackFile);
    const ack = JSON.parse(readFileSync(paths.ackFile, 'utf8'));
    const ageMs = Date.now() - stat.mtimeMs;
    return {
      connected: ageMs < 60_000,
      lastSeenAt: new Date(stat.mtimeMs).toISOString(),
      commands: ack.commands ?? [],
      snapshot: ack.snapshot ?? null,
    };
  } catch {
    return { connected: false, lastSeenAt: null };
  }
}
