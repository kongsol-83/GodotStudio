#!/usr/bin/env node
import { boundRun } from './run-state.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

let payload = {};
try {
  payload = JSON.parse(input);
} catch {}

const QUESTION_TOOL = /^(AskQuestion|ask_?question|AskUserQuestion)$/i;

let out = { permission: 'allow' };
if (QUESTION_TOOL.test(String(payload.tool_name ?? '')) && boundRun(payload.conversation_id)) {
  const reason = '실행 구간(/gds-run)에서는 CD 에게 묻지 않습니다. 설계 결정은 gds-game-director 에게, 구조 결정은 gds-tech-director 에게 넘기세요. CD 영역의 결정도 디렉터가 추천안으로 정하고 decisions.md 에 [CD 영역] 표시와 뒤집는 방법을 남긴 뒤 계속하세요.';
  out = { permission: 'deny', decision: 'deny', reason, user_message: reason, agent_message: reason };
}
process.stdout.write(JSON.stringify(out));
