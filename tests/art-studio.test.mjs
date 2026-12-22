import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { compositeFrame, decodeAseprite, encodeAseprite } from '../tools/art-studio/aseprite-codec.mjs';
import {
  applyCompiledOutputs,
  buildTemplateAseprite,
  compileAsepriteBuffer,
  promoteStagedSlot,
  replaceSinglePng,
  revertSlotToOriginal,
} from '../tools/art-studio/compiler.mjs';
import { loadContract } from '../tools/art-studio/contract.mjs';
import { createSalt, decryptBuffer, deriveKey, encryptBuffer } from '../tools/art-studio/crypto.mjs';
import { exportArtKit, importArtKit } from '../tools/art-studio/kit.mjs';
import { publishStaticSite } from '../tools/art-studio/publish.mjs';
import { createArtStudioServer } from '../tools/art-studio/server.mjs';
import { isArtistLocked, loadManifest, saveManifest, updateSlotState } from '../tools/art-studio/state.mjs';
import { decodeZip, encodeZip } from '../tools/art-studio/zip.mjs';
import { makeImage } from '../tools/lib/pixelgrid.mjs';
import { decodePng, encodePng } from '../tools/lib/png.mjs';
import { requireProject } from '../tools/lib/project.mjs';

function paintSolid(w, h, rgba, margin = 0) {
  const img = makeImage(w, h);
  for (let y = margin; y < h - margin; y++) {
    for (let x = margin; x < w - margin; x++) {
      const at = (y * w + x) * 4;
      img.data[at] = rgba[0];
      img.data[at + 1] = rgba[1];
      img.data[at + 2] = rgba[2];
      img.data[at + 3] = rgba[3];
    }
  }
  return img;
}

function makeTempProject() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'art-studio-test-'));
  const game = path.join(root, 'game');
  const data = path.join(game, 'data');
  const images = path.join(game, 'assets', 'images');
  const gdd = path.join(root, 'design', 'gdd');
  const gddArt = path.join(gdd, 'art');
  const studio = path.join(root, '.studio');
  for (const d of [data, images, gddArt, studio]) mkdirSync(d, { recursive: true });

  writeFileSync(path.join(game, 'project.godot'), '[application]\nconfig/name="test"\n');
  writeFileSync(path.join(gddArt, 'palette.hex'), '# 4색 테스트 팔레트\n0d0c27\n47f4e9\nfdd636\nf55ba6\n');
  writeFileSync(
    path.join(gddArt, 'sprite-kinds.csv'),
    'kind,width,height,mode,anchor\nitem,16,16,cover,center\ncrow,24,24,cover,center\n',
  );

  // Create test PNGs across formats
  writeFileSync(path.join(images, 'item_ring.png'), encodePng(paintSolid(16, 16, [0xfd, 0xd6, 0x36, 255], 1)));
  writeFileSync(path.join(images, 'crow_sit_0.png'), encodePng(paintSolid(24, 24, [0x47, 0xf4, 0xe9, 255], 0)));
  writeFileSync(path.join(images, 'crow_sit_1.png'), encodePng(paintSolid(24, 24, [0xf5, 0x5b, 0xa6, 255], 0)));

  // 2-row 6-frame sheet (672x128)
  const sheet = makeImage(672, 128);
  for (let f = 0; f < 6; f++) {
    // row 0 back_stage pixel at (f*112 + 5, 5)
    const bAt = (5 * 672 + (f * 112 + 5)) * 4;
    sheet.data[bAt] = 0x47; sheet.data[bAt + 1] = 0xf4; sheet.data[bAt + 2] = 0xe9; sheet.data[bAt + 3] = 255;
    // row 1 front_props pixel at (f*112 + 10, 64 + 10)
    const fAt = (74 * 672 + (f * 112 + 10)) * 4;
    sheet.data[fAt] = 0xf5; sheet.data[fAt + 1] = 0x5b; sheet.data[fAt + 2] = 0xa6; sheet.data[fAt + 3] = 255;
  }
  writeFileSync(path.join(images, 'tray_act_intj_s1.png'), encodePng(sheet));

  writeFileSync(
    path.join(data, 'assets.csv'),
    [
      'id,path,kind,source,license,license_file',
      'item_ring,res://assets/images/item_ring.png,image,test,own-work,',
      'crow_sit_0,res://assets/images/crow_sit_0.png,image,test,own-work,',
      'crow_sit_1,res://assets/images/crow_sit_1.png,image,test,own-work,',
      'tray_act_intj_s1,res://assets/images/tray_act_intj_s1.png,image,test,own-work,',
    ].join('\n') + '\n',
  );

  writeFileSync(
    path.join(data, 'crow_looks.csv'),
    [
      'id,look,frame,sec,asset,head_x,head_y,neck_x,neck_y,feet_x,feet_y,hold_x,hold_y',
      'sit_0,sit,0,0.3,crow_sit_0,15,2,14,8,12,23,-1,-1',
      'sit_1,sit,1,0.3,crow_sit_1,15,4,14,10,12,23,-1,-1',
    ].join('\n') + '\n',
  );

  writeFileSync(
    path.join(gddArt, 'art-studio.contract.json'),
    JSON.stringify({
      version: 1,
      title: 'Test Studio Project',
      categories: [
        { id: 'crow_looks', label: '까마귀', order: 1 },
        { id: 'tray_acts', label: '트레이', order: 2 },
        { id: 'items', label: '아이템', order: 3 },
      ],
      rules: [
        {
          type: 'multiframe_anchors',
          category: 'crow_looks',
          idPrefix: 'crow_look',
          csv: 'crow_looks.csv',
          groupColumn: 'look',
          frameColumn: 'frame',
          assetColumn: 'asset',
          bottomBaseline: true,
        },
        {
          type: 'sheet_2row',
          category: 'tray_acts',
          pattern: '^tray_act_',
          frameWidth: 112,
          frameHeight: 64,
          frameCount: 6,
          layers: ['back_stage', 'front_props'],
        },
        {
          type: 'single_rule',
          category: 'items',
          pattern: '^item_',
          safeMargin: 1,
        },
      ],
    }, null, 2),
  );

  return { slug: 'test-proj', root, game, data, gdd, studio };
}

