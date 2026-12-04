import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

function readText(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

export function archiveHandoff(studio, { at, subagent = '' }) {
  const text = readText(path.join(studio, 'handoff.md')).trim();
  const log = path.join(studio, 'handoff-log.md');
  if (!text || readText(log).trimEnd().endsWith(text)) return false;
  appendFileSync(log, `\n<!-- ${at} ${subagent ?? ''} -->\n${text}\n`);
  return true;
}
