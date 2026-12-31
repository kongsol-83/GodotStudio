import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const COMMIT_SEP = '\x1e';
const FIELD_SEP = '\x1f';

const NOISE_TYPES = new Set(['chore', 'ci', 'docs', 'test', 'build', 'revert']);
const FEATURE_TYPES = new Set(['feat', 'feature', 'add']);
const IMPROVE_TYPES = new Set(['perf', 'polish', 'ui', 'ux', 'balance', 'style', 'refactor', 'improve']);
const FIX_TYPES = new Set(['fix', 'bugfix', 'hotfix', 'bug']);

const NOISE_PATTERNS = [
  /^merge\b/i,
  /^wip\b/i,
  /push-log/i,
  /art-studio/i,
  /github actions/i,
  /code-signing/i,
  /^\s*chore(\([^)]*\))?:/i,
];

const DEMO_SPOILER_PATTERNS = [
  /\b(t2_|t3_|ending|endings\.csv|boss|final_act|heist)\b/i,
  /(완전체|엔딩\s*CG|엔딩\s*2막|후반\s*구역|2~8구역)/,
];

export function resolveRepoDir(projectRoot, studioRoot) {
  if (existsSync(path.join(projectRoot, '.git'))) return projectRoot;
  if (existsSync(path.join(studioRoot, '.git'))) return studioRoot;
  return projectRoot;
}