test('aseprite-codec round-trips layers, lock flags, tags, palette, and pixel data', () => {
  const artImg = paintSolid(8, 8, [0x47, 0xf4, 0xe9, 255], 1);
  const refImg = paintSolid(8, 8, [0xf5, 0x5b, 0xa6, 255], 0);
  const buf = encodeAseprite({
    width: 8,
    height: 8,
    palette: ['0d0c27', '47f4e9', 'fdd636', 'f55ba6'],
    layers: [
      { name: '_REF_ORIGINAL', visible: true, editable: false, lockedMovement: true, opacity: 96 },
      { name: 'ART', visible: true, editable: true, lockedMovement: false, opacity: 255 },
    ],
    frames: [
      {
        durationMs: 250,
        cels: [
          { layerIndex: 0, width: 8, height: 8, data: refImg.data },
          { layerIndex: 1, width: 8, height: 8, data: artImg.data },
        ],
      },
    ],
    tags: [{ name: 'idle', from: 0, to: 0, direction: 0 }],
  });

  const dec = decodeAseprite(buf);
  assert.equal(dec.width, 8);
  assert.equal(dec.height, 8);
  assert.equal(dec.layers.length, 2);
  assert.equal(dec.layers[0].name, '_REF_ORIGINAL');
  assert.equal(dec.layers[0].editable, false);
  assert.equal(dec.layers[0].lockedMovement, true);
  assert.equal(dec.layers[0].opacity, 96);
  assert.equal(dec.layers[1].name, 'ART');
  assert.equal(dec.layers[1].editable, true);
  assert.equal(dec.palette.length, 4);
  assert.equal(dec.tags.length, 1);
  assert.equal(dec.tags[0].name, 'idle');
  assert.equal(dec.frames[0].durationMs, 250);

  // Composite excluding '_' layers must return exact ART pixels (corner (0,0) transparent, (1,1) cyan)
  const comp = compositeFrame(dec, 0, { excludePrefixes: ['_'] });
  assert.equal(comp.data[3], 0);
  const p11 = (1 * 8 + 1) * 4;
  assert.deepEqual([...comp.data.subarray(p11, p11 + 4)], [0x47, 0xf4, 0xe9, 255]);
});

test('zip codec round-trips UTF-8 paths and binary buffers with CRC verification', () => {
  const payload = Buffer.from('안녕하세요 Art Studio ZIP 테스트 1234567890'.repeat(20), 'utf8');
  const raw = encodeZip([
    { name: 'work/까마귀/crow_sit.aseprite', data: payload },
    { name: 'README.txt', data: Buffer.from('hello', 'utf8') },
  ]);
  const entries = decodeZip(raw);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'work/까마귀/crow_sit.aseprite');
  assert.equal(Buffer.compare(entries[0].data, payload), 0);
  assert.equal(entries[1].data.toString('utf8'), 'hello');
});

