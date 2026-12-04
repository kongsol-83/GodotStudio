#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { boundRun, CONTINUE_ACTIONS, followupFor, ledgerCli, NO_PROGRESS_LIMIT, ROOT, signature } from './run-state.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

let payload = {};
try {
  payload = JSON.parse(input);
} catch {}

function done(out = {}) {
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

if (payload.status && payload.status !== 'completed') done();

const bound = boundRun(payload.conversation_id);
if (!bound) done();

const { out: next } = ledgerCli(['next', bound.slug]);
if (!next || !CONTINUE_ACTIONS.has(next.action)) done();

const stateFile = path.join(ROOT, 'projects', bound.slug, '.studio', 'continue-state.json');
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { signature: null, repeats: 0 };
const sig = signature(next);
state.repeats = state.signature === sig ? state.repeats + 1 : 0;
state.signature = sig;
state.at = new Date().toISOString();
writeFileSync(stateFile, JSON.stringify(state, null, 2));
if (state.repeats >= NO_PROGRESS_LIMIT) done();

done({ followup_message: followupFor(bound.slug, next) });
