#!/usr/bin/env node
import { decideEdit } from './guard.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

let payload = {};
try {
  payload = JSON.parse(input);
} catch {}

const { permission, reason } = decideEdit(payload.tool_name, payload.tool_input);
const out = { permission, decision: permission };
if (permission === 'deny') {
  out.reason = reason;
  out.user_message = reason;
  out.agent_message = reason;
}
process.stdout.write(JSON.stringify(out));
