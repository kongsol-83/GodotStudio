import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const WIN_CANDIDATES = [
  'C:/Program Files (x86)/Steam/steamapps/common/Aseprite/Aseprite.exe',
  'C:/Program Files/Steam/steamapps/common/Aseprite/Aseprite.exe',
  'D:/SteamLibrary/steamapps/common/Aseprite/Aseprite.exe',
  'E:/SteamLibrary/steamapps/common/Aseprite/Aseprite.exe',
  'C:/Program Files/Aseprite/Aseprite.exe',
  'C:/Program Files (x86)/Aseprite/Aseprite.exe',
  ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Aseprite', 'Aseprite.exe')] : []),
];

const MAC_CANDIDATES = [
  '/Applications/Aseprite.app/Contents/MacOS/aseprite',
  ...(process.env.HOME ? [path.join(process.env.HOME, 'Library/Application Support/Steam/steamapps/common/Aseprite/Aseprite.app/Contents/MacOS/aseprite')] : []),
];

const LINUX_CANDIDATES = [
  '/usr/bin/aseprite',
  '/usr/local/bin/aseprite',
  ...(process.env.HOME ? [path.join(process.env.HOME, '.local/share/Steam/steamapps/common/Aseprite/aseprite')] : []),
];

export function detectAseprite(configuredPath = '') {
  const explicit = [configuredPath, process.env.ASEPRITE_PATH]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  for (const candidate of explicit) {
    if (existsSync(candidate)) {
      return { installed: true, path: path.resolve(candidate), source: 'configured' };
    }
  }

  const whichCmd = process.platform === 'win32' ? 'where' : 'which';
  const probe = spawnSync(whichCmd, ['aseprite'], { encoding: 'utf8', windowsHide: true });
  if (probe.status === 0 && probe.stdout.trim()) {
    const first = probe.stdout.trim().split(/\r?\n/)[0].trim();
    if (existsSync(first)) {
      return { installed: true, path: first, source: 'path' };
    }
  }

  const list = process.platform === 'win32'
    ? WIN_CANDIDATES
    : process.platform === 'darwin'
      ? MAC_CANDIDATES
      : LINUX_CANDIDATES;

  for (const candidate of list) {
    if (existsSync(candidate)) {
      return { installed: true, path: path.resolve(candidate), source: 'auto' };
    }
  }

  return { installed: false, path: '', source: 'none' };
}

export function openInAseprite(filePath, configuredPath = '') {
  const info = detectAseprite(configuredPath);
  const target = path.resolve(filePath);
  if (!existsSync(target)) {
    return { ok: false, error: `파일이 없습니다: ${target}`, aseprite: info };
  }

  if (info.installed) {
    const child = spawn(info.path, [target], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return { ok: true, launched: 'aseprite', executable: info.path, file: target };
  }

  // Fallback: open containing folder / OS default association if user wants to open manually
  return {
    ok: false,
    needsAseprite: true,
    error: 'PC에서 Aseprite 실행 파일을 찾지 못했습니다. 상단 설정에서 Aseprite.exe 경로를 지정하거나 .aseprite 파일을 내려받아 편집하세요.',
    file: target,
    aseprite: info,
  };
}

export function revealInExplorer(filePath) {
  const target = path.resolve(filePath);
  if (!existsSync(target)) return { ok: false, error: `경로가 없습니다: ${target}` };
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [`/select,${target}`], { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, target };
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'darwin' ? ['-R', target] : [path.dirname(target)];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return { ok: true, target };
}

export function runAsepriteBatch(args, configuredPath = '') {
  const info = detectAseprite(configuredPath);
  if (!info.installed) return { ok: false, error: 'Aseprite 실행 파일을 찾을 수 없습니다' };
  const res = spawnSync(info.path, ['-b', ...args], { encoding: 'utf8', windowsHide: true });
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}
