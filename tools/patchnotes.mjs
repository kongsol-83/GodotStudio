#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { emit, fail, log, parseArgs } from './lib/cli.mjs';
import { ROOT, rel } from './lib/env.mjs';
import {
  buildDeterministicNotes,
  categorizeCommits,
  collectGitCommits,
  collectPushLogEntries,
  readEnvKey,
  refineNotesWithGemini,
  renderArchiveMarkdown,
  renderSteamBBCode,
  resolveBaseRef,
  resolveRepoDir,
  runGit,
  saveState,
  syncDemoBuildBranch,
} from './lib/patchnotes.mjs';
import { requireProject } from './lib/project.mjs';

function copyToClipboard(text) {
  try {
    if (process.platform === 'win32') {
      execFileSync('pwsh', ['-NoProfile', '-Command', '$input | Set-Clipboard'], {
        input: text,
        encoding: 'utf8',
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      return true;
    }
    if (process.platform === 'darwin') {
      execFileSync('pbcopy', [], { input: text, encoding: 'utf8', stdio: ['pipe', 'ignore', 'ignore'] });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

const { positional, flags } = parseArgs();
const [slug] = positional;

if (!slug || flags.help) {
  console.error([
    '사용법: npm run patchnotes -- <slug> [옵션]',
    '  --demo                 데모 빌드 채널 패치노트 생성 (기본: demo-v* 태그 기준)',
    '  --from <ref>           비교 시작 커밋/태그 직접 지정',
    '  --to <ref>             비교 종료 커밋/태그 지정 (기본: HEAD)',
    '  --version <ver>        표시 버전명 (예: v0.1.3 / demo-v0.1.3)',
    '  --build-id <id>        Steam Build ID 메모 첨부',
    '  --tag [name]           현재 HEAD에 릴리스 Git 태그 생성 + 마지막 기준 커밋 갱신',
    '  --mark-released        태그 없이 마지막 패치노트 기준 커밋(.state.json)만 갱신',
    '  --sync-demo-branch     demo-build 브랜치에 최신 데모 ZIP + README + KO/EN 패치노트 동시 커밋',
    '  --push-demo-branch     --sync-demo-branch 와 함께 원격 origin/demo-build 까지 자동 푸시',
    '  --no-ai                Gemini 요약 없이 규칙 기반으로 즉시 생성',
    '  --copy <ko|en|none>    클립보드 자동 복사 언어 (기본: ko)',
    '  --dry-run              파일 저장/상태 갱신 없이 결과만 미리보기',
  ].join('\n'));
  process.exit(slug ? 0 : 2);
}

const p = requireProject(slug);
const repoDir = resolveRepoDir(p.root, ROOT);
const channel = flags.demo ? 'demo' : 'full';
const toRef = flags.to ? String(flags.to) : 'HEAD';
const headHash = runGit(repoDir, ['rev-parse', toRef]);
if (!headHash) fail(`Git 커밋을 찾을 수 없습니다: ${repoDir} (${toRef})`);

const base = resolveBaseRef({
  repoDir,
  projectRoot: p.root,
  channel,
  explicitFrom: flags.from ? String(flags.from) : '',
  toRef,
});

const commits = collectGitCommits({ repoDir, fromRef: base.ref, toRef });
const dirtyStatus = runGit(repoDir, ['status', '--short']);
const dirtyCount = dirtyStatus ? dirtyStatus.split(/\r?\n/).filter(Boolean).length : 0;

if (!commits.length) {
  log(`새 커밋이 없습니다 (${base.ref ? `${base.ref}..${toRef}` : toRef}).`);
  if (dirtyCount > 0) log(`참고: 아직 커밋되지 않은 변경 파일이 ${dirtyCount}개 있습니다. 커밋 후 다시 실행하세요.`);
  emit({ ok: false, reason: 'no_commits', baseRef: base.ref, dirtyCount });
  process.exit(1);
}

const oldestDate = commits[commits.length - 1]?.date ?? '';
const pushLogs = collectPushLogEntries(p.root, oldestDate);
const categorized = categorizeCommits(commits, { demo: channel === 'demo' });

const dateStr = new Date().toISOString().slice(0, 10);
const tagFlag = flags.tag;
const explicitTag = typeof tagFlag === 'string' ? tagFlag.trim() : '';
const version = flags.version ? String(flags.version).trim() : explicitTag;
const archiveSlug = version || channel;
const buildId = flags['build-id'] ? String(flags['build-id']).trim() : '';

const apiKey = flags['no-ai'] || flags.offline ? '' : readEnvKey(ROOT, p.root);
const notes = apiKey
  ? await refineNotesWithGemini({
      apiKey,
      modelOverride: flags.model ? String(flags.model) : '',
      gameName: p.name || 'Crow-Coded',
      gameNameKo: p.name || '까마-디',
      channel,
      version,
      dateStr,
      commits,
      pushLogs,
      categorized,
    })
  : buildDeterministicNotes({
      gameName: p.name || 'Crow-Coded',
      gameNameKo: p.name || '까마-디',
      channel,
      version,
      dateStr,
      categorized,
      pushLogs,
    });

const meta = {
  channel,
  version,
  dateStr,
  fromRef: base.ref,
  toRef: headHash.slice(0, 7),
  commitCount: commits.length,
  buildId,
};

const bbKo = renderSteamBBCode(notes, 'ko', meta);
const bbEn = renderSteamBBCode(notes, 'en', meta);
const archiveMd = renderArchiveMarkdown(notes, meta);

let archiveFile = '';
let koFile = '';
let enFile = '';
let demoBranchSync = null;

if (!flags['dry-run']) {
  const outDir = path.join(p.root, 'docs', 'patch-notes');
  mkdirSync(outDir, { recursive: true });
  const safeVer = archiveSlug.replace(/[^a-zA-Z0-9._-]+/g, '-');
  archiveFile = path.join(outDir, `${dateStr}-${safeVer}.md`);
  koFile = path.join(outDir, 'latest-steam-ko.txt');
  enFile = path.join(outDir, 'latest-steam-en.txt');
  writeFileSync(archiveFile, archiveMd, 'utf8');
  writeFileSync(koFile, bbKo, 'utf8');
  writeFileSync(enFile, bbEn, 'utf8');

  if (flags['mark-released'] || tagFlag) {
    const stateKey = channel === 'demo' ? 'lastDemoCommit' : 'lastReleaseCommit';
    saveState(p.root, {
      [stateKey]: headHash,
      [`${stateKey}At`]: new Date().toISOString(),
      [`${channel}LastVersion`]: version,
    });
  }
  if (explicitTag) {
    const exists = runGit(repoDir, ['tag', '--list', explicitTag]);
    if (!exists) {
      execFileSync('git', ['-C', repoDir, 'tag', '-a', explicitTag, '-m', notes.title_en, toRef], { stdio: 'ignore' });
      log(`Git 태그 생성됨: ${explicitTag} (원격 반영: git -C ${rel(repoDir)} push origin ${explicitTag})`);
    } else {
      log(`Git 태그 이미 존재함: ${explicitTag}`);
    }
  }
  if (channel === 'demo' && (flags['sync-demo-branch'] || flags['push-demo-branch'])) {
    const summaryLines = [
      ...notes.features.map((x) => x.en || x.ko),
      ...notes.improvements.map((x) => x.en || x.ko),
      ...notes.fixes.map((x) => x.en || x.ko),
    ].filter(Boolean).slice(0, 6);
    demoBranchSync = syncDemoBuildBranch({
      repoDir,
      projectRoot: p.root,
      studioDir: p.studio,
      gameTitle: p.name ? `${p.name}` : 'Crow-Coded (까마-디)',
      slug,
      sourceCommit: headHash.slice(0, 7),
      version: version || dateStr,
      bbKo,
      bbEn,
      summaryLines,
      push: Boolean(flags['push-demo-branch']),
    });
    log(`demo-build 브랜치 동기화 완료: ${demoBranchSync.branch} (${demoBranchSync.commit}${demoBranchSync.pushed ? ', origin 푸시됨' : ', 로컬 커밋'})`);
    log(`  포함 파일: ${demoBranchSync.files.join(', ')} (ZIP ${demoBranchSync.sizeMB} MB)`);
  }
}

const copyLang = flags['no-copy'] ? 'none' : String(flags.copy ?? 'ko').toLowerCase();
let copied = false;
if (copyLang === 'ko') copied = copyToClipboard(bbKo);
else if (copyLang === 'en') copied = copyToClipboard(bbEn);

log(`패치노트 생성 완료 (${notes.aiRefined ? `Gemini: ${notes.model}` : '규칙 기반'})`);
log(`  범위: ${base.ref ? `${base.ref}..` : ''}${headHash.slice(0, 7)} (${commits.length}커밋 · 기준: ${base.source})`);
log(`  제목(KO): ${notes.title_ko}`);
log(`  제목(EN): ${notes.title_en}`);
if (archiveFile) {
  log(`  아카이브: ${rel(archiveFile)}`);
  log(`  Steam KO: ${rel(koFile)}`);
  log(`  Steam EN: ${rel(enFile)}`);
}
if (copied) log(`  클립보드 복사 완료 (${copyLang.toUpperCase()} Steam BBCode — Steamworks 패치 노트에 바로 Ctrl+V!)`);
if (dirtyCount > 0) log(`  안내: 미커밋 변경 파일 ${dirtyCount}개는 이번 커밋 범위에 포함되지 않았습니다.`);

emit({
  ok: true,
  channel,
  version,
  fromRef: base.ref,
  toRef: headHash.slice(0, 7),
  commits: commits.length,
  aiRefined: notes.aiRefined,
  model: notes.model,
  copied: copied ? copyLang : 'none',
  files: archiveFile ? { archive: rel(archiveFile), ko: rel(koFile), en: rel(enFile) } : null,
  demoBranch: demoBranchSync,
  title_ko: notes.title_ko,
  title_en: notes.title_en,
  steam_ko: bbKo,
  steam_en: bbEn,
});
