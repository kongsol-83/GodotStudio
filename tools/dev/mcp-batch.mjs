// 사용법: node tools/dev/mcp-batch.mjs <json 파일> godot-ai 도구 여러 개를 한 세션에서 차례로 부른다. 파일은 [{"tool":"...","args":{...}}] 배열이고 하나가 실패하면 거기서 멈춘다
import { readFileSync } from 'node:fs';
import { openGodotAi, toolText } from '../lib/mcpclient.mjs';

const file = process.argv[2];
if (!file) {
  console.error('사용법: node tools/dev/mcp-batch.mjs <json 파일>');
  process.exit(2);
}
const calls = JSON.parse(readFileSync(file, 'utf8'));
const session = await openGodotAi();
let code = 0;
try {
  for (const { tool, args } of calls) {
    const result = await session.callTool(tool, args ?? {}, 120000);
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
