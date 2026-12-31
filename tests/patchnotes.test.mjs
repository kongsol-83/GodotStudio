import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

import {
  buildDeterministicNotes,
  categorizeCommits,
  collectGitCommits,
  collectPushLogEntries,
  parseConventionalSubject,
  renderArchiveMarkdown,
  renderDemoBuildReadme,
  renderSteamBBCode,
  resolveBaseRef,
  saveState,
  syncDemoBuildBranch,
} from '../tools/lib/patchnotes.mjs';

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

describe('steam patchnotes library', () => {
  it('parses conventional commit headers accurately', () => {
    const a = parseConventionalSubject('feat(sky): add real-time capital weather');
    assert.equal(a.type, 'feat');
    assert.equal(a.scope, 'sky');
    assert.equal(a.summary, 'add real-time capital weather');
    assert.equal(a.breaking, false);

    const b = parseConventionalSubject('fix!: prevent save overwrite');
    assert.equal(b.type, 'fix');
    assert.equal(b.breaking, true);
    assert.equal(b.summary, 'prevent save overwrite');

    const c = parseConventionalSubject('plain commit message');
    assert.equal(c.type, '');
    assert.equal(c.summary, 'plain commit message');
  });

  it('filters noise and demo spoilers while categorizing features/improvements/fixes', () => {
    const commits = [
      { shortHash: '1111111', subject: 'feat(sky): add capital rain and snow', body: '', type: 'feat', scope: 'sky', breaking: false, summary: 'add capital rain and snow' },
      { shortHash: '2222222', subject: 'fix(ime): preserve Korean syllable composition', body: '', type: 'fix', scope: 'ime', breaking: false, summary: 'preserve Korean syllable composition' },
      { shortHash: '3333333', subject: 'perf(stage): optimize sky redraw cadence', body: '', type: 'perf', scope: 'stage', breaking: false, summary: 'optimize sky redraw cadence' },
      { shortHash: '4444444', subject: 'chore(ci): update github actions workflow', body: '', type: 'chore', scope: 'ci', breaking: false, summary: 'update github actions workflow' },
      { shortHash: '5555555', subject: 'feat(ending): add t3_oracle final_act cutscene', body: '', type: 'feat', scope: 'ending', breaking: false, summary: 'add t3_oracle final_act cutscene' },
    ];

    const demoCat = categorizeCommits(commits, { demo: true });
    assert.equal(demoCat.features.length, 1);
    assert.equal(demoCat.features[0].raw, 'add capital rain and snow');
    assert.equal(demoCat.improvements.length, 1);
    assert.equal(demoCat.fixes.length, 1);
    assert.equal(demoCat.skipped.length, 2);

    const fullCat = categorizeCommits(commits, { demo: false });
    assert.equal(fullCat.features.length, 2);
    assert.equal(fullCat.skipped.length, 1);
  });

  it('renders valid Steam BBCode (KO/EN) and archive Markdown', () => {
    const categorized = {
      features: [{ ko: '수도 기준 실시간 비·눈 날씨 반영', en: 'Live capital-city rain and snow visuals' }],
      improvements: [{ ko: '배경 불투명도가 하늘 배경에만 적용되도록 개선', en: 'Background opacity now affects only the sky backdrop' }],
      fixes: [{ ko: '한글 이름 입력 시 조합이 끊기던 현상 수정', en: 'Fixed Korean IME composition reset in name input' }],
    };
    const notes = buildDeterministicNotes({
      gameName: 'Crow-Coded',
      gameNameKo: '까마-디',
      channel: 'demo',
      version: 'demo-v0.1.2',
      dateStr: '2026-12-31',
      categorized,
    });

    const ko = renderSteamBBCode(notes, 'ko', { version: 'demo-v0.1.2', buildId: '20491021' });
    const en = renderSteamBBCode(notes, 'en', { version: 'demo-v0.1.2', buildId: '20491021' });
    assert.match(ko, /\[h3\]새로운 기능\[\/h3\]/);
    assert.match(ko, /\[\*\] 수도 기준 실시간 비·눈 날씨 반영/);
    assert.match(ko, /Steam Build ID: 20491021/);
    assert.match(en, /\[h3\]New Features\[\/h3\]/);
    assert.match(en, /\[\*\] Fixed Korean IME composition reset in name input/);

    const md = renderArchiveMarkdown(notes, { channel: 'demo', version: 'demo-v0.1.2', fromRef: 'demo-v0.1.1', toRef: 'abc1234', commitCount: 3 });
    assert.match(md, /## Steam BBCode \(한국어\)/);
    assert.match(md, /## Steam BBCode \(English\)/);
    assert.match(md, /demo-v0\.1\.1\.\.abc1234/);
  });

  it('collects Git commits between demo tags and respects state fallback + push-log', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'godotstudio-pn-'));
    try {
      git(tmp, ['init']);
      git(tmp, ['config', 'user.email', 'test@example.com']);
      git(tmp, ['config', 'user.name', 'Test']);

      writeFileSync(path.join(tmp, 'a.txt'), 'v1\n', 'utf8');
      git(tmp, ['add', 'a.txt']);
      git(tmp, ['commit', '-m', 'feat(core): initial demo build']);
      const c1 = git(tmp, ['rev-parse', 'HEAD']);
      git(tmp, ['tag', 'demo-v0.1.0']);

      mkdirSync(path.join(tmp, 'docs'), { recursive: true });
      writeFileSync(
        path.join(tmp, 'docs', 'push-log.md'),
        '# Push Log\n\n<!-- PUSH_LOG_TOP -->\n### 2026-12-31 15:00 KST · `sol` · `main`\n- **요약**: 실시간 날씨 및 배경 불투명도 개선.\n',
        'utf8',
      );
      writeFileSync(path.join(tmp, 'b.txt'), 'v2\n', 'utf8');
      git(tmp, ['add', '.']);
      git(tmp, ['commit', '-m', 'feat(sky): add live capital weather']);

      writeFileSync(path.join(tmp, 'c.txt'), 'v3\n', 'utf8');
      git(tmp, ['add', '.']);
      git(tmp, ['commit', '-m', 'fix(crow): branch empty swoops by MBTI']);

      const base = resolveBaseRef({ repoDir: tmp, projectRoot: tmp, channel: 'demo' });
      assert.equal(base.source, 'tag');
      assert.equal(base.ref, 'demo-v0.1.0');

      const commits = collectGitCommits({ repoDir: tmp, fromRef: base.ref, toRef: 'HEAD' });
      assert.equal(commits.length, 2);
      assert.equal(commits[0].type, 'fix');
      assert.equal(commits[1].type, 'feat');

      const logs = collectPushLogEntries(tmp);
      assert.equal(logs.length, 1);
      assert.match(logs[0].summary, /실시간 날씨/);

      // State fallback test when full channel has no v* tag
      saveState(tmp, { lastReleaseCommit: c1 });
      const baseFull = resolveBaseRef({ repoDir: tmp, projectRoot: tmp, channel: 'full' });
      assert.equal(baseFull.source, 'state');
      assert.equal(baseFull.ref, c1);
      assert.ok(existsSync(path.join(tmp, 'docs', 'patch-notes', '.state.json')));
      assert.match(readFileSync(path.join(tmp, 'docs', 'patch-notes', '.state.json'), 'utf8'), new RegExp(c1));

      // syncDemoBuildBranch packages ZIP + README + KO/EN patch notes on demo-build without disturbing main
      mkdirSync(path.join(tmp, 'build'), { recursive: true });
      mkdirSync(path.join(tmp, '.studio'), { recursive: true });
      writeFileSync(path.join(tmp, 'build', 'sample-demo-win64.zip'), 'PK\x03\x04dummy-zip-payload', 'utf8');
      const syncRes = syncDemoBuildBranch({
        repoDir: tmp,
        projectRoot: tmp,
        studioDir: path.join(tmp, '.studio'),
        slug: 'sample',
        sourceCommit: c1.slice(0, 7),
        version: 'demo-v0.1.0',
        bbKo: '[h3]새로운 기능[/h3]\n',
        bbEn: '[h3]New Features[/h3]\n',
        summaryLines: ['Live capital weather'],
        push: false,
      });
      assert.equal(syncRes.ok, true);
      assert.equal(syncRes.committed, true);
      assert.equal(git(tmp, ['branch', '--show-current']), 'master' === git(tmp, ['branch', '--show-current']) ? 'master' : 'main');
      assert.match(git(tmp, ['show', 'demo-build:PATCH_NOTES_KO.txt']), /새로운 기능/);
      assert.match(git(tmp, ['show', 'demo-build:PATCH_NOTES_EN.txt']), /New Features/);
      const readme = renderDemoBuildReadme({ slug: 'sample', sourceCommit: c1.slice(0, 7), version: 'demo-v0.1.0', zipName: 'sample-demo-win64.zip', sizeMB: '1.00', sha256: 'abc', summaryLines: ['Live capital weather'] });
      assert.match(readme, /PATCH_NOTES_KO\.txt/);
      assert.match(readme, /PATCH_NOTES_EN\.txt/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
