// 아트 스튜디오 · 사운드 미리듣기. sounds.csv 의 재생 규칙(볼륨 dB · 피치 지터 · 변형 풀 · 동시 발음 수)을 게임과 같은 방식으로 재생하고,
// 파일별 스펙트로그램·라우드니스·수학 합성 레시피 검사를 함께 보여 준다. 로컬 Art Studio 서버(/api/sounds …)가 있어야 동작한다.

const LS_MASTER = 'godotstudio.artstudio.sound.master';
const LEVEL_MIN = -40; // 목록 막대의 범위(LUFS, 소형 스피커 모델 L200 + volume_db)
const LEVEL_MAX = -14;

const S = {
  h: null,
  catalog: null,
  entries: [],
  levels: {},
  selectedId: null,
  fileIdx: 0,
  cat: 'all',
  search: '',
  active: false,
  audioCtx: null,
  buffers: new Map(),
  lastVariant: new Map(),
  voices: new Map(), // 소리 ID -> 재생 중인 { src, startAt, rate, dur, assetId }
  master: 0.7,
  loop: false,
  raf: 0,
  playhead: null, // { assetId, startAt, rate, dur }
  lastPlayed: null,
  infoCache: new Map(),
  trackAudio: null,
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 1) => (Number.isFinite(n) ? (Math.round(n * 10 ** d) / 10 ** d).toString() : '-');
const centsOf = (jitter) => 1200 * Math.log2(1 + Math.max(0, jitter));

export function initSoundPreview(helpers) {
  S.h = helpers;
  const saved = Number(localStorage.getItem(LS_MASTER));
  if (Number.isFinite(saved) && saved >= 0 && saved <= 1 && localStorage.getItem(LS_MASTER) !== null) S.master = saved;
  const { $ } = helpers;
  $('#sndMaster').value = String(Math.round(S.master * 100));
  $('#sndMasterVal').textContent = `${Math.round(S.master * 100)}%`;
  $('#sndMaster').addEventListener('input', (e) => {
    S.master = Number(e.target.value) / 100;
    $('#sndMasterVal').textContent = `${e.target.value}%`;
    localStorage.setItem(LS_MASTER, String(S.master));
    if (S.trackAudio) S.trackAudio.volume = S.master;
  });
  $('#sndSearch').addEventListener('input', (e) => { S.search = e.target.value.trim().toLowerCase(); renderList(); });
  $('#sndCats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    S.cat = b.dataset.cat;
    renderCats();
    renderList();
  });
  $('#sndList').addEventListener('click', (e) => {
    const play = e.target.closest('[data-play]');
    const row = e.target.closest('[data-id]');
    if (!row) return;
    select(row.dataset.id);
    if (play) playSelected({ mix: true });
  });
  document.addEventListener('keydown', onKey);
}

export function onShowSound() {
  S.active = true;
  if (!S.catalog) loadCatalog();
}

export function onHideSound() {
  S.active = false;
  stopAll();
}

async function loadCatalog() {
  const { api, toast, $ } = S.h;
  try {
    S.catalog = await api('./api/sounds');
    S.entries = [
      ...S.catalog.sounds.map((s) => ({ ...s, kind: 'sfx' })),
      ...S.catalog.tracks.map((t) => ({ id: t.id, category: 'bgm', volumeDb: 0, pitchJitter: 0, maxVoices: 1, files: [t], kind: 'track' })),
    ];
    renderCats();
    renderList();
    api('./api/sound-levels').then((lv) => { S.levels = lv; updateLevels(); }).catch(() => {});
  } catch (e) {
    $('#sndList').innerHTML = `<div class="muted" style="padding:14px">사운드 목록을 불러오지 못했습니다: ${esc(e.message)}</div>`;
    toast(e.message, 'error');
  }
}

