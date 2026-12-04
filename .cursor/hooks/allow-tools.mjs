#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { decide, NODE_E_HINT, REMOVE_HINT } from './allow.mjs';
import { boundRun, ROOT } from './run-state.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

let command = '';
let conversationId = '';
try {
  const payload = JSON.parse(input);
  command = String(payload.command ?? '');
  conversationId = String(payload.conversation_id ?? '');
} catch {}

const runStart = command.match(/(?:ledger\.mjs|npm run ledger --)\s+run-start\s+([a-z][a-z0-9-]{1,40})\b/);
if (runStart && conversationId) {
  const studio = path.join(ROOT, 'projects', runStart[1], '.studio');
  if (existsSync(studio)) writeFileSync(path.join(studio, 'run-binding.json'), JSON.stringify({ conversationId, at: new Date().toISOString() }));
}

const decision = decide(command);
const out = { permission: decision };
if (decision === 'deny') {
  out.user_message = 'node -e 코드가 PowerShell 에서 깨질 수 있어 막았습니다.';
  out.agent_message = NODE_E_HINT;
} else if (decision === 'ask' && boundRun(conversationId)) {
  out.permission = 'deny';
  out.user_message = '실행 구간에서 보호 폴더를 지우는 명령을 막았습니다.';
  out.agent_message = REMOVE_HINT;
}
process.stdout.write(JSON.stringify(out));
