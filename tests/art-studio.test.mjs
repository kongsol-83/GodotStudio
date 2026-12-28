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
import { inspectImagePixels } from '../tools/art-studio/guardrail.mjs';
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

test('crow-hoard contract covers all assets with evo_01_crow first, buyerPacks SSOT, and zero legacy ghosts', () => {
  const p = requireProject('crow-hoard');
  const c = loadContract(p);
  assert.ok(c.totalAssets >= 383, `expected >= 383 image assets, got ${c.totalAssets}`);
  assert.equal(c.palette.length, 64);
  assert.equal(c.slotsById.size, c.slots.length, 'all slot IDs must be unique');
  assert.equal(c.slots.filter((s) => s.category === 'misc').length, 0, 'zero misc orphans in crow-hoard');
  assert.equal(c.slots.filter((s) => s.category === 'crow_looks').length, 0, 'legacy 24x24 crow_looks must be removed');
  for (const legacy of ['cat_ears_up', 'cat_ears_fold', 'cat_ears_flat', 'cat_face_none']) {
    assert.equal(c.assetsById.has(legacy), false, `legacy unused asset ${legacy} must be removed`);
  }
  assert.equal(c.slots[0]?.id, 'evo_evo_01_crow', 'default first slot must be evo_01_crow');

  const covered = new Set(c.slots.flatMap((s) => s.assetIds));
  assert.equal(covered.size, c.totalAssets, 'every single PNG in assets.csv must belong to a slot');

  // Verify buyerPacks SSOT matches game/data/ui.csv and zero semi-alpha on all 10 ledgers
  const uiRows = new Map(
    readFileSync(path.join(p.data, 'ui.csv'), 'utf8')
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((line) => {
        const [k, v] = line.split(',');
        return [k, Number(v)];
      }),
  );
  assert.equal(c.simulator.buyerPacks.length, 5, 'must expose all 5 buyer packs');
  for (const bp of c.simulator.buyerPacks) {
    assert.ok(bp.bodyAssetId && c.assetsById.has(bp.bodyAssetId), `${bp.pack} must expose valid bodyAssetId`);
    assert.deepEqual(bp.layerOffset, {
      left: uiRows.get('ui.haggle.art_layer_left'),
      top: uiRows.get('ui.haggle.art_layer_top'),
    }, `${bp.pack} layerOffset must match ui.csv`);
    assert.equal(bp.tailTuck, uiRows.get('ui.haggle.art_tail_tuck'), `${bp.pack} tailTuck must match ui.csv`);
    assert.deepEqual(bp.zOrder, ['back', 'tail', 'body', 'ledger'], `${bp.pack} must lock Z-order with ledger in front`);
    for (const ledgerPart of bp.parts.filter((pt) => pt.layerRole === 'ledger')) {
      const asset = c.assetsById.get(ledgerPart.assetId);
      const img = decodePng(readFileSync(asset.absPath), ledgerPart.assetId);
      const stat = inspectImagePixels(img, c.palette);
      assert.equal(stat.semiAlphaCount, 0, `${ledgerPart.assetId} must have 0 semi-alpha pixels`);
    }
  }

  // Verify layered_pack_layers template embeds _REF_BODY in tail < _REF_BODY < ledger Z-order and round-trips cleanly
  const catPartsSlot = c.slotsById.get('cat_parts');
  assert.ok(catPartsSlot && catPartsSlot.format === 'layered_pack_layers');
  const catPartsAse = buildTemplateAseprite(p, c, catPartsSlot);
  const catPartsDec = decodeAseprite(catPartsAse);
  const refBodyLayer = catPartsDec.layers.find((l) => l.name === '_REF_BODY');
  assert.ok(refBodyLayer && refBodyLayer.editable === false, 'cat_parts template must embed locked _REF_BODY');
  const tailMaxIdx = Math.max(...catPartsDec.layers.filter((l) => l.name.startsWith('tail_')).map((l) => l.index));
  const ledgerMinIdx = Math.min(...catPartsDec.layers.filter((l) => l.name.startsWith('ledger_')).map((l) => l.index));
  assert.ok(tailMaxIdx < refBodyLayer.index && refBodyLayer.index < ledgerMinIdx, 'template layer order must be tail < _REF_BODY < ledger');
  const refBodyImg = compositeFrame(catPartsDec, 0, { onlyLayer: '_REF_BODY', includeHidden: true, ignoreLayerOpacity: true });
  let refMinX = 96, refMinY = 96;
  for (let y = 0; y < 96; y++) {
    for (let x = 0; x < 96; x++) {
      if (refBodyImg.data[(y * 96 + x) * 4 + 3] > 0) {
        if (x < refMinX) refMinX = x;
        if (y < refMinY) refMinY = y;
      }
    }
  }
  assert.ok(refMinX >= uiRows.get('ui.haggle.art_layer_left') && refMinX < 96, '_REF_BODY left must sit inside art_layer_left box');
  assert.ok(refMinY >= uiRows.get('ui.haggle.art_layer_top') && refMinY < 96, '_REF_BODY top must sit inside art_layer_top box');
  const catPartsComp = compileAsepriteBuffer(p, c, catPartsSlot, catPartsAse);
  assert.equal(catPartsComp.report.ok, true);
  assert.equal(catPartsComp.report.warnings.filter((w) => w.code === 'SEMI_ALPHA').length, 0, 'cat_parts round-trip must have 0 SEMI_ALPHA warnings');
  assert.equal(catPartsComp.outputs.length, 5, 'cat_parts round-trip must extract only the 5 editable parts (excluding _REF_BODY)');

  // Verify per-frame 128x128 anchors from evolution_anchors.csv across all 32 evolutions
  assert.equal(c.simulator.crowLooks.length, 32, 'simulator must expose all 32 evolution looks');
  const baby = c.simulator.crowLooks.find((l) => l.look === 'evo_01_crow');
  assert.ok(baby && baby.frames.length === 9, 'evo_01_crow must have 9 frames');
  assert.equal(baby.frames[0].anchors.feet.y, 124);
  assert.ok(baby.frames[0].anchors.footL >= 0 && baby.frames[0].anchors.footR > baby.frames[0].anchors.footL, 'evo_01_crow must define split left/right leg anchors');
  for (const look of c.simulator.crowLooks) {
    assert.equal(look.frames.length, 9, `${look.look} must have 9 frames`);
    for (const f of look.frames) {
      assert.ok(
        f.anchors.head.y >= 0 && f.anchors.neck.y > f.anchors.head.y && f.anchors.feet.y > f.anchors.neck.y && f.anchors.feet.y < 128,
        `${look.look} anchors must be ordered inside 128x128 (got head=${f.anchors.head.y}, neck=${f.anchors.neck.y}, feet=${f.anchors.feet.y})`,
      );
    }
  }

  // Verify evolution_set .aseprite template embeds _ANCHORS layer and compiles cleanly
  const babySlot = c.slotsById.get('evo_evo_01_crow');
  const babyAse = buildTemplateAseprite(p, c, babySlot);
  const babyDec = decodeAseprite(babyAse);
  assert.ok(babyDec.layers.some((l) => l.name === '_ANCHORS'), 'evolution_set template must embed _ANCHORS layer');
  const babyComp = compileAsepriteBuffer(p, c, babySlot, babyAse);
  assert.equal(babyComp.report.ok, true);
  assert.equal(babyComp.anchorUpdates.length, 9, 'all 9 frames must round-trip _ANCHORS coordinates');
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

    const stageRendererRes = await fetch(`${info.url}/stage-renderer.js`);
    assert.equal(stageRendererRes.status, 200);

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

test('browser-codec matches server compiler/guardrail (ignoreLayerOpacity + MISSING_TAG) and docs/ UI stays bit-identical', async () => {
  const browserCodec = await import('../tools/art-studio/ui/browser-codec.js');
  const p = requireProject('crow-hoard');
  const c = loadContract(p);

  // 1. ignoreLayerOpacity=true ignores layer.opacity but preserves cel.opacity identically to server aseprite-codec.mjs
  const lowOpAseBuf = encodeAseprite({
    width: 8,
    height: 8,
    palette: c.palette,
    layers: [{ name: 'ledger_open', visible: true, editable: true, opacity: 120 }],
    frames: [{ durationMs: 200, cels: [{ layerIndex: 0, width: 8, height: 8, opacity: 255, data: paintSolid(8, 8, [71, 244, 233, 255]).data }] }],
    tags: [],
  });
  const dec = await browserCodec.decodeAsepriteBrowser(lowOpAseBuf);
  const fullAlpha = browserCodec.compositeAseFrameBrowser(dec, 0, { onlyLayer: 'ledger_open', includeHidden: true, ignoreLayerOpacity: true });
  assert.equal(fullAlpha.data[3], 255, 'ignoreLayerOpacity=true must preserve full alpha 255 when cel.opacity=255');

  const celOpAseBuf = encodeAseprite({
    width: 8,
    height: 8,
    palette: c.palette,
    layers: [{ name: 'ledger_open', visible: true, editable: true, opacity: 120 }],
    frames: [{ durationMs: 200, cels: [{ layerIndex: 0, width: 8, height: 8, opacity: 128, data: paintSolid(8, 8, [71, 244, 233, 255]).data }] }],
    tags: [],
  });
  const srvDec = decodeAseprite(celOpAseBuf);
  const brwDec = await browserCodec.decodeAsepriteBrowser(celOpAseBuf);
  const srvImg = compositeFrame(srvDec, 0, { onlyLayer: 'ledger_open', includeHidden: true, ignoreLayerOpacity: true });
  const brwImg = browserCodec.compositeAseFrameBrowser(brwDec, 0, { onlyLayer: 'ledger_open', includeHidden: true, ignoreLayerOpacity: true });
  assert.equal(brwImg.data[3], srvImg.data[3], 'browser ignoreLayerOpacity must match server cel.opacity handling');
  assert.equal(brwImg.data[3], 128, 'cel.opacity=128 must yield alpha=128 even when ignoreLayerOpacity=true');

  // 2. validateAndExtractAseBrowser rejects missing requiredTags (MISSING_TAG)
  const fakeSlot = {
    canvas: { width: 8, height: 8 },
    expectedFrames: 1,
    requiredLayers: ['ART'],
    requiredTags: ['loop'],
    assetIds: ['test_asset'],
    format: 'single',
  };
  const noTagBuf = encodeAseprite({
    width: 8,
    height: 8,
    palette: c.palette,
    layers: [{ name: 'ART', visible: true, editable: true }],
    frames: [{ durationMs: 200, cels: [{ layerIndex: 0, width: 8, height: 8, data: paintSolid(8, 8, [71, 244, 233, 255]).data }] }],
    tags: [],
  });
  const decNoTag = await browserCodec.decodeAsepriteBrowser(noTagBuf);
  // Provide minimal document stub only if needed — validateAndExtractAseBrowser uses rgbaToDataUrl only when browser DOM exists
  const origDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ putImageData() {} }),
      toDataURL: () => 'data:image/png;base64,',
    }),
  };
  const origImageData = globalThis.ImageData;
  if (!globalThis.ImageData) {
    globalThis.ImageData = class { constructor(d, w, h) { this.data = d; this.width = w; this.height = h; } };
  }
  try {
    const res = browserCodec.validateAndExtractAseBrowser(fakeSlot, decNoTag, c.palette);
    assert.equal(res.report.ok, false, 'missing required tag must fail validation');
    assert.ok(res.report.rejects.some((r) => r.code === 'MISSING_TAG'), 'must report MISSING_TAG reject');
  } finally {
    globalThis.document = origDoc;
    if (origImageData === undefined) delete globalThis.ImageData;
  }

  // 3. Published docs/ UI files must stay bit-identical to tools/art-studio/ui/*
  const uiDir = path.resolve('tools/art-studio/ui');
  const docsDir = path.resolve('docs');
  for (const name of ['index.html', 'studio.css', 'studio.js', 'browser-codec.js', 'stage-renderer.js']) {
    const srcBuf = readFileSync(path.join(uiDir, name));
    const dstBuf = readFileSync(path.join(docsDir, name));
    assert.equal(Buffer.compare(srcBuf, dstBuf), 0, `docs/${name} must be bit-identical to tools/art-studio/ui/${name}`);
  }
});