function visibleEntries() {
  const rank = Object.fromEntries(S.catalog.categories.map((c, i) => [c.id, i]));
  const ordered = S.entries.map((e, i) => [e, i]).sort((x, y) => (rank[x[0].category] ?? 99) - (rank[y[0].category] ?? 99) || x[1] - y[1]).map(([e]) => e); // 카테고리별로 묶고 sounds.csv 순서는 유지
  return ordered.filter((e) => {
    if (S.cat !== 'all' && e.category !== S.cat) return false;
    if (!S.search) return true;
    return e.id.toLowerCase().includes(S.search) || e.files.some((f) => f.assetId.toLowerCase().includes(S.search));
  });
}

function renderCats() {
  const { $ } = S.h;
  const counts = {};
  for (const e of S.entries) counts[e.category] = (counts[e.category] ?? 0) + 1;
  const chip = (id, label, n) => `<button class="snd-chip ${S.cat === id ? 'active' : ''}" data-cat="${id}">${esc(label)} <b>${n}</b></button>`;
  $('#sndCats').innerHTML = chip('all', '전체', S.entries.length)
    + S.catalog.categories.filter((c) => counts[c.id]).map((c) => chip(c.id, c.label, counts[c.id])).join('');
}

function levelPct(id) {
  const lv = S.levels[id];
  if (!lv) return 0;
  return Math.max(0, Math.min(100, ((lv.effective - LEVEL_MIN) / (LEVEL_MAX - LEVEL_MIN)) * 100));
}

function renderList() {
  const { $ } = S.h;
  const list = visibleEntries();
  const labelOf = Object.fromEntries(S.catalog.categories.map((c) => [c.id, c.label]));
  let html = '';
  let current = '';
  for (const e of list) {
    if (e.category !== current) {
      current = e.category;
      html += `<div class="snd-group">${esc(labelOf[current] ?? current)}</div>`;
    }
    const variants = e.files.length > 1 ? `<span class="snd-tag">변형 ×${e.files.length}</span>` : '';
    const jitter = e.pitchJitter > 0 ? `<span class="snd-tag">±${fmt(centsOf(e.pitchJitter), 0)}c</span>` : '';
    const math = e.files.some((f) => f.recipe) ? '<span class="snd-tag math" title="수학 합성 레시피가 있는 소리">∑</span>' : '';
    const missing = e.files.some((f) => !f.exists) ? '<span class="snd-tag bad">파일 없음</span>' : '';
    const vol = e.kind === 'sfx' ? `<span class="snd-tag">${fmt(e.volumeDb)}dB</span>` : '<span class="snd-tag">스트림</span>';
    html += `<div class="snd-row ${e.id === S.selectedId ? 'selected' : ''}" data-id="${esc(e.id)}">
      <button class="snd-play" data-play="1" title="게임 믹스로 재생">▶</button>
      <div class="snd-row-main"><div class="snd-row-id">${esc(e.id)}</div><div class="snd-row-meta">${vol}${variants}${jitter}${math}${missing}</div></div>
      <div class="snd-level" data-level="${esc(e.id)}" title="실효 레벨(소형 스피커 L200 + volume_db)"><i style="width:${levelPct(e.id)}%"></i></div>
    </div>`;
  }
  $('#sndList').innerHTML = html || '<div class="muted" style="padding:14px">조건에 맞는 소리가 없습니다.</div>';
}

function updateLevels() {
  S.h.$$('#sndList [data-level]').forEach((el) => {
    const lv = S.levels[el.dataset.level];
    el.firstElementChild.style.width = `${levelPct(el.dataset.level)}%`;
    if (lv) el.title = `실효 ${fmt(lv.effective)} LUFS(스피커 L200 ${fmt(lv.lufs200)} + volume_db) · A 가중 실효 ${fmt(lv.effective_a)}`;
  });
  if (S.selectedId) renderStats();
}

function entryOf(id) {
  return S.entries.find((e) => e.id === id) ?? null;
}

function select(id) {
  const entry = entryOf(id);
  if (!entry) return;
  if (S.selectedId !== id) {
    S.selectedId = id;
    S.fileIdx = 0;
    S.h.$$('#sndList .snd-row').forEach((r) => r.classList.toggle('selected', r.dataset.id === id));
    renderDetail(entry);
  }
}