test('crow-hoard contract covers all 372 assets with evo_01_crow first and zero legacy crow_looks or misc orphans', () => {
  const p = requireProject('crow-hoard');
  const c = loadContract(p);
  assert.equal(c.totalAssets, 372);
  assert.equal(c.palette.length, 38);
  assert.equal(c.slotsById.size, c.slots.length, 'all slot IDs must be unique');
  assert.equal(c.slots.filter((s) => s.category === 'misc').length, 0, 'zero misc orphans in crow-hoard');
  assert.equal(c.slots.filter((s) => s.category === 'crow_looks').length, 0, 'legacy 24x24 crow_looks must be removed');
  assert.equal(c.slots[0]?.id, 'evo_evo_01_crow', 'default first slot must be evo_01_crow');

  const covered = new Set(c.slots.flatMap((s) => s.assetIds));
  assert.equal(covered.size, c.totalAssets, 'every single PNG in assets.csv must belong to a slot');
});

test('compiler round-trips single, multiframe_anchors (+CSV sync), and sheet_2row + enforces guardrails', () => {
  const p = makeTempProject();
  try {
    const c = loadContract(p);

    // 1. 2-row 6-frame sheet round-trip bit-exact check
    const traySlot = c.slotsById.get('tray_act_intj_s1');
    const trayAse = buildTemplateAseprite(p, c, traySlot);
    const trayCompiled = compileAsepriteBuffer(p, c, traySlot, trayAse);
    assert.equal(trayCompiled.report.ok, true);
    assert.equal(trayCompiled.report.warnings.length, 0);
    const outSheet = trayCompiled.outputs[0].image;
    assert.equal(outSheet.width, 672);
    assert.equal(outSheet.height, 128);
    const bAt = (5 * 672 + 5) * 4;
    const fAt = (74 * 672 + 10) * 4;
    assert.deepEqual([...outSheet.data.subarray(bAt, bAt + 4)], [0x47, 0xf4, 0xe9, 255]);
    assert.deepEqual([...outSheet.data.subarray(fAt, fAt + 4)], [0xf5, 0x5b, 0xa6, 255]);

    // 2. Hard REJECT when canvas size or layer is wrong
    const badSizeAse = encodeAseprite({
      width: 32,
      height: 32,
      palette: c.palette,
      layers: [{ name: 'WRONG_LAYER', visible: true, editable: true }],
      frames: [{ durationMs: 200, cels: [{ layerIndex: 0, width: 32, height: 32, data: paintSolid(32, 32, [71, 244, 233, 255]).data }] }],
    });
    const itemSlot = c.slotsById.get('item_ring');
    const badRes = compileAsepriteBuffer(p, c, itemSlot, badSizeAse);
    assert.equal(badRes.report.ok, false);
    assert.ok(badRes.report.rejects.some((r) => r.code === 'CANVAS_SIZE'));
    assert.ok(badRes.report.rejects.some((r) => r.code === 'MISSING_LAYER'));

    // 3. Soft WARN + 1-click Auto-Fix (semi-transparent alpha + off-palette color)
    const dirtyImg = paintSolid(16, 16, [12, 200, 190, 180], 1);
    const dirtyAse = encodeAseprite({
      width: 16,
      height: 16,
      palette: c.palette,
      layers: [{ name: 'ART', visible: true, editable: true }],
      frames: [{ durationMs: 200, cels: [{ layerIndex: 0, width: 16, height: 16, data: dirtyImg.data }] }],
    });
    const warnRes = compileAsepriteBuffer(p, c, itemSlot, dirtyAse);
    assert.equal(warnRes.report.ok, true);
    assert.ok(warnRes.report.warnings.some((w) => w.code === 'SEMI_ALPHA'));
    assert.ok(warnRes.report.warnings.some((w) => w.code === 'OFF_PALETTE'));

    const fixedRes = compileAsepriteBuffer(p, c, itemSlot, dirtyAse, { fixAlpha: true, fixPalette: true });
    assert.equal(fixedRes.report.ok, true);
    assert.equal(fixedRes.report.warnings.length, 0);

    // 4. Multiframe anchors CSV sync + duration sync
    const crowSlot = c.slotsById.get('crow_look_sit');
    const anchorImg = makeImage(24, 24);
    const headAt = (1 * 24 + 16) * 4; // move head from (15,2) to (16,1)
    anchorImg.data[headAt] = 255; anchorImg.data[headAt + 1] = 0; anchorImg.data[headAt + 2] = 255; anchorImg.data[headAt + 3] = 255;
    const crowAse = encodeAseprite({
      width: 24,
      height: 24,
      palette: c.palette,
      layers: [
        { name: 'ART', visible: true, editable: true },
        { name: '_ANCHORS', visible: true, editable: true },
      ],
      frames: [
        {
          durationMs: 450,
          cels: [
            { layerIndex: 0, width: 24, height: 24, data: paintSolid(24, 24, [0x47, 0xf4, 0xe9, 255]).data },
            { layerIndex: 1, width: 24, height: 24, data: anchorImg.data },
          ],
        },
        {
          durationMs: 300,
          cels: [
            { layerIndex: 0, width: 24, height: 24, data: paintSolid(24, 24, [0xf5, 0x5b, 0xa6, 255]).data },
          ],
        },
      ],
      tags: [{ name: 'sit', from: 0, to: 1, direction: 0 }],
    });
    const crowCompiled = compileAsepriteBuffer(p, c, crowSlot, crowAse);
    assert.equal(crowCompiled.report.ok, true);
    const applyRes = applyCompiledOutputs(p, crowSlot, crowCompiled, { stageOnly: false });
    assert.equal(applyRes.csvSynced, true);
    const csvAfter = readFileSync(path.join(p.data, 'crow_looks.csv'), 'utf8');
    assert.ok(csvAfter.includes('sit_0,sit,0,0.45,crow_sit_0,16,1,'), `expected updated CSV row, got:\n${csvAfter}`);

    // 5. PNG replacement + Revert to original backup
    const newItemPng = encodePng(paintSolid(16, 16, [0x47, 0xf4, 0xe9, 255], 1));
    const pngRes = replaceSinglePng(p, c, itemSlot, 'item_ring', newItemPng);
    assert.equal(pngRes.applied, true);
    const afterReplace = decodePng(readFileSync(path.join(p.game, 'assets', 'images', 'item_ring.png')));
    assert.equal(afterReplace.data[(1 * 16 + 1) * 4], 0x47);
    revertSlotToOriginal(p, c, itemSlot);
    const afterRevert = decodePng(readFileSync(path.join(p.game, 'assets', 'images', 'item_ring.png')));
    assert.equal(afterRevert.data[(1 * 16 + 1) * 4], 0xfd);

    // 6. Art Kit export -> import -> stage -> promote + Artist Lock protection
    const manifest = loadManifest(p);
    updateSlotState(manifest, itemSlot, { status: 'todo', note: '골드 테두리 유지' });
    saveManifest(p, manifest);

    const kit = exportArtKit(p, c, manifest, { statuses: ['todo'] });
    assert.equal(kit.slotCount, 1);
    const imported = importArtKit(p, c, loadManifest(p), kit.zipBuf, { autoApply: false });
    assert.equal(imported.passed, 1);
    assert.equal(imported.rejected, 0);

    const promo = promoteStagedSlot(p, c, itemSlot);
    assert.deepEqual(promo.promoted, ['item_ring']);
    const m2 = loadManifest(p);
    updateSlotState(m2, itemSlot, { status: 'approved', artistLocked: true });
    saveManifest(p, m2);
    assert.ok(isArtistLocked(p.root, 'item_ring'), 'approved slot must lock its underlying asset IDs');
  } finally {
    rmSync(p.root, { recursive: true, force: true });
  }
});