test('crow-hoard stage simulator SSOT & real astronomical constellation/time math match in-game rules', async () => {
  const stageMod = await import('../tools/art-studio/ui/stage-renderer.js');
  const p = requireProject('crow-hoard');
  const c = loadContract(p);
  const st = c.simulator.stage;
  assert.ok(st, 'crow-hoard must expose simulator.stage SSOT');
  assert.equal(st.zones.length, 8, 'must include all 8 zones');
  assert.equal(st.skyHours.length, 7, 'must include all 7 sky_hours keyframes');
  assert.equal(st.constellations.length, 48, 'must include all 48 real constellations');
  assert.equal(st.cities.length, 5, 'must include 5 observer city presets');
  for (const z of st.zones) {
    assert.ok(z.roofBackAssetId && c.assetsById.has(z.roofBackAssetId), `${z.id} roofBackAssetId must exist`);
    assert.ok(z.roofFrontAssetId && c.assetsById.has(z.roofFrontAssetId), `${z.id} roofFrontAssetId must exist`);
  }
  assert.ok(st.assets.ground && st.assets.polePiece && st.assets.poleTop && st.assets.nest, 'stage foreground assets must resolve');
  assert.equal(st.constellations.find((x) => x.id === 'corvus')?.name, '까마귀자리');

  // Time interpolation (night, day, dusk, midnight wrap)
  const night = stageMod.mixSkyHours(st.skyHours, 2.0);
  const noon = stageMod.mixSkyHours(st.skyHours, 12.0);
  const wrapLate = stageMod.mixSkyHours(st.skyHours, 23.75);
  assert.equal(night.stars, 1);
  assert.equal(noon.stars, 0);
  assert.ok(wrapLate.stars > 0.9 && wrapLate.stars <= 1.0, 'midnight wrap must keep night star visibility high');

  // Astronomical projection: April 15 22:30 Seoul South -> Corvus visible; Jan 15 21:30 Seoul South -> Orion visible; May 15 22:00 Sydney South -> Crux visible
  const layout = stageMod.computeStageLayout(180, 520, st.viewport);
  assert.ok(layout.clearTop - layout.coverY >= 44, 'default 180x520 viewport must leave >=44px clear sky above nest for moon & stratosphere');
  const seoul = st.cities.find((x) => x.id === 'seoul');
  const sydney = st.cities.find((x) => x.id === 'sydney');
  const unixApr = stageMod.computeUnixForDateAndHour(2026, 4, 15, 22.5, seoul.tzMin);
  const aprList = stageMod.projectVisibleConstellations(st.constellations, layout.constellationRect, seoul.lat, seoul.lon, unixApr, 180);
  assert.ok(aprList.some((x) => x.id === 'corvus'), `April Seoul southern sky must show Corvus, got: ${aprList.map((x) => x.id).join(',')}`);

  const unixJan = stageMod.computeUnixForDateAndHour(2026, 1, 15, 21.5, seoul.tzMin);
  const janList = stageMod.projectVisibleConstellations(st.constellations, layout.constellationRect, seoul.lat, seoul.lon, unixJan, 180);
  assert.ok(janList.some((x) => x.id === 'orion'), `January Seoul southern sky must show Orion, got: ${janList.map((x) => x.id).join(',')}`);

  const unixMaySyd = stageMod.computeUnixForDateAndHour(2026, 5, 15, 22.0, sydney.tzMin);
  const sydList = stageMod.projectVisibleConstellations(st.constellations, layout.constellationRect, sydney.lat, sydney.lon, unixMaySyd, 180);
  assert.ok(sydList.some((x) => x.id === 'crux'), `May Sydney southern sky must show Crux, got: ${sydList.map((x) => x.id).join(',')}`);

  // Hover-only progressive draw-on + glow + name fade-in and reverse fade-out
  const idle = stageMod.computeConstellationTrace(0, 5);
  assert.equal(idle.lineProg, 0);
  assert.equal(idle.glowProg, 0);
  assert.equal(idle.nameProg, 0);

  const mid = stageMod.computeConstellationTrace(0.45, 5);
  assert.ok(mid.lineProg > 0.3 && mid.lineProg < 1, 'mid hover must progressively draw constellation lines');
  assert.ok(mid.glowProg > 0.3 && mid.glowProg < 1, 'mid hover must illuminate lines and stars');
  assert.ok(mid.nameProg > 0 && mid.nameProg < 1, 'mid hover must simultaneously fade in name label');
  assert.equal(mid.sparkActive, true, 'mid hover must show leading trace spark');

  const full = stageMod.computeConstellationTrace(1, 5);
  assert.equal(full.lineProg, 1);
  assert.equal(full.glowProg, 1);
  assert.equal(full.nameProg, 1);
  assert.equal(full.sparkActive, false);

  const revMap = {};
  stageMod.stepConstellationReveal(revMap, ['corvus'], 0.3);
  const afterIn = revMap.corvus ?? 0;
  assert.ok(afterIn > 0.2 && afterIn < 1, 'hovering must ramp reveal smoothly from 0 toward 1');
  stageMod.stepConstellationReveal(revMap, ['corvus'], 0.8);
  assert.equal(revMap.corvus, 1, 'sustained hover must reach full reveal 1.0');
  // Unhover reverses the exact same curve: name fades first (p: 1 -> 0.22), lines untrace back to 0
  stageMod.stepConstellationReveal(revMap, [], 0.3);
  const afterOut = revMap.corvus ?? 0;
  assert.ok(afterOut > 0 && afterOut < 1, 'unhovering must reverse smoothly from 1 toward 0');
  const revMid = stageMod.computeConstellationTrace(afterOut, 5);
  assert.ok(revMid.nameProg < revMid.lineProg, 'reverse fade must dim name ahead of final line untrace');
  stageMod.stepConstellationReveal(revMap, [], 0.8);
  assert.equal(revMap.corvus, undefined, 'completed reverse fade must clean up reveal entry to hidden idle state');
});