function renderDetail(entry) {
  const { $ } = S.h;
  const labelOf = Object.fromEntries(S.catalog.categories.map((c) => [c.id, c.label]));
  const isTrack = entry.kind === 'track';
  const files = entry.files
    .map((f, i) => `<button class="snd-file ${i === S.fileIdx ? 'active' : ''}" data-file="${i}">
        <span class="snd-file-play" data-rawplay="${i}" title="원본(0 dB, 피치 그대로) 재생">▶</span>
        <span>${esc(String.fromCharCode(65 + i))} · ${esc(f.assetId)}</span>
        <span class="muted">${f.ms ? `${fmt(f.ms, 0)}ms` : esc(f.ext)}</span>
      </button>`)
    .join('');
  const rules = isTrack
    ? '<p class="muted">sounds.csv 에 연결되지 않은 오디오 에셋(BGM·기타)입니다. 스트리밍으로 재생합니다.</p>'
    : `<div class="snd-rules">
        <div><span>볼륨</span><b>${fmt(entry.volumeDb)} dB</b></div>
        <div><span>피치 지터</span><b>${entry.pitchJitter > 0 ? `±${fmt(entry.pitchJitter * 100, 2)}% (±${fmt(centsOf(entry.pitchJitter), 1)}c)` : '없음'}</b></div>
        <div><span>변형 풀</span><b>${entry.files.length > 1 ? `${entry.files.length}개 · 직전과 다른 것 무작위` : '단일 파일'}</b></div>
        <div><span>동시 발음</span><b>${entry.maxVoices}음</b></div>
      </div>
      <div class="snd-last muted" id="sndLast">아직 재생하지 않았습니다 — Space 또는 ▶ 를 누르세요.</div>`;
  const controls = isTrack
    ? `<audio id="sndAudio" controls preload="none" src="./api/sound-file/${encodeURIComponent(entry.files[0].assetId)}"></audio>`
    : `<button class="btn btn-accent" id="sndPlayMix">▶ 게임 믹스 재생 (Space)</button>
       <button class="btn btn-ghost" id="sndStop">⏹ 정지</button>
       <label class="check"><input type="checkbox" id="sndLoop" ${S.loop ? 'checked' : ''} /> 반복</label>`;
  $('#sndDetail').innerHTML = `<div class="snd-detail-inner">
    <div class="snd-head">
      <div><h2>${esc(entry.id)}</h2><div class="muted">${esc(labelOf[entry.category] ?? entry.category)} · ${entry.files.map((f) => esc(f.assetId)).join(' · ')}</div></div>
      <div class="snd-actions">${controls}</div>
    </div>
    <div class="panel-card"><h4>인게임 재생 규칙</h4>${rules}</div>
    ${isTrack ? '' : `<div class="panel-card"><h4>파일 <span class="muted">클릭: 선택 · ▶: 원본 재생</span></h4><div class="snd-files">${files}</div></div>
    <div class="panel-card"><h4>스펙트로그램 · 파형 <span class="muted" id="sndFileName"></span></h4>
      <div class="snd-spec"><img id="sndSpecImg" alt="spectrogram" /><div class="snd-playhead hidden" id="sndPlayhead"></div></div>
      <div class="muted snd-spec-note">세로: 40Hz~16kHz(로그) · 가로: 시간 · 청록 점선: A·B·D·E 순정 격자 · 아래: 파형</div></div>
    <div class="panel-card"><h4>측정값</h4><div id="sndStats" class="snd-stats muted">불러오는 중...</div></div>
    <div class="panel-card hidden" id="sndRecipeCard"></div>`}
    <div class="panel-card"><h4>출처</h4><div id="sndSource" class="muted"></div></div>
  </div>`;
  if (isTrack) {
    const audio = $('#sndAudio');
    S.trackAudio = audio;
    audio.volume = S.master;
    renderSource(entry);
    return;
  }
  S.trackAudio = null;
  $('#sndPlayMix').addEventListener('click', () => playSelected({ mix: true }));
  $('#sndStop').addEventListener('click', stopAll);
  $('#sndLoop').addEventListener('change', (e) => { S.loop = e.target.checked; });
  $('.snd-files').addEventListener('click', (e) => {
    const raw = e.target.closest('[data-rawplay]');
    const btn = e.target.closest('[data-file]');
    if (!btn) return;
    S.fileIdx = Number(btn.dataset.file);
    S.h.$$('.snd-file').forEach((b) => b.classList.toggle('active', b === btn));
    showFile();
    if (raw) playSelected({ mix: false, fileIdx: S.fileIdx });
  });
  showFile();
  renderSource(entry);
}

