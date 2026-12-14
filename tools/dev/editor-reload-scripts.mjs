// 사용법: node tools/dev/editor-reload-scripts.mjs <slug> 떠 있는 에디터가 파일 도구로 고친 스크립트를 다시 읽게 한다. class_name 스크립트부터 내용을 바꾸지 않는 script_patch 로 건드리고, 오류가 남으면 전체 스캔으로 전역 클래스 표에 올린 뒤 다시 읽힌다. 끝까지 남은 파싱 오류를 내고 종료 코드 1 이다
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openGodotAi, sessionIdFor, toolText } from '../lib/mcpclient.mjs';

const slug = process.argv[2];
if (!slug) {
  console.error('사용법: node tools/dev/editor-reload-scripts.mjs <slug>');
  process.exit(2);
}
const gameDir = path.resolve('projects', slug, 'game');
const MAX_PASSES = 4;

function scripts(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'addons') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) scripts(full, out);
    else if (entry.name.endsWith('.gd')) out.push(full);
  }
  return out;
}

const files = scripts(gameDir)
  .map((full) => {
    const text = readFileSync(full, 'utf8').replace(/^\ufeff/, '');
    const first = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
    return {
      full,
      raw: readFileSync(full),
      body: text.replace(/\r/g, ''),
      res: 'res://' + path.relative(gameDir, full).split(path.sep).join('/'),
      first,
      named: /^class_name\s+\w+/m.test(text),
    };
  })
  .filter((file) => file.first !== '')
  .sort((a, b) => Number(b.named) - Number(a.named) || a.res.localeCompare(b.res));

const projectName = (readFileSync(path.join(gameDir, 'project.godot'), 'utf8').match(/^config\/name="(.*)"$/m) ?? [])[1] ?? '';

const session = await openGodotAi();
let code = 0;
try {
  // 에디터가 여럿 떠 있을 수 있다. 이 게임의 세션을 찾아 호출마다 싣는다. 다른 게임의 에디터면 같은 경로의 스크립트를 건드리게 된다
  let sessionId = '';
  try {
    sessionId = await sessionIdFor(session, slug);
  } catch (e) {
    console.error(`${e.message}. 아무것도 건드리지 않았습니다`);
    session.close();
    process.exit(3);
  }
  const stateText = toolText(await session.callTool('editor_state', { session_id: sessionId }, 30000));
  let editorProject = null;
  try {
    editorProject = JSON.parse(stateText).project_name ?? null;
  } catch {
    editorProject = null;
  }
  if (!projectName || editorProject !== projectName) {
    console.error(`세션 ${sessionId} 의 에디터가 ${slug} 의 것이 아닙니다(에디터: ${editorProject ?? '연결 없음'}, 기대: ${projectName}). 아무것도 건드리지 않았습니다`);
    session.close();
    process.exit(3);
  }
  let before = Infinity;
  const restored = [];
  for (let pass = 1; pass <= MAX_PASSES; pass += 1) {
    const broken = [];
    for (const file of files) {
      const result = await session.callTool(
        'script_patch',
        { path: file.res, old_text: file.first, new_text: file.first, replace_all: true, session_id: sessionId },
        120000,
      );
      // 에디터가 메모리의 옛 사본에 패치를 얹어 저장하면 디스크의 새 내용이 사라진다. 달라졌으면 읽어 둔 내용으로 되돌린다
      if (readFileSync(file.full, 'utf8').replace(/^\ufeff/, '').replace(/\r/g, '') !== file.body) {
        writeFileSync(file.full, file.raw);
        if (!restored.includes(file.res)) restored.push(file.res);
      }
      const text = toolText(result);
      let data = {};
      try {
        data = JSON.parse(text);
      } catch {
        data = { diagnostics: [{ line: 0, text: text.slice(0, 200) }] };
      }
      const diagnostics = data.diagnostics ?? [];
      if (result.isError || diagnostics.length > 0) {
        broken.push({ res: file.res, lines: diagnostics.map((d) => `${d.line} ${d.text}`) });
      }
    }
    console.log(`${pass}번째: 스크립트 ${files.length}개 가운데 오류가 남은 것 ${broken.length}개`);
    // 건드린 class_name 스크립트는 전체 스캔을 한 번 돌아야 전역 클래스 표에 오른다
    if (broken.length > 0) await session.callTool('filesystem_manage', { op: 'scan', params: {}, session_id: sessionId }, 120000);
    if (broken.length === 0 || (broken.length >= before && pass > 2) || pass === MAX_PASSES) {
      for (const item of broken) {
        console.log(item.res);
        for (const line of item.lines) console.log('  ' + line);
      }
      code = broken.length === 0 ? 0 : 1;
      break;
    }
    before = broken.length;
  }
  if (restored.length > 0) {
    await session.callTool('filesystem_manage', { op: 'scan', params: {}, session_id: sessionId }, 120000);
    console.log(`에디터가 옛 내용으로 덮어써서 디스크 내용으로 되돌린 스크립트 ${restored.length}개: ${restored.join(', ')}`);
  }
} finally {
  session.close();
}
process.exitCode = code;