export function runGit(repoDir, args) {
  try {
    return execFileSync('git', ['-C', repoDir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

export function readEnvKey(studioRoot, projectRoot, names = ['GEMINI_API_KEY', 'GOOGLE_API_KEY']) {
  for (const name of names) {
    if (process.env[name]?.trim()) return process.env[name].trim();
  }
  const envFiles = [
    path.join(projectRoot, '.env'),
    path.join(studioRoot, '.env'),
  ];
  for (const file of envFiles) {
    if (!existsSync(file)) continue;
    const raw = readFileSync(file, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
      if (!m) continue;
      if (names.includes(m[1])) {
        const val = m[2].replace(/^['"]|['"]$/g, '').trim();
        if (val) return val;
      }
    }
  }
  return '';
}

export function loadState(projectRoot) {
  const file = path.join(projectRoot, 'docs', 'patch-notes', '.state.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

export function saveState(projectRoot, patch) {
  const dir = path.join(projectRoot, 'docs', 'patch-notes');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.state.json');
  const prev = loadState(projectRoot);
  const next = { ...prev, ...patch };
  writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

export function findLatestTag(repoDir, channel = 'demo', excludeRef = '') {
  const pattern = channel === 'demo' ? 'demo-v*' : 'v*';
  const raw = runGit(repoDir, ['tag', '--list', pattern, '--sort=-creatordate']);
  const tags = raw ? raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  for (const t of tags) {
    if (excludeRef && t === excludeRef) continue;
    return t;
  }
  return '';
}

export function resolveBaseRef({ repoDir, projectRoot, channel = 'demo', explicitFrom = '', toRef = 'HEAD' }) {
  if (explicitFrom) return { ref: explicitFrom, source: 'flag' };
  const currentTag = runGit(repoDir, ['describe', '--tags', '--exact-match', toRef]);
  const tag = findLatestTag(repoDir, channel, currentTag);
  if (tag) return { ref: tag, source: 'tag' };
  const state = loadState(projectRoot);
  const stateKey = channel === 'demo' ? 'lastDemoCommit' : 'lastReleaseCommit';
  if (state[stateKey]) {
    const valid = runGit(repoDir, ['rev-parse', '--verify', `${state[stateKey]}^{commit}`]);
    if (valid) return { ref: state[stateKey], source: 'state' };
  }
  return { ref: '', source: 'recent' };
}

export function parseConventionalSubject(subject) {
  const clean = String(subject ?? '').trim();
  const m = clean.match(/^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/);
  if (!m) {
    return { type: '', scope: '', breaking: false, summary: clean };
  }
  return {
    type: m[1].toLowerCase(),
    scope: (m[2] ?? '').trim().toLowerCase(),
    breaking: Boolean(m[3]),
    summary: m[4].trim(),
  };
}

export function collectGitCommits({ repoDir, fromRef = '', toRef = 'HEAD', limit = 30 }) {
  const range = fromRef ? `${fromRef}..${toRef}` : toRef;
  const fmt = `%H${FIELD_SEP}%h${FIELD_SEP}%cs${FIELD_SEP}%s${FIELD_SEP}%b${COMMIT_SEP}`;
  const args = ['log', range, `--pretty=format:${fmt}`];
  if (!fromRef) args.push('-n', String(limit));
  const raw = runGit(repoDir, args);
  if (!raw) return [];
  const commits = [];
  for (const chunk of raw.split(COMMIT_SEP)) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const [hash = '', shortHash = '', date = '', subject = '', body = ''] = trimmed.split(FIELD_SEP);
    if (!hash || !subject) continue;
    const parsed = parseConventionalSubject(subject);
    commits.push({
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      date: date.trim(),
      subject: subject.trim(),
      body: (body ?? '').trim(),
      ...parsed,
    });
  }
  return commits;
}

export function collectPushLogEntries(projectRoot, sinceDate = '', maxEntries = 6) {
  const file = path.join(projectRoot, 'docs', 'push-log.md');
  if (!existsSync(file)) return [];
  const raw = readFileSync(file, 'utf8');
  const sections = raw.split(/^###\s+/m).slice(1);
  const out = [];
  for (const sec of sections) {
    const lines = sec.split(/\r?\n/);
    const header = (lines[0] ?? '').trim();
    const dateMatch = header.match(/(\d{4}-\d{2}-\d{2})/);
    const entryDate = dateMatch ? dateMatch[1] : '';
    if (sinceDate && entryDate && entryDate < sinceDate) continue;
    const summaryLine = lines.find((l) => /^\s*-\s*\*\*요약\*\*:/.test(l)) ?? '';
    const summary = summaryLine.replace(/^\s*-\s*\*\*요약\*\*:\s*/, '').trim();
    if (summary) out.push({ date: entryDate, header, summary });
    if (out.length >= maxEntries) break;
  }
  return out;
}

export function categorizeCommits(commits, { demo = false } = {}) {
  const features = [];
  const improvements = [];
  const fixes = [];
  const skipped = [];
  const seen = new Set();

  for (const c of commits) {
    const fullText = `${c.subject}\n${c.body}`;
    if (NOISE_TYPES.has(c.type) && !c.breaking) {
      skipped.push(c);
      continue;
    }
    if (NOISE_PATTERNS.some((re) => re.test(c.subject))) {
      skipped.push(c);
      continue;
    }
    if (demo && DEMO_SPOILER_PATTERNS.some((re) => re.test(fullText))) {
      skipped.push(c);
      continue;
    }
    const key = c.summary.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const entry = {
      hash: c.shortHash,
      scope: c.scope,
      raw: c.summary,
      ko: c.summary,
      en: c.summary,
    };

    if (FIX_TYPES.has(c.type)) fixes.push(entry);
    else if (FEATURE_TYPES.has(c.type)) features.push(entry);
    else if (IMPROVE_TYPES.has(c.type)) improvements.push(entry);
    else improvements.push(entry);
  }

  return { features, improvements, fixes, skipped };
}

function splitPushLogClauses(summary) {
  const clean = String(summary ?? '').replace(/\.$/, '').trim();
  if (!clean) return [];
  const out = [];
  let cur = '';
  let depth = 0;
  for (const ch of clean) {
    if (ch === '(' || ch === '[' || ch === '「') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '」') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter((s) => !/(워크플로|\.yml|push-log|테스트)/i.test(s));
}

export function buildDeterministicNotes({
  gameName = 'Crow-Coded',
  gameNameKo = '까마-디',
  channel = 'demo',
  version = '',
  dateStr = new Date().toISOString().slice(0, 10),
  categorized,
  pushLogs = [],
}) {
  const isDemo = channel === 'demo';
  const verTag = version ? ` ${version}` : ` (${dateStr})`;
  let features = categorized.features.map((x) => ({ ko: x.ko, en: x.en }));
  let improvements = categorized.improvements.map((x) => ({ ko: x.ko, en: x.en }));
  let fixes = categorized.fixes.map((x) => ({ ko: x.ko, en: x.en }));

  // 로컬 오프라인(규칙 기반) 시 커밋 제목이 영문 위주이고 push-log.md에 한국어 요약이 있으면 한국어 항목을 자동 보강한다
  const allItems = [...features, ...improvements, ...fixes];
  const hasHangulCommit = allItems.some((it) => /[가-힣]/.test(it.ko));
  if (!hasHangulCommit && pushLogs.length > 0) {
    const koFeatures = [];
    const koImprovements = [];
    const koFixes = [];
    for (const clause of splitPushLogClauses(pushLogs[0].summary)) {
      if (/(버그|수정|끊김|깜빡임|순간이동|제거)/.test(clause)) koFixes.push(clause);
      else if (/(추가|반영|지원|분기|독립성)/.test(clause)) koFeatures.push(clause);
      else koImprovements.push(clause);
    }
    if (koFeatures.length + koImprovements.length + koFixes.length > 0) {
      const mergeLang = (koArr, enArr) => {
        const len = Math.max(koArr.length, enArr.length);
        const res = [];
        for (let i = 0; i < len; i++) {
          const ko = koArr[i] ?? '';
          const en = enArr[i]?.en ?? '';
          if (ko || en) res.push({ ko, en });
        }
        return res;
      };
      features = mergeLang(koFeatures, features);
      improvements = mergeLang(koImprovements, improvements);
      fixes = mergeLang(koFixes, fixes);
    }
  }

  return {
    title_ko: `${gameNameKo}${isDemo ? ' 데모' : ''} 업데이트${verTag}`,
    title_en: `${gameName}${isDemo ? ' Demo' : ''} Update${verTag}`,
    intro_ko: isDemo
      ? '까마-디 데모를 플레이해 주셔서 감사합니다! 보내주신 피드백을 바탕으로 이번 업데이트를 반영했습니다.'
      : '까마-디를 플레이해 주셔서 감사합니다! 이번 업데이트의 주요 변경 사항을 안내해 드립니다.',
    intro_en: isDemo
      ? 'Thank you for playing the Crow-Coded Demo! Here is what is new and improved in this update.'
      : 'Thank you for playing Crow-Coded! Here are the highlights of this update.',
    features,
    improvements,
    fixes,
    aiRefined: false,
    model: 'rule-based',
  };
}

export async function refineNotesWithGemini({
  apiKey,
  modelOverride = '',
  gameName = 'Crow-Coded',
  gameNameKo = '까마-디',
  channel = 'demo',
  version = '',
  dateStr = new Date().toISOString().slice(0, 10),
  commits = [],
  pushLogs = [],
  categorized,
}) {
  const fallback = buildDeterministicNotes({ gameName, gameNameKo, channel, version, dateStr, categorized, pushLogs });
  if (!apiKey) return fallback;

  const isDemo = channel === 'demo';
  const commitLines = commits
    .slice(0, 40)
    .map((c) => `- [${c.shortHash}] (${c.date}) ${c.subject}${c.body ? ' | ' + c.body.slice(0, 180).replace(/\s+/g, ' ') : ''}`)
    .join('\n');
  const pushLines = pushLogs
    .slice(0, 5)
    .map((p) => `- (${p.date}) ${p.summary.slice(0, 320)}`)
    .join('\n');

  const prompt = [
    `당신은 인디 게임 '${gameNameKo} (${gameName})'의 Steam 패치노트 에디터입니다.`,
    `대상 빌드: ${isDemo ? 'Steam Demo (데모 공개 빌드)' : 'Steam Full Release (본편)'}`,
    `버전/날짜: ${version || dateStr}`,
    '',
    '작성 규칙:',
    '1. 개발자용 내부 용어(파일명 .gd/.csv/.exe, 함수명, 테스트명, 리팩터링, 린트, Win32 API 등)를 절대 노출하지 말고, 플레이어가 체감하는 변화로 따뜻하고 명쾌하게 다시 쓰세요.',
    '2. 한국어(ko)와 자연스러운 영어(en)를 모두 작성하세요.',
    isDemo
      ? '3. 데모 빌드이므로 본편 전용 후반부 콘텐츠·스포일러(엔딩, 후반 구역, 완전체 스포일러 등)는 언급하지 마세요.'
      : '3. 중복되는 자잘한 수정은 하나의 알기 쉬운 항목으로 묶어 3~10개 내외로 간결하게 정리하세요.',
    '4. 각 항목은 불릿 기호 없이 깔끔한 한 문장으로 작성하고, 변경이 없는 카테고리는 빈 배열 []로 두세요.',
    '5. 반드시 아래 JSON 스키마로만 응답하세요:',
    '{"title_ko":"...","title_en":"...","intro_ko":"1~2문장","intro_en":"1-2 sentences","features":[{"ko":"...","en":"..."}],"improvements":[{"ko":"...","en":"..."}],"fixes":[{"ko":"...","en":"..."}]}',
    '',
    '=== Git 커밋 목록 ===',
    commitLines || '(커밋 없음)',
    '',
    '=== 최근 푸시 로그 요약 ===',
    pushLines || '(푸시 로그 없음)',
  ].join('\n');

  const candidates = [
    ...new Set([
      modelOverride,
      process.env.GEMINI_PATCHNOTES_MODEL,
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ].filter(Boolean)),
  ];

  for (const model of candidates) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      if (!text) continue;
      const parsed = JSON.parse(text);
      const normList = (arr) =>
        Array.isArray(arr)
          ? arr
              .map((it) => ({ ko: String(it?.ko ?? '').trim(), en: String(it?.en ?? '').trim() }))
              .filter((it) => it.ko || it.en)
          : [];
      const features = normList(parsed.features);
      const improvements = normList(parsed.improvements);
      const fixes = normList(parsed.fixes);
      if (features.length + improvements.length + fixes.length === 0) continue;
      return {
        title_ko: String(parsed.title_ko ?? fallback.title_ko).trim() || fallback.title_ko,
        title_en: String(parsed.title_en ?? fallback.title_en).trim() || fallback.title_en,
        intro_ko: String(parsed.intro_ko ?? fallback.intro_ko).trim() || fallback.intro_ko,
        intro_en: String(parsed.intro_en ?? fallback.intro_en).trim() || fallback.intro_en,
        features,
        improvements,
        fixes,
        aiRefined: true,
        model,
      };
    } catch {
      continue;
    }
  }
  return fallback;
}

export function renderSteamBBCode(notes, lang = 'ko', { buildId = '', version = '' } = {}) {
  const isKo = lang === 'ko';
  const intro = isKo ? notes.intro_ko : notes.intro_en;
  const labels = isKo
    ? { features: '새로운 기능', improvements: '개선 사항', fixes: '버그 수정', footer: '플레이 중 버그나 의견이 있다면 게임 내 피드백 창이나 커뮤니티에 남겨주세요!' }
    : { features: 'New Features', improvements: 'Improvements', fixes: 'Bug Fixes', footer: 'Found a bug or have feedback? Let us know via the in-game feedback menu or Steam Discussions!' };

  const out = [];
  if (intro) out.push(intro, '');

  const pushSec = (heading, items) => {
    const lines = (items ?? []).map((item) => (isKo ? item.ko : item.en) || '').filter(Boolean);
    if (!lines.length) return;
    out.push(`[h3]${heading}[/h3]`, '[list]');
    for (const line of lines) out.push(`[*] ${line}`);
    out.push('[/list]', '');
  };

  pushSec(labels.features, notes.features);
  pushSec(labels.improvements, notes.improvements);
  pushSec(labels.fixes, notes.fixes);

  out.push('[hr][/hr]', labels.footer);
  const metaBits = [];
  if (version) metaBits.push(`Version: ${version}`);
  if (buildId) metaBits.push(`Steam Build ID: ${buildId}`);
  if (metaBits.length) out.push(`[i]${metaBits.join(' · ')}[/i]`);
  return out.join('\n').trim() + '\n';
}

export function renderArchiveMarkdown(notes, meta = {}) {
  const bbKo = renderSteamBBCode(notes, 'ko', meta);
  const bbEn = renderSteamBBCode(notes, 'en', meta);
  const lines = [
    `# ${notes.title_ko}`,
    `> ${notes.title_en}`,
    '',
    `- **채널**: \`${meta.channel || 'demo'}\``,
    `- **버전 / 날짜**: \`${meta.version || meta.dateStr || ''}\``,
    `- **커밋 범위**: \`${meta.fromRef ? `${meta.fromRef}..${meta.toRef || 'HEAD'}` : `${meta.toRef || 'HEAD'} (최근)`}\` (${meta.commitCount ?? 0} commits)`,
    `- **생성 방식**: \`${notes.aiRefined ? `Gemini (${notes.model})` : 'rule-based'}\``,
  ];
  if (meta.buildId) lines.push(`- **Steam Build ID**: \`${meta.buildId}\``);
  lines.push(
    '',
    '## Steam BBCode (한국어)',
    '',
    '```bbcode',
    bbKo.trimEnd(),
    '```',
    '',
    '## Steam BBCode (English)',
    '',
    '```bbcode',
    bbEn.trimEnd(),
    '```',
    '',
  );
  return lines.join('\n');
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function ensureDemoZip(projectRoot, slug) {
  const buildDir = path.join(projectRoot, 'build', 'windows-demo');
  const zipName = `${slug}-demo-win64.zip`;
  const zipPath = path.join(projectRoot, 'build', zipName);
  const exePath = path.join(buildDir, `${slug}-demo.exe`);

  const needsPack =
    existsSync(buildDir) &&
    (!existsSync(zipPath) || (existsSync(exePath) && statSync(exePath).mtimeMs > statSync(zipPath).mtimeMs));

  if (needsPack) {
    if (existsSync(zipPath)) rmSync(zipPath, { force: true });
    if (process.platform === 'win32') {
      execFileSync(
        'pwsh',
        [
          '-NoProfile',
          '-Command',
          `Compress-Archive -Path '${buildDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -CompressionLevel Optimal`,
        ],
        { stdio: 'ignore' },
      );
    } else {
      execFileSync('zip', ['-rq', zipPath, '.'], { cwd: buildDir, stdio: 'ignore' });
    }
  }
  if (!existsSync(zipPath)) {
    throw new Error(`데모 ZIP을 찾을 수 없습니다: ${zipPath} (먼저 npm run export -- build ${slug} --release --demo 실행 필요)`);
  }
  const sizeBytes = statSync(zipPath).size;
  return {
    zipPath,
    zipName,
    sizeMB: (sizeBytes / (1024 * 1024)).toFixed(2),
    sha256: sha256File(zipPath),
  };
}

export function renderDemoBuildReadme({
  gameTitle = 'Demo',
  slug = 'game',
  sourceCommit = '',
  version = '',
  zipName = '',
  sizeMB = '0.00',
  sha256 = '',
  summaryLines = [],
}) {
  const exeName = `${slug}-demo.exe`;
  const fixesText = summaryLines.length ? summaryLines.join(', ') : 'Latest demo update';
  return [
    `# ${gameTitle} Steam Next Fest Demo Build`,
    '',
    `- Source Commit: \`${sourceCommit}\``,
    ...(version ? [`- Release Tag / Version: \`${version}\``] : []),
    `- Archive: \`${zipName}\` (${sizeMB} MB)`,
    `- SHA-256: \`${sha256}\``,
    '- Flags: `studio_release,studio_demo` (1-zone Alley + Lv.2 Cyber Chip + Lv.3 Mystery Silhouette Teaser + Physically Stripped Full-Game Assets + Isolated Demo Save & Lossless Full-Game Carryover)',
    `- Latest Fixes: ${fixesText}`,
    '',
    '## Steam Patch Notes (Copy-Paste Ready)',
    '- Korean (한국어): `PATCH_NOTES_KO.txt`',
    '- English: `PATCH_NOTES_EN.txt`',
    '- Steamworks: After **Set Build Live** on `default` branch, click **Post Patch Notes** and paste `PATCH_NOTES_KO.txt` / `PATCH_NOTES_EN.txt` into each language tab.',
    '',
    '## Run',
    `1. Extract \`${zipName}\``,
    `2. Run \`${exeName}\``,
    '',
  ].join('\n');
}

export function syncDemoBuildBranch({
  repoDir,
  projectRoot,
  studioDir,
  gameTitle = '',
  slug,
  branch = 'demo-build',
  sourceCommit = '',
  version = '',
  bbKo = '',
  bbEn = '',
  summaryLines = [],
  push = false,
}) {
  const zipInfo = ensureDemoZip(projectRoot, slug);
  const worktreeDir = path.join(studioDir, `worktree-${branch}`);
  if (push) runGit(repoDir, ['fetch', 'origin', branch]);
  const hasOriginBranch = Boolean(runGit(repoDir, ['rev-parse', '--verify', `origin/${branch}`]));
  const hasLocalBranch = Boolean(runGit(repoDir, ['rev-parse', '--verify', branch]));

  try {
    rmSync(worktreeDir, { recursive: true, force: true });
    runGit(repoDir, ['worktree', 'prune']);
    if (hasOriginBranch) {
      execFileSync('git', ['-C', repoDir, 'worktree', 'add', '-B', branch, worktreeDir, `origin/${branch}`], { stdio: 'pipe' });
    } else if (hasLocalBranch) {
      execFileSync('git', ['-C', repoDir, 'worktree', 'add', worktreeDir, branch], { stdio: 'pipe' });
    } else {
      execFileSync('git', ['-C', repoDir, 'worktree', 'add', '--orphan', '-b', branch, worktreeDir], { stdio: 'pipe' });
    }

    copyFileSync(zipInfo.zipPath, path.join(worktreeDir, zipInfo.zipName));
    writeFileSync(path.join(worktreeDir, 'PATCH_NOTES_KO.txt'), bbKo, 'utf8');
    writeFileSync(path.join(worktreeDir, 'PATCH_NOTES_EN.txt'), bbEn, 'utf8');
    const readme = renderDemoBuildReadme({
      gameTitle: gameTitle || slug,
      slug,
      sourceCommit,
      version,
      zipName: zipInfo.zipName,
      sizeMB: zipInfo.sizeMB,
      sha256: zipInfo.sha256,
      summaryLines,
    });
    writeFileSync(path.join(worktreeDir, 'README.md'), readme, 'utf8');

    execFileSync('git', ['-C', worktreeDir, 'add', zipInfo.zipName, 'PATCH_NOTES_KO.txt', 'PATCH_NOTES_EN.txt', 'README.md'], { stdio: 'pipe' });
    const status = runGit(worktreeDir, ['status', '--short']);
    let commitHash = runGit(worktreeDir, ['rev-parse', '--short', 'HEAD']);
    let committed = false;
    if (status) {
      const msg = `chore(${branch}): update Windows demo zip and Steam patch notes (${sourceCommit}${version ? ` / ${version}` : ''})`;
      execFileSync('git', ['-C', worktreeDir, 'commit', '-m', msg], { stdio: 'pipe' });
      commitHash = runGit(worktreeDir, ['rev-parse', '--short', 'HEAD']);
      committed = true;
    }
    let pushed = false;
    if (push) {
      execFileSync('git', ['-C', worktreeDir, 'push', 'origin', branch], { stdio: 'pipe' });
      pushed = true;
    }
    return {
      ok: true,
      branch,
      commit: commitHash,
      committed,
      pushed,
      zipName: zipInfo.zipName,
      sizeMB: zipInfo.sizeMB,
      sha256: zipInfo.sha256,
      files: [zipInfo.zipName, 'PATCH_NOTES_KO.txt', 'PATCH_NOTES_EN.txt', 'README.md'],
    };
  } finally {
    try {
      execFileSync('git', ['-C', repoDir, 'worktree', 'remove', '--force', worktreeDir], { stdio: 'ignore' });
    } catch {
      rmSync(worktreeDir, { recursive: true, force: true });
      runGit(repoDir, ['worktree', 'prune']);
    }
  }
}

