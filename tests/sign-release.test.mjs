import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { fileHash } from '../tools/lib/net.mjs';
import { evaluateSigningResults, executeSignPipeline, releaseTargets, writeManifest } from '../tools/sign-release.mjs';

test('상용 서명은 SHA256SUMS.txt 매니페스트 작성 전에 실행되어 서명 후 해시를 기록한다', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sign-release-test-'));
  try {
    const exe = path.join(dir, 'game.exe');
    writeFileSync(exe, 'unsigned-binary-bytes', 'utf8');
    const preHash = fileHash(exe, 'sha256');
    const order = [];

    const { report, exitCode } = await executeSignPipeline({
      slug: 'demo',
      out: dir,
      signTargets: [exe],
      manifestTargets: [exe],
      flags: { thumbprint: 'AABBCCDD' },
      signFn: async (files) => {
        order.push('sign');
        // 서명이 바이너리를 갱신하는 실제 동작 시뮬레이션
        writeFileSync(files[0], 'signed-binary-bytes-with-authenticode', 'utf8');
        return evaluateSigningResults([{ file: files[0], status: 'Valid' }], files.length);
      },
      writeManifestFn: (out, files) => {
        order.push('manifest');
        return writeManifest(out, files);
      },
    });

    const postHash = fileHash(exe, 'sha256');
    const manifestBody = readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8');
    assert.deepEqual(order, ['sign', 'manifest']);
    assert.notEqual(preHash, postHash);
    assert.equal(exitCode, 0);
    assert.equal(report.signing.verdict, 'PASS');
    assert.match(manifestBody, new RegExp(`^${postHash}  game\\.exe$`, 'm'));
    assert.doesNotMatch(manifestBody, new RegExp(preHash));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('상용 서명 검증 상태가 Valid가 아니면 FAIL 판정과 0이 아닌 종료 코드를 반환한다', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sign-release-fail-'));
  try {
    const exe = path.join(dir, 'game.exe');
    writeFileSync(exe, 'binary', 'utf8');

    const { report, exitCode } = await executeSignPipeline({
      slug: 'demo',
      out: dir,
      signTargets: [exe],
      manifestTargets: [exe],
      flags: { pfx: 'fake.pfx' },
      signFn: async (files) => evaluateSigningResults([{ file: files[0], status: 'HashMismatch' }], files.length),
    });

    assert.equal(report.signing.verdict, 'FAIL');
    assert.equal(exitCode, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evaluateSigningResults는 모든 파일이 Valid이고 개수가 일치할 때만 PASS를 반환한다', () => {
  assert.equal(evaluateSigningResults([{ status: 'Valid' }, { status: 'Valid' }], 2).verdict, 'PASS');
  assert.equal(evaluateSigningResults([{ status: 'Valid' }, { status: 'NotSigned' }], 2).verdict, 'FAIL');
  assert.equal(evaluateSigningResults([{ status: 'Valid' }], 2).verdict, 'FAIL');
  assert.equal(evaluateSigningResults([], 0).verdict, 'FAIL');
});

test('releaseTargets는 바이너리 외에 외부 data/*.csv와 licenses/*도 SHA256 매니페스트 대상에 포함한다', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sign-targets-test-'));
  try {
    const out = path.join(root, 'build', 'windows');
    mkdirSync(path.join(out, 'data'), { recursive: true });
    mkdirSync(path.join(out, 'licenses'), { recursive: true });
    writeFileSync(path.join(out, 'demo.exe'), 'exe', 'utf8');
    writeFileSync(path.join(out, 'demo.pck'), 'pck', 'utf8');
    writeFileSync(path.join(out, 'data', 'crow_win_helper.exe'), 'helper', 'utf8');
    writeFileSync(path.join(out, 'data', 'strings.csv'), 'id,ko\na,b\n', 'utf8');
    writeFileSync(path.join(out, 'licenses', 'MIT.txt'), 'MIT', 'utf8');
    const t = releaseTargets({ root, slug: 'demo' });
    const relManifest = t.manifestTargets.map((f) => path.relative(out, f).replace(/\\/g, '/'));
    assert.deepEqual(t.signTargets.map((f) => path.relative(out, f).replace(/\\/g, '/')), ['demo.exe', 'data/crow_win_helper.exe']);
    assert.ok(relManifest.includes('demo.exe'));
    assert.ok(relManifest.includes('data/crow_win_helper.exe'));
    assert.ok(relManifest.includes('data/strings.csv'));
    assert.ok(relManifest.includes('licenses/MIT.txt'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
