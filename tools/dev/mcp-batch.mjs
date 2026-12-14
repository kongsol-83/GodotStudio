// 사용법: node tools/dev/mcp-batch.mjs <json 파일> [slug] godot-ai 도구 여러 개를 한 세션에서 차례로 부른다. 파일은 [{"tool":"...","args":{...}}] 배열이고 하나가 실패하면 거기서 멈춘다. slug 를 주면 그 게임의 에디터로만 보낸다(에디터가 여럿 떠 있을 때는 꼭 준다)
import { readFileSync } from 'node:fs';
import { openGodotAi, scriptGuard, sessionIdFor, toolText } from '../lib/mcpclient.mjs';

const file = process.argv[2];
const slug = process.argv[3];
if (!file) {
  console.error('사용법: node tools/dev/mcp-batch.mjs <json 파일> [slug]');
  process.exit(2);
}
const calls = JSON.parse(readFileSync(file, 'utf8'));
const session = await openGodotAi();
let code = 0;
try {
  const sessionId = slug ? await sessionIdFor(session, slug) : null;
  for (const { tool, args } of calls) {
    const sent = sessionId ? { ...(args ?? {}), session_id: sessionId } : (args ?? {});
    const restore = slug ? scriptGuard(slug, tool) : () => [];
    const result = await session.callTool(tool, sent, 120000);
    restore();
    console.log(`${result.isError ? 'FAIL' : 'OK'} ${tool} ${JSON.stringify(args ?? {})}`);
    console.log(toolText(result));
    if (result.isError) {
      code = 1;
      break;
    }
  }
} finally {
  session.close();
}
process.exitCode = code;