test('사운드 미리듣기 API: 카탈로그·분석·스펙트로그램·범위 요청을 주고 경로 탈출은 막는다', async () => {
  const p = requireProject('crow-hoard');
  const srv = createArtStudioServer(p, { port: 0, enableWatcher: false });
  try {
    const info = await srv.listen();
    assert.equal((await fetch(`${info.url}/sound-preview.js`)).status, 200);

    const cat = await (await fetch(`${info.url}/api/sounds`)).json();
    assert.ok(cat.categories.some((c) => c.id === 'moment') && cat.categories.some((c) => c.id === 'bgm'));
    const purr = cat.sounds.find((s) => s.id === 'crow_purr');
    assert.ok(purr, 'sounds.csv 의 crow_purr 가 카탈로그에 있어야 한다');
    assert.equal(purr.category, 'moment');
    assert.equal(purr.files.length, 2, '기본 + 변형 1개');
    assert.ok(purr.files.every((f) => f.exists && f.ext === 'wav' && f.ms > 600), '길이는 WAV 머리말에서 읽는다');
    assert.ok(purr.files[0].role && purr.files[0].math, '수학 합성 레시피의 role/math 가 따라온다');
    const ids = new Set(cat.sounds.flatMap((s) => s.files.map((f) => f.assetId)));
    assert.ok(cat.tracks.length > 0 && cat.tracks.every((t) => !ids.has(t.id)), 'BGM 목록은 sounds.csv 에 연결되지 않은 오디오 에셋만');
    assert.equal(new Set(cat.sounds.map((s) => s.id)).size, cat.sounds.length);

    const chime = await (await fetch(`${info.url}/api/sound/sfx_mimic_chime/info`)).json();
    assert.ok(chime.checks.length >= 10 && chime.checks.every((c) => c.ok), `레시피 검사 전부 통과해야 한다: ${JSON.stringify(chime.checks.filter((c) => !c.ok))}`);
    assert.ok(Math.abs(chime.lufs200 - -20) < 0.2);

    const levels = await (await fetch(`${info.url}/api/sound-levels`)).json();
    assert.ok(levels.crow_purr && Math.abs(levels.crow_purr.effective - (levels.crow_purr.lufs200 + purr.volumeDb)) < 0.05, '실효 레벨 = 변형 평균 L200 + volume_db');

    const png = Buffer.from(await (await fetch(`${info.url}/api/sound/sfx_mimic_chime/spectrogram.png`)).arrayBuffer());
    assert.equal(png.subarray(1, 4).toString(), 'PNG');

    const wavRes = await fetch(`${info.url}/api/sound-file/sfx_crow_purr`);
    assert.equal(wavRes.headers.get('content-type'), 'audio/wav');
    const wav = Buffer.from(await wavRes.arrayBuffer());
    assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
    const part = await fetch(`${info.url}/api/sound-file/sfx_crow_purr`, { headers: { range: 'bytes=0-99' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-99/${wav.length}`);
    assert.equal((await part.arrayBuffer()).byteLength, 100);
    const tail = await fetch(`${info.url}/api/sound-file/sfx_crow_purr`, { headers: { range: 'bytes=-10' } });
    assert.equal(tail.status, 206);
    assert.equal((await fetch(`${info.url}/api/sound-file/sfx_crow_purr`, { headers: { range: 'bytes=999999999-' } })).status, 416);

    for (const bad of ['nope', '..%2f..%2fpackage.json', '%2e%2e%2fpackage.json']) {
      assert.equal((await fetch(`${info.url}/api/sound-file/${bad}`)).status, 404, bad);
    }
    assert.equal((await fetch(`${info.url}/api/sound/nope/info`)).status, 404);
  } finally {
    await srv.close();
  }
});

test('사운드 미리듣기 분류·범위 파서', async () => {
  const { soundCategoryOf, parseByteRange } = await import('../tools/art-studio/sounds.mjs');
  assert.equal(soundCategoryOf('crow_purr'), 'moment');
  assert.equal(soundCategoryOf('mimic_chime'), 'moment');
  assert.equal(soundCategoryOf('voice_cat'), 'voice');
  assert.equal(soundCategoryOf('tier_great'), 'haggle');
  assert.equal(soundCategoryOf('press'), 'ui');
  assert.equal(soundCategoryOf('evolve'), 'system');
  assert.deepEqual(parseByteRange('bytes=5-9', 100), { start: 5, end: 9 });
  assert.deepEqual(parseByteRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange('bytes=0-999', 100), { start: 0, end: 99 });
  for (const bad of ['', 'bytes=', 'bytes=-', 'bytes=9-5', 'bytes=100-', 'items=1-2', undefined]) assert.equal(parseByteRange(bad, 100), null, String(bad));
});