test('Art Studio HTTP server serves UI, state, .aseprite download, compile, and kit export', async () => {
  const p = makeTempProject();
  const srv = createArtStudioServer(p, { port: 0, enableWatcher: false });
  try {
    const info = await srv.listen();
    const stateRes = await fetch(`${info.url}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.slots.length, 3);

    const aseRes = await fetch(`${info.url}/api/slot/item_ring/aseprite`);
    assert.equal(aseRes.status, 200);
    const aseBuf = Buffer.from(await aseRes.arrayBuffer());
    const dec = decodeAseprite(aseBuf);
    assert.equal(dec.width, 16);

    const compileRes = await fetch(`${info.url}/api/slot/item_ring/compile`, { method: 'POST', body: aseBuf });
    assert.equal(compileRes.status, 200);
    const compJson = await compileRes.json();
    assert.equal(compJson.ok, true);

    const kitRes = await fetch(`${info.url}/api/kit/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(kitRes.status, 200);
    const kitEntries = decodeZip(Buffer.from(await kitRes.arrayBuffer()));
    assert.ok(kitEntries.some((e) => e.name === 'preview.html'));
    assert.ok(kitEntries.some((e) => e.name === 'palette.gpl'));
    assert.ok(kitEntries.some((e) => e.name.endsWith('item_ring.aseprite')));
  } finally {
    await srv.close();
    rmSync(p.root, { recursive: true, force: true });
  }
});

test('publishStaticSite emits self-contained GitHub Pages bundle (public and AES-256-GCM encrypted)', () => {
  const p = makeTempProject();
  const outPublic = path.join(p.root, 'docs-public');
  const outEnc = path.join(p.root, 'docs-enc');
  try {
    // Fail-closed without password or allowPublic
    assert.throws(() => publishStaticSite(p, outPublic, { password: '' }), /ART_STUDIO_PASSWORD/);

    // Explicit public bundle
    const res = publishStaticSite(p, outPublic, { password: '', allowPublic: true });
    assert.equal(res.encrypted, false);
    assert.equal(res.slots, 3);
    assert.equal(res.assets, 4);
    assert.equal(res.templates, 3);
    assert.ok(existsSync(path.join(outPublic, 'index.html')));
    assert.ok(existsSync(path.join(outPublic, 'browser-codec.js')));
    assert.ok(existsSync(path.join(outPublic, '.nojekyll')));
    assert.ok(existsSync(path.join(outPublic, 'palette.gpl')));
    assert.ok(existsSync(path.join(outPublic, 'data', 'state.json')));
    assert.ok(existsSync(path.join(outPublic, 'assets', 'item_ring.png')));

    // Encrypted AES-256-GCM bundle (zero plaintext assets/state/templates!)
    const secret = 'studio-secret-2026!';
    const encRes = publishStaticSite(p, outEnc, { password: secret });
    assert.equal(encRes.encrypted, true);
    assert.equal(existsSync(path.join(outEnc, 'data', 'state.json')), false, 'no plaintext state.json');
    assert.equal(existsSync(path.join(outEnc, 'assets', 'item_ring.png')), false, 'no plaintext PNG');
    assert.equal(existsSync(path.join(outEnc, 'templates', 'item_ring.aseprite')), false, 'no plaintext .aseprite');
    assert.equal(existsSync(path.join(outEnc, 'palette.gpl')), false, 'no plaintext palette.gpl');

    const authRaw = readFileSync(path.join(outEnc, 'data', 'auth.json'), 'utf8');
    assert.ok(!authRaw.includes(secret), 'auth.json must never contain the password');
    const auth = JSON.parse(authRaw);
    assert.equal(auth.encrypted, true);

    const goodKey = deriveKey(secret, Buffer.from(auth.salt, 'base64'), auth.iterations);
    const badKey = deriveKey('wrong-password', Buffer.from(auth.salt, 'base64'), auth.iterations);

    const stateEnc = readFileSync(path.join(outEnc, 'data', 'state.enc'));
    assert.throws(() => decryptBuffer(stateEnc, badKey), 'wrong password must fail GCM authentication');
    const decState = JSON.parse(decryptBuffer(stateEnc, goodKey).toString('utf8'));
    assert.equal(decState.slots.length, 3);

    const tplPlain = decryptBuffer(readFileSync(path.join(outEnc, 'templates', 'item_ring.enc')), goodKey);
    const decAse = decodeAseprite(tplPlain);
    assert.equal(decAse.width, 16);
    assert.equal(decAse.height, 16);
  } finally {
    rmSync(p.root, { recursive: true, force: true });
  }
});

test('Art Studio HTTP server enforces HttpOnly cookie auth when password is configured', async () => {
  const p = makeTempProject();
  const srv = createArtStudioServer(p, { port: 0, enableWatcher: false, password: 'my-dev-password' });
  try {
    const info = await srv.listen();
    const unauth = await fetch(`${info.url}/api/state`);
    assert.equal(unauth.status, 401);

    const badLogin = await fetch(`${info.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'nope' }),
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await fetch(`${info.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'my-dev-password' }),
    });
    assert.equal(okLogin.status, 200);
    const setCookie = okLogin.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('art_studio_session='), 'login must set session cookie');
    const cookie = setCookie.split(';')[0];

    const authedState = await fetch(`${info.url}/api/state`, { headers: { cookie } });
    assert.equal(authedState.status, 200);

    const logout = await fetch(`${info.url}/api/auth/logout`, { method: 'POST', headers: { cookie } });
    assert.equal(logout.status, 200);

    const afterLogout = await fetch(`${info.url}/api/state`, { headers: { cookie } });
    assert.equal(afterLogout.status, 401);
  } finally {
    await srv.close();
    rmSync(p.root, { recursive: true, force: true });
  }
});