function renderSource(entry) {
  const f = entry.files[0];
  S.h.$('#sndSource').innerHTML = `${esc(f?.source ?? '')}<br /><b>라이선스</b> ${esc(f?.license ?? '')}`;
}

function showFile() {
  const entry = entryOf(S.selectedId);
  if (!entry || entry.kind === 'track') return;
  const f = entry.files[S.fileIdx];
  const { $ } = S.h;
  $('#sndFileName').textContent = f ? `· ${f.assetId}` : '';
  const img = $('#sndSpecImg');
  img.src = f?.exists && f.ext === 'wav' ? `./api/sound/${encodeURIComponent(f.assetId)}/spectrogram.png` : '';
  $('#sndPlayhead').classList.add('hidden');
  renderStats();
}

async function fileInfo(assetId) {
  if (S.infoCache.has(assetId)) return S.infoCache.get(assetId);
  const p = S.h.api(`./api/sound/${encodeURIComponent(assetId)}/info`).catch((e) => ({ error: e.message }));
  S.infoCache.set(assetId, p);
  return p;
}

async function renderStats() {
  const entry = entryOf(S.selectedId);
  if (!entry || entry.kind === 'track') return;
  const f = entry.files[S.fileIdx];
  const { $ } = S.h;
  const statsEl = $('#sndStats');
  if (!statsEl || !f) return;
  const want = f.assetId;
  const info = await fileInfo(want);
  if (S.selectedId !== entry.id || entry.files[S.fileIdx]?.assetId !== want) return;
  if (!info || info.error) {
    statsEl.innerHTML = `분석할 수 없음: ${esc(info?.error ?? '알 수 없는 오류')}`;
    $('#sndRecipeCard')?.classList.add('hidden');
    return;
  }
  const lv = S.levels[entry.id];
  const eff = info.lufs200 + entry.volumeDb;
  const effA = info.lufs200_a + entry.volumeDb;
  const cell = (k, v, tip = '') => `<div title="${esc(tip)}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  statsEl.classList.remove('muted');
  statsEl.innerHTML = [
    cell('길이', `${fmt(info.length_ms, 1)} ms`),
    cell('형식', `${fmt(info.rate / 1000, 1)}kHz · ${info.channels === 2 ? '스테레오' : '모노'}`),
    cell('스피커 L200', `${fmt(info.lufs200, 2)} LUFS`, '소형 스피커(120Hz 고역통과) + K 가중, 가장 센 200ms'),
    cell('A 가중 L200', `${fmt(info.lufs200_a, 2)} LUFS`),
    cell('K 가중 L200', `${fmt(info.lufs200_k, 2)} LUFS`),
    cell('실효 레벨', `${fmt(eff, 1)} (A ${fmt(effA, 1)})`, `파일 L200 + volume_db ${fmt(entry.volumeDb)}${lv ? ` · 변형 평균 ${fmt(lv.effective, 1)}` : ''}`),
    cell('참 피크', `${fmt(info.true_peak_db, 2)} dBTP`),
    cell('표본 피크 / RMS', `${fmt(info.peak_db, 1)} / ${fmt(info.rms_db, 1)} dB`),
    cell('크레스트', `${fmt(info.crest_db, 1)} dB`),
    cell('150Hz 이상 에너지', `${fmt(info.above150_ratio * 100, 0)}%`, '노트북 스피커에서 들리는 몫'),
    cell('스펙트럼 중심', `${fmt(info.centroid_hz, 0)} Hz`),
    cell('어택', info.attack_ms === null ? '-' : `${fmt(info.attack_ms, 2)} ms`),
    cell('좌우 상관', fmt(info.stereo_corr, 3)),
    cell('클리핑', `${info.clipped_samples}개`),
  ].join('');
  renderRecipe(f, info);
}

function renderRecipe(f, info) {
  const card = S.h.$('#sndRecipeCard');
  if (!card) return;
  if (!f.recipe) { card.classList.add('hidden'); return; }
  const checks = info.checks ?? [];
  const passed = checks.filter((c) => c.ok).length;
  card.classList.remove('hidden');
  card.innerHTML = `<h4>∑ 수학 합성 레시피 <span class="${passed === checks.length ? 'snd-ok' : 'snd-bad'}">${checks.length ? `${passed}/${checks.length} 통과` : '검사 없음'}</span></h4>
    <div class="snd-math"><b>역할</b> ${esc(f.role)}</div>
    <div class="snd-math"><b>수식</b> ${esc(f.math)}</div>
    <div class="muted snd-recipe-file">${esc(f.recipe)} · 값만 고쳐 node tools/dev/sfx-math.mjs make … --register 로 다시 합성합니다</div>
    <details ${passed === checks.length ? '' : 'open'}><summary>설계 검사 ${checks.length}개</summary>
      <div class="diag-list">${checks.map((c) => `<div class="diag-item ${c.ok ? 'ok' : 'reject'}">${c.ok ? '✔' : '✖'} ${esc(c.name)} <span class="muted">${esc(c.detail)}</span></div>`).join('')}</div></details>`;
}

// ---------- 재생 ----------
function audioCtx() {
  if (!S.audioCtx) S.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (S.audioCtx.state === 'suspended') S.audioCtx.resume();
  return S.audioCtx;
}

async function bufferOf(assetId) {
  if (!S.buffers.has(assetId)) {
    const p = (async () => {
      const res = await fetch(`./api/sound-file/${encodeURIComponent(assetId)}`);
      if (!res.ok) throw new Error(`${assetId}: HTTP ${res.status}`);
      return audioCtx().decodeAudioData(await res.arrayBuffer());
    })();
    S.buffers.set(assetId, p);
    p.catch(() => S.buffers.delete(assetId));
  }
  return S.buffers.get(assetId);
}

function pickVariant(entry) {
  const n = entry.files.length;
  if (n <= 1) return 0;
  const last = S.lastVariant.get(entry.id);
  let idx = Math.floor(Math.random() * n);
  if (idx === last) idx = (idx + 1 + Math.floor(Math.random() * (n - 1))) % n; // 직전과 다른 것(NO_REPEATS)
  S.lastVariant.set(entry.id, idx);
  return idx;
}

// Godot AudioStreamRandomizer.random_pitch: 1/(1+j) ~ (1+j) 사이 무작위 배율
function randomRate(jitter) {
  if (!(jitter > 0)) return 1;
  const hi = 1 + jitter;
  return (1 / hi) + Math.random() * (hi - 1 / hi);
}

async function playSelected({ mix = true, fileIdx = null } = {}) {
  const entry = entryOf(S.selectedId);
  if (!entry) return;
  if (entry.kind === 'track') {
    const a = S.h.$('#sndAudio');
    if (a) { a.volume = S.master; a.paused ? a.play().catch(() => {}) : a.pause(); }
    return;
  }
  const idx = fileIdx ?? pickVariant(entry);
  const f = entry.files[idx];
  if (!f?.exists) return S.h.toast(`${f?.assetId ?? entry.id}: 오디오 파일이 없습니다`, 'error');
  let buf;
  try {
    buf = await bufferOf(f.assetId);
  } catch (e) {
    const offline = e instanceof TypeError; // fetch 자체가 실패 = 서버가 꺼졌거나 주소가 바뀜
    return S.h.toast(offline ? 'Art Studio 서버에 연결할 수 없습니다. 터미널의 npm run art-studio -- serve 가 켜져 있는지 확인하고 새로고침하세요' : `재생 실패: ${e.message}`, 'error');
  }
  const ac = audioCtx();
  const voices = S.voices.get(entry.id) ?? [];
  const most = mix ? entry.maxVoices : 1;
  while (voices.length >= most) {
    try { voices.shift().src.stop(); } catch { /* 이미 끝난 음 */ }
  }
  const rate = mix ? randomRate(entry.pitchJitter) : 1;
  const gainDb = mix ? entry.volumeDb : 0;
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  src.loop = S.loop;
  const gain = ac.createGain();
  gain.gain.value = 10 ** (gainDb / 20) * S.master;
  src.connect(gain).connect(ac.destination);
  const voice = { src, assetId: f.assetId, startAt: ac.currentTime, rate, dur: buf.duration };
  src.onended = () => {
    const list = S.voices.get(entry.id) ?? [];
    const i = list.indexOf(voice);
    if (i >= 0) list.splice(i, 1);
  };
  voices.push(voice);
  S.voices.set(entry.id, voices);
  src.start();
  S.lastPlayed = { id: entry.id, idx, assetId: f.assetId, rate, gainDb, mix };
  S.playhead = voice;
  if (S.selectedId === entry.id && S.fileIdx !== idx) {
    S.fileIdx = idx;
    S.h.$$('.snd-file').forEach((b, i) => b.classList.toggle('active', i === idx));
    showFile();
  }
  updateLast();
  startPlayhead();
}

function updateLast() {
  const el = S.h.$('#sndLast');
  const lp = S.lastPlayed;
  if (!el || !lp || lp.id !== S.selectedId) return;
  const cents = 1200 * Math.log2(lp.rate);
  el.textContent = `방금: ${String.fromCharCode(65 + lp.idx)} · ${lp.assetId} · ${lp.mix ? `게임 믹스 ${fmt(lp.gainDb)}dB · 피치 ${cents >= 0 ? '+' : ''}${fmt(cents, 1)}c` : '원본 0dB · 피치 그대로'}`;
}

function startPlayhead() {
  cancelAnimationFrame(S.raf);
  const tick = () => {
    const ph = S.playhead;
    const el = S.h.$('#sndPlayhead');
    if (!ph || !el) return;
    const entry = entryOf(S.selectedId);
    const shown = entry?.files[S.fileIdx]?.assetId === ph.assetId;
    const elapsed = (S.audioCtx.currentTime - ph.startAt) * ph.rate;
    let x = elapsed / ph.dur;
    const live = S.loop || x < 1;
    if (S.loop) x %= 1;
    el.classList.toggle('hidden', !(shown && live));
    if (shown && live) el.style.left = `${Math.min(100, x * 100)}%`;
    if (live) S.raf = requestAnimationFrame(tick);
    else el.classList.add('hidden');
  };
  S.raf = requestAnimationFrame(tick);
}

function stopAll() {
  for (const list of S.voices.values()) {
    for (const v of list) { try { v.src.stop(); } catch { /* 이미 끝난 음 */ } }
    list.length = 0;
  }
  S.playhead = null;
  cancelAnimationFrame(S.raf);
  S.h.$('#sndPlayhead')?.classList.add('hidden');
  if (S.trackAudio) S.trackAudio.pause();
}

function onKey(e) {
  if (!S.active) return;
  const tag = (e.target?.tagName ?? '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ') {
    e.preventDefault();
    document.activeElement?.blur?.(); // 포커스가 버튼에 남아 있으면 Space 가 그 버튼도 눌러 두 번 재생된다
    if (!S.selectedId) select(visibleEntries()[0]?.id);
    playSelected({ mix: true });
  } else if (e.key === 'Escape') {
    stopAll();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const list = visibleEntries();
    if (!list.length) return;
    const i = list.findIndex((x) => x.id === S.selectedId);
    const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    select(next.id);
    S.h.$(`#sndList [data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }
}
