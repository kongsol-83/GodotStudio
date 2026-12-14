import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { estimateCost, keepGenerated, prepOrigin, sizeFactor } from '../tools/lib/assets.mjs';

const MODEL = 'openai gpt-image-test';

test('추정 비용은 1024x1024 를 기준으로 화소 수만큼 오른다', () => {
  assert.equal(sizeFactor(undefined), 1);
  assert.equal(sizeFactor('1024x1024'), 1);
  assert.equal(sizeFactor('2048x2048'), 4);
  assert.equal(sizeFactor('1536x1024'), 1.5);
  assert.equal(sizeFactor('512x512'), 1);
  assert.equal(sizeFactor('auto'), 1);
  assert.equal(estimateCost(0.07, 1, undefined), 0.07);
  assert.equal(estimateCost(0.07, 3, '1024x1024'), 0.21);
  assert.equal(estimateCost(0.07, 1, '3680x2064'), 0.5071);
  assert.equal(estimateCost(0.07, 2, '2304x3456'), 1.0631);
});

test('gen 이 낸 원본은 모델 이름으로, 준 출처는 그대로 +prep 을 붙여 적는다', () => {
  assert.deepEqual(prepOrigin({ model: MODEL, generated: true }), { source: `${MODEL}+prep`, license: 'generated' });
  assert.deepEqual(prepOrigin({ model: MODEL, generated: true, existing: { source: `${MODEL}+prep`, license: 'generated' } }), { source: `${MODEL}+prep`, license: 'generated' });
  assert.deepEqual(prepOrigin({ model: MODEL, replaces: true, given: { source: 'mold_base 를 "색 바꿈"', license: 'generated' } }), { source: 'mold_base 를 "색 바꿈"+prep', license: 'generated' });
  assert.deepEqual(prepOrigin({ model: MODEL, replaces: true, given: { source: '손으로 그림+prep', license: 'CC0' } }), { source: '손으로 그림+prep', license: 'CC0' });
  assert.deepEqual(prepOrigin({ model: MODEL, replaces: true, given: { source: '손으로 그림' }, existing: { source: `${MODEL}+prep`, license: 'generated' } }).license, 'generated');
});

test('생성물이 아닌 그림에 모델 이름을 붙이지 않고 출처를 요구한다', () => {
  assert.throws(() => prepOrigin({ model: MODEL, replaces: true }), /출처를 모릅니다.*--source-file/);
  assert.throws(() => prepOrigin({ model: MODEL, replaces: true, existing: { source: `${MODEL}+prep`, license: 'generated' } }), /gen 이 낸 원본이 아닌데 에셋 표의 출처가 모델 이름/);
  assert.throws(() => prepOrigin({ model: MODEL }), /출처를 모릅니다/);
  assert.throws(() => prepOrigin({ model: MODEL, replaces: true, given: { source: '손으로 그림' } }), /--license <라이선스> 도 주세요/);
  assert.throws(() => prepOrigin({ model: MODEL, replaces: true, given: { source: ' ', license: 'CC0' } }), /비어 있지 않은 한 줄/);
  assert.throws(() => prepOrigin({ model: MODEL, replaces: true, given: { source: '두\n줄', license: 'CC0' } }), /비어 있지 않은 한 줄/);
});

test('손으로 고친 출처는 다시 정리해도 남는다', () => {
  const existing = { source: 'bear_wait 의 얼굴을 고쳐 그림+prep', license: 'generated' };
  assert.deepEqual(prepOrigin({ model: MODEL, existing }), existing);
  assert.deepEqual(prepOrigin({ model: MODEL, existing, replaces: true }), existing);
  assert.deepEqual(prepOrigin({ model: MODEL, existing: { source: `${MODEL}+prep`, license: 'generated' } }), { source: `${MODEL}+prep`, license: 'generated' });
  assert.equal(prepOrigin({ model: MODEL, existing, given: { license: 'CC-BY' } }).license, 'CC-BY');
});

test('gen 이 낸 원본의 자리에 다른 그림이 오면 원본과 프롬프트를 옮겨 남긴다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gds-art-'));
  const files = { src: path.join(dir, 'bear_wait.png'), prompt: path.join(dir, 'bear_wait.prompt.txt') };
  const original = Buffer.from('생성 원본');
  assert.equal(keepGenerated(files, Buffer.from('새 그림')), null);
  writeFileSync(files.src, original);
  assert.equal(keepGenerated(files, Buffer.from('새 그림')), null, '프롬프트가 없으면 gen 이 낸 원본이 아니다');
  assert.ok(existsSync(files.src));
  writeFileSync(files.prompt, '프롬프트');
  assert.equal(keepGenerated(files, original), null, '같은 그림이면 옮기지 않는다');
  assert.ok(existsSync(files.src) && existsSync(files.prompt));
  const kept = keepGenerated(files, Buffer.from('새 그림'));
  assert.match(path.basename(kept), /^bear_wait\.gen-[0-9a-f]{8}\.png$/);
  assert.deepEqual(readFileSync(kept), original);
  assert.equal(readFileSync(kept.replace(/\.png$/, '.prompt.txt'), 'utf8'), '프롬프트');
  assert.ok(!existsSync(files.src) && !existsSync(files.prompt));
  assert.equal(readdirSync(dir).length, 2);
});
