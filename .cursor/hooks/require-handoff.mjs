#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';

import {
  archiveHandoff,
  expectsHandoff,
  handoffRequest,
  isResearcher,
  researchBriefs,
  researchEntries,
  researchFollowup,
  ROOT,
  subagentRun,
} from './run-state.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

let payload = {};
try {
  payload = JSON.parse(input);
} catch {}

let out = {};
const run = subagentRun(payload);
if (run) {
  const studio = path.join(ROOT, 'projects', run.slug, '.studio');
  const handoff = path.join(studio, 'handoff.md');
  const startedAt = Date.now() - Number(payload.duration_ms ?? 0);
  const at = new Date().toISOString();
  const expected = expectsHandoff(run.ledger, payload);
  const touched = (payload.modified_files ?? []).some((f) => /[\\/]\.studio[\\/]handoff\.md$/i.test(String(f)));
  const updated = existsSync(handoff) && (touched || statSync(handoff).mtimeMs >= startedAt);
  if (updated) archiveHandoff(studio, { at, subagent: payload.subagent_type });
  const entry = {
    at,
    subagent: payload.subagent_type,
    description: payload.description,
    status: payload.status,
    durationMs: payload.duration_ms,
    handoffExpected: expected,
    handoffUpdated: updated,
  };
  appendFileSync(path.join(studio, 'runlog.jsonl'), JSON.stringify(entry) + '\n');
  if (expected && !updated && payload.status === 'completed' && !Number(payload.loop_count ?? 0)) {
    out = { followup_message: handoffRequest(run.slug) };
  }
}
if (isResearcher(payload)) {
  const briefs = researchBriefs(payload);
  for (const { slug, entry } of researchEntries(payload, briefs)) {
    const studio = path.join(ROOT, 'projects', slug, '.studio');
    mkdirSync(studio, { recursive: true });
    appendFileSync(path.join(studio, 'research-log.jsonl'), JSON.stringify(entry) + '\n');
  }
  const message = researchFollowup(payload, briefs);
  if (message) out = { followup_message: message };
}
process.stdout.write(JSON.stringify(out));
