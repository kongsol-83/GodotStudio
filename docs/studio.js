import {
  autoFixRgbaBrowser,
  decodeAsepriteBrowser,
  decryptBufferBrowser,
  deriveAesKeyBrowser,
  encodeZipBrowser,
  inspectRgbaBrowser,
  pngBlobToRgba,
  rgbaToDataUrl,
  validateAndExtractAseBrowser,
} from './browser-codec.js';
import {
  StageCompositor,
  lunarCycleAt,
  lunarIllumination,
} from './stage-renderer.js';

const STATUS_META = {
  draft: { label: '임시/AI', cls: 'badge-draft' },
  todo: { label: '교체필요', cls: 'badge-todo' },
  wip: { label: '작업중', cls: 'badge-wip' },
  review: { label: '검수대기', cls: 'badge-review' },
  approved: { label: '승인완료', cls: 'badge-approved' },
  keep: { label: '유지', cls: 'badge-keep' },
};

const FORMAT_LABELS = {
  single: '단일 PNG',
  multiframe_anchors: '멀티프레임 + 앵커 CSV',
  evolution_set: '진화 3프레임 (기본/깜빡/기쁨)',
  layered_pack_layers: '멀티 레이어 포트레이트',
  layered_pack_frames: '멀티 프레임 표정/포즈',
  sheet_2row: '6프레임×2레이어 합본 시트',
};

const app = {
  staticMode: false,
  staticEncrypted: false,
  authRequired: false,
  authMeta: null,
  cryptoKey: null,
  decryptedBlobUrls: new Map(),
  decryptInFlight: new Map(),
  thumbObserver: null,
  sse: null,
  baseState: null,
  state: null,
  mode: 'director',
  view: 'catalog',
  category: 'all',
  statusFilter: 'all',
  search: '',
  selectedSlotId: null,
  checkedIds: new Set(),
  cacheBust: Date.now(),

  // Static-mode browser-local state (persisted metadata + live dropped replacements)
  staticSlotOverrides: {},
  liveAssetUrls: {},     // assetId -> dataURL
  liveAssetRgba: {},     // assetId -> { width, height, data }
  liveAnchorOverrides: {}, // assetId -> { head?, neck?, feet?, hold? }
  liveUploadedFiles: {}, // slotId -> { name, bytes: Uint8Array }

  // Inspector render state
  zoom: 4,
  compareMode: 'single',
  sliderVal: 50,
  blinkToggle: false,
  showGrid: false,
  showGuides: true,
  showAnchors: true,
  playing: true,
  frameIdx: 0,
  sheetLayerMode: 'both',
  layerTailState: 'rest',
  layerLedgerState: 'open',
  layerShowBody: true,
  activeAssetIdx: 0,
  imgCache: new Map(),
  wearRunsCache: new Map(),
  opaqueMaxYCache: new Map(),

  simFrame: 0,
  stageCompositor: new StageCompositor(),
  stage: {
    initialized: false,
    hour: 22.5,
    playingTime: false,
    timeSpeed: 1.6,
    zoneId: 'alley',
    weather: 'clear',
    skyEvent: 'none',
    cityId: 'seoul',
    year: new Date().getFullYear(),
    month: 4,
    day: 15,
    facingDeg: 180,
    lunarCycle: 0.22,
    showConstellationGuide: false,
    showAllLabels: false,
    decorTier: 'full',
    catPose: 'front',
    crowAssetId: '',
    viewW: 180,
    viewH: 520,
    scale: 2,
    zoomMode: 'fit',
    unlockedZones: 8,
    scrollX: 0,
    maxScroll: 0,
    mouseParallax: true,
    parallax: { x: 0, y: 0 },
    targetParallax: { x: 0, y: 0 },
    hoverPt: null,
    hoveredChipId: '',
    pinnedConstellationId: '',
    showLayoutGuides: false,
    animTime: 0,
    rafId: 0,
    lastRafMs: 0,
    lastDrawMs: 0,
    assetsKey: '',
    imgs: {},
    lastConstKey: '',
    lastZoneAssetsKey: '',
    layers: {
      skyShader: true,
      constellations: true,
      skylines: true,
      roofBack: true,
      roofFront: true,
      worldInfra: true,
      foreground: true,
      stageLight: true,
    },
  },
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function toast(msg, kind = 'info') {
  const stack = $('#toastStack');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

async function api(url, opts = {}) {
  const cleanUrl = url.startsWith('/') ? `.${url}` : url;
  const res = await fetch(cleanUrl, opts);
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

function storageKey(slug) {
  return `godotstudio.artstudio.v1.${slug}`;
}

function loadStaticLocalOverrides(slug) {
  try {
    const raw = localStorage.getItem(storageKey(slug));
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveStaticLocalOverrides(slug, data) {
  try {
    localStorage.setItem(storageKey(slug), JSON.stringify(data));
  } catch {}
}

function recomputeStaticState() {
  const base = app.baseState;
  const slots = base.slots.map((slot) => {
    const ov = app.staticSlotOverrides[slot.id] ?? {};
    const mergedState = { ...slot.state, ...ov };
    const hasOverrideImg = slot.assetIds.some((id) => Boolean(app.liveAssetUrls[id]));
    return {
      ...slot,
      state: mergedState,
      hasOriginal: slot.hasOriginal || hasOverrideImg,
      hasStaged: hasOverrideImg,
    };
  });
  const counts = { total: slots.length, draft: 0, todo: 0, wip: 0, review: 0, approved: 0, keep: 0, warned: 0, rejected: 0 };
  for (const s of slots) {
    counts[s.state.status] = (counts[s.state.status] ?? 0) + 1;
    if (s.state.lastReport && !s.state.lastReport.ok) counts.rejected++;
    else if (s.state.lastReport?.warnings?.length) counts.warned++;
  }
  app.state = { ...base, slots, counts };
}

function authSessionKey() {
  return `godotstudio.artstudio.pw.${location.pathname}`;
}

async function fetchDecryptedBytes(relPath) {
  const res = await fetch(relPath, { cache: 'no-store' });
  if (!res.ok) throw new Error(`리소스를 불러오지 못했습니다(${res.status}): ${relPath}`);
  const ab = await res.arrayBuffer();
  return decryptBufferBrowser(ab, app.cryptoKey);
}

async function resolveAssetSrc(assetId, variant = 'live', slotId = '') {
  if (app.staticMode) {
    if (variant !== 'original' && app.liveAssetUrls[assetId]) {
      return app.liveAssetUrls[assetId];
    }
    if (app.staticEncrypted) {
      const key = `asset:${assetId}`;
      if (app.decryptedBlobUrls.has(key)) return app.decryptedBlobUrls.get(key);
      if (app.decryptInFlight.has(key)) return app.decryptInFlight.get(key);
      const p = (async () => {
        try {
          const plain = await fetchDecryptedBytes(`./assets/${encodeURIComponent(assetId)}.enc`);
          const url = URL.createObjectURL(new Blob([plain], { type: 'image/png' }));
          app.decryptedBlobUrls.set(key, url);
          return url;
        } catch {
          return '';
        } finally {
          app.decryptInFlight.delete(key);
        }
      })();
      app.decryptInFlight.set(key, p);
      return p;
    }
    return `./assets/${encodeURIComponent(assetId)}.png`;
  }
  const q = new URLSearchParams({ variant, v: String(app.cacheBust) });
  if (slotId) q.set('slotId', slotId);
  return `./api/asset/${encodeURIComponent(assetId)}?${q.toString()}`;
}

function assetUrl(assetId, variant = 'live', slotId = '') {
  if (app.staticMode && app.staticEncrypted) {
    if (variant !== 'original' && app.liveAssetUrls[assetId]) return app.liveAssetUrls[assetId];
    return app.decryptedBlobUrls.get(`asset:${assetId}`) ?? '';
  }
  if (app.staticMode) {
    if (variant !== 'original' && app.liveAssetUrls[assetId]) return app.liveAssetUrls[assetId];
    return `./assets/${encodeURIComponent(assetId)}.png`;
  }
  const q = new URLSearchParams({ variant, v: String(app.cacheBust) });
  if (slotId) q.set('slotId', slotId);
  return `./api/asset/${encodeURIComponent(assetId)}?${q.toString()}`;
}

async function loadAssetImage(assetId, variant = 'live', slotId = '') {
  const src = await resolveAssetSrc(assetId, variant, slotId);
  if (!src) return null;
  return loadImg(src);
}

function asepriteDownloadUrl(slotId) {
  if (app.staticMode) return `./templates/${encodeURIComponent(slotId)}.aseprite`;
  return `./api/slot/${encodeURIComponent(slotId)}/aseprite`;
}

async function downloadSlotTemplate(slot) {
  if (app.staticMode && app.staticEncrypted) {
    try {
      const plain = await fetchDecryptedBytes(`./templates/${encodeURIComponent(slot.id)}.enc`);
      const blob = new Blob([plain], { type: 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${slot.id}.aseprite`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast(`${slot.id}.aseprite 템플릿 복호화 다운로드 완료!`, 'success');
    } catch (e) {
      toast(`템플릿 다운로드 실패: ${e.message}`, 'error');
    }
    return;
  }
  const a = document.createElement('a');
  a.href = asepriteDownloadUrl(slot.id);
  a.download = `${slot.id}.aseprite`;
  a.click();
}

function showAuthGate({ title, subtitle, foot }) {
  $('#authTitle').textContent = title || 'GodotStudio Art Studio';
  $('#authSub').textContent = subtitle || '접속 비밀번호를 입력해 잠금을 해제하세요';
  $('#authFoot').textContent = foot || '환경변수(ART_STUDIO_PASSWORD)로 보호 중입니다';
  $('#authError').classList.add('hidden');
  $('#authPasswordInput').value = '';
  $('#authGate').classList.remove('hidden');
  setTimeout(() => $('#authPasswordInput').focus(), 40);
}

function hideAuthGate() {
  $('#authGate').classList.add('hidden');
  $('#btnLogout').classList.toggle('hidden', !app.authRequired);
}

function loadSavedAuthPassword() {
  try {
    return sessionStorage.getItem(authSessionKey()) || localStorage.getItem(authSessionKey());
  } catch {
    return null;
  }
}

function saveAuthPassword(password, remember) {
  try {
    sessionStorage.setItem(authSessionKey(), password);
    if (remember) localStorage.setItem(authSessionKey(), password);
    else localStorage.removeItem(authSessionKey());
  } catch {}
}

function clearSavedAuthPassword() {
  try {
    sessionStorage.removeItem(authSessionKey());
    localStorage.removeItem(authSessionKey());
  } catch {}
}

async function unlockStaticEncrypted(password, remember = true) {
  const auth = app.authMeta;
  const key = await deriveAesKeyBrowser(password, auth.salt, auth.iterations);
  const res = await fetch('./data/state.enc', { cache: 'no-store' });
  if (!res.ok) throw new Error(`암호화된 상태 파일을 찾을 수 없습니다(${res.status})`);
  const plainBytes = await decryptBufferBrowser(await res.arrayBuffer(), key);
  const stateJson = JSON.parse(new TextDecoder('utf-8').decode(plainBytes));
  app.cryptoKey = key;
  app.baseState = stateJson;
  app.staticSlotOverrides = loadStaticLocalOverrides(app.baseState.slug);
  recomputeStaticState();
  saveAuthPassword(password, remember);
}

async function doLogout() {
  if (app.staticMode) {
    clearSavedAuthPassword();
    for (const url of app.decryptedBlobUrls.values()) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    app.decryptedBlobUrls.clear();
    app.decryptInFlight.clear();
    app.imgCache.clear();
    app.cryptoKey = null;
    app.baseState = null;
    app.state = null;
    app.selectedSlotId = null;
    $('#slotGrid').innerHTML = '';
    $('#inspectorContent').classList.add('hidden');
    $('#emptyInspector').classList.remove('hidden');
    showAuthGate({
      title: app.authMeta?.title ? `${app.authMeta.title} · Art Studio` : 'Art Studio',
      subtitle: '잠금이 설정되었습니다. 다시 접속하려면 비밀번호를 입력하세요.',
      foot: 'AES-256-GCM 암호화 보호 중 · 올바른 비밀번호 없이는 리소스를 복호화할 수 없습니다',
    });
    return;
  }
  try { await fetch('./api/auth/logout', { method: 'POST' }); } catch {}
  if (app.sse) { app.sse.close(); app.sse = null; }
  app.state = null;
  $('#slotGrid').innerHTML = '';
  showAuthGate({
    title: 'GodotStudio Art Studio',
    subtitle: '로그아웃되었습니다. 접속 비밀번호를 입력하세요.',
    foot: '로컬 서버 세션 인증 보호 중 (ART_STUDIO_PASSWORD)',
  });
}

function loadImg(url) {
  if (app.imgCache.has(url)) return app.imgCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      app.imgCache.delete(url);
      resolve(null);
    };
    img.src = url;
  });
  app.imgCache.set(url, p);
  return p;
}

function bustCache() {
  app.cacheBust = Date.now();
  app.imgCache.clear();
  app.wearRunsCache.clear();
  app.opaqueMaxYCache.clear();
  app.stage.assetsKey = '';
  app.stage.imgs = {};
}

async function detectAndBoot() {
  // 1. Check local server auth endpoint first
  let isLocal = false;
  let localAuth = null;
  try {
    const r = await fetch('./api/auth/status', { cache: 'no-store' });
    if (r.ok && (r.headers.get('content-type') || '').includes('application/json')) {
      localAuth = await r.json();
      isLocal = true;
    }
  } catch {}

  if (isLocal) {
    app.staticMode = false;
    app.authRequired = Boolean(localAuth.required);
    if (localAuth.required && !localAuth.authenticated) {
      showAuthGate({
        title: `${localAuth.title || localAuth.slug} · Art Studio`,
        subtitle: '로컬 Art Studio 접속 비밀번호를 입력하세요',
        foot: '.env 의 ART_STUDIO_PASSWORD 환경변수로 보호 중입니다',
      });
      return;
    }
    hideAuthGate();
    app.state = await api('./api/state');
    renderAll();
    startSse();
    return;
  }

  // 2. Static live mode (GitHub Pages)
  app.staticMode = true;
  let authMeta = null;
  try {
    const ar = await fetch('./data/auth.json', { cache: 'no-store' });
    if (ar.ok) authMeta = await ar.json();
  } catch {}

  if (authMeta?.encrypted) {
    app.staticEncrypted = true;
    app.authRequired = true;
    app.authMeta = authMeta;
    const saved = loadSavedAuthPassword();
    if (saved) {
      try {
        await unlockStaticEncrypted(saved, Boolean(localStorage.getItem(authSessionKey())));
        hideAuthGate();
        renderAll();
        return;
      } catch {
        clearSavedAuthPassword();
      }
    }
    showAuthGate({
      title: `${authMeta.title || authMeta.slug} · Art Studio`,
      subtitle: '접속 비밀번호를 입력해 암호화된 리소스를 복호화하세요',
      foot: 'AES-256-GCM (PBKDF2-SHA256) 암호화 보호 중 · 올바른 비밀번호 없이는 이미지와 템플릿이 열리지 않습니다',
    });
    return;
  }

  const sr = await fetch('./data/state.json', { cache: 'no-store' });
  if (!sr.ok) {
    toast('상태 데이터를 불러오지 못했습니다(./data/state.json 없음)', 'error');
    return;
  }
  app.baseState = await sr.json();
  app.staticSlotOverrides = loadStaticLocalOverrides(app.baseState.slug);
  recomputeStaticState();
  hideAuthGate();
  renderAll();
}

function renderAll() {
  $('#navSound')?.classList.toggle('hidden', app.staticMode);
  renderTopbar();
  renderSidebar();
  renderCatalog();
  if (app.selectedSlotId) renderInspector();
  populateSimulators();
  populateStageSim();
  populateRemote();
  if (app.view === 'buyer-sim') drawBuyerSim();
  if (app.view === 'stage-sim') renderStageSimFrame(true);
}

async function refreshState(forceContract = false) {
  if (app.staticMode) {
    recomputeStaticState();
    renderAll();
    return;
  }
  app.state = await api(`./api/state${forceContract ? '?refresh=1' : ''}`);
  renderAll();
}

function renderTopbar() {
  const s = app.state;
  if (!s) return;
  const modeSuffix = app.staticMode ? ' · LIVE' : '';
  $('#projectTitle').textContent = `${s.title} · Art Studio${modeSuffix}`;
  $('#projectMeta').textContent = `${s.slots.length} 슬롯 · ${s.totalAssets} 에셋 · ${s.palette.length}색 팔레트`;
  $('#reviewCountPill').textContent = String(s.counts.review ?? 0);
  const done = (s.counts.approved ?? 0) + (s.counts.keep ?? 0);
  const pct = s.counts.total ? Math.round((done / s.counts.total) * 100) : 0;
  $('#progressText').textContent = `${s.counts.approved ?? 0} / ${s.counts.total}`;
  $('#progressFill').style.width = `${pct}%`;

  const aseDot = $('#aseDot');
  const gameDot = $('#gameDot');
  if (app.staticMode) {
    aseDot.className = 'dot ok';
    $('#aseStatusText').textContent = app.staticEncrypted
      ? 'GitHub Pages 암호화 라이브 (AES-256-GCM)'
      : 'GitHub Pages 라이브 (브라우저 코덱 활성)';
    gameDot.className = 'dot warn';
    $('#gameStatusText').textContent = '정적 웹 모드 (템플릿 받기·드롭 검수)';
    $('#btnPingGame').classList.add('hidden');
    $('#btnLaunchGame').textContent = app.staticEncrypted ? '🔐 암호화 라이브' : '🌐 라이브 웹 모드';
  } else {
    aseDot.className = `dot ${s.aseprite.installed ? 'ok' : 'warn'}`;
    $('#aseStatusText').textContent = s.aseprite.installed
      ? `Aseprite 연결됨 (${s.aseprite.source})`
      : 'Aseprite 미감지 (JS 파서·PNG 드롭 가동)';
    gameDot.className = `dot ${s.game.connected ? 'ok' : ''}`;
    $('#gameStatusText').textContent = s.game.connected ? '실행 중인 게임 연결됨' : '게임 대기 중';
    $('#btnPingGame').classList.remove('hidden');
  }
}

function renderSidebar() {
  const s = app.state;
  const chips = [
    ['all', `전체 (${s.counts.total})`],
    ['todo', `교체필요 (${s.counts.todo})`],
    ['wip', `작업중 (${s.counts.wip})`],
    ['review', `검수대기 (${s.counts.review})`],
    ['approved', `승인완료 (${s.counts.approved})`],
    ['draft', `임시 (${s.counts.draft})`],
    ['keep', `유지 (${s.counts.keep})`],
    ['issues', `경고/반려 (${s.counts.warned + s.counts.rejected})`],
  ];
  $('#statusChips').innerHTML = chips
    .map(([k, label]) => `<button class="chip ${app.statusFilter === k ? 'active' : ''}" data-status="${k}">${label}</button>`)
    .join('');

  const byCat = new Map();
  for (const slot of s.slots) {
    const c = byCat.get(slot.category) ?? { total: 0, approved: 0 };
    c.total++;
    if (slot.state.status === 'approved') c.approved++;
    byCat.set(slot.category, c);
  }

  const items = [
    `<button class="cat-item ${app.category === 'all' ? 'active' : ''}" data-cat="all"><span>전체 카테고리</span><span class="cat-count">${s.slots.length}</span></button>`,
    ...s.categories.map((cat) => {
      const stat = byCat.get(cat.id) ?? { total: 0, approved: 0 };
      return `<button class="cat-item ${app.category === cat.id ? 'active' : ''}" data-cat="${cat.id}">
        <span>${cat.label}</span>
        <span class="cat-count">${stat.approved}/${stat.total}</span>
      </button>`;
    }),
  ];
  $('#categoryList').innerHTML = items.join('');
}

function getFilteredSlots() {
  if (!app.state) return [];
  const q = app.search.trim().toLowerCase();
  return app.state.slots.filter((slot) => {
    if (app.category !== 'all' && slot.category !== app.category) return false;
    if (app.statusFilter === 'issues') {
      const r = slot.state.lastReport;
      if (!r || (r.ok && !(r.warnings?.length))) return false;
    } else if (app.statusFilter !== 'all' && slot.state.status !== app.statusFilter) {
      return false;
    }
    if (q) {
      const hay = `${slot.id} ${slot.label} ${slot.brief} ${slot.state.note} ${slot.assetIds.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderCatalog() {
  const slots = getFilteredSlots();
  $('#listSummary').textContent = `${slots.length}개 슬롯`;
  const hints = {
    director: '체크박스로 교체 대상을 지정하고 의도 메모를 남겨 Art Kit으로 아트팀에 넘기세요.',
    artist: app.staticMode
      ? '.aseprite 템플릿을 내려받아 수정한 뒤, 드래그&드롭하면 브라우저에서 즉시 규격 검수 & 비교됩니다!'
      : '슬롯 클릭 → Aseprite 열기 → 밑그림 위에서 Ctrl+S 저장 시 즉시 규격 검사 & 게임 반영!',
    review: '검수대기 슬롯의 Before/After 어니언스킨을 확인하고 승인 & 잠금을 클릭하세요.',
  };
  $('#modeHint').textContent = hints[app.mode] ?? '';
  $('#directorBatchBar').classList.toggle('hidden', app.mode !== 'director');
  if (app.staticMode) $('#btnInitTemplates')?.classList.add('hidden');

  const grid = $('#slotGrid');
  grid.innerHTML = slots
    .map((slot) => {
      const st = slot.state;
      const meta = STATUS_META[st.status] ?? STATUS_META.draft;
      const rep = st.lastReport;
      const thumbId = slot.assetIds[0];
      const thumbVariant = st.status === 'review' && slot.hasStaged ? 'staged' : 'live';
      const url = assetUrl(thumbId, thumbVariant, slot.id);
      const imgAttrs = app.staticEncrypted && !url
        ? `data-enc-asset="${thumbId}" data-enc-variant="${thumbVariant}"`
        : `src="${url}" loading="lazy"`;
      const checked = app.checkedIds.has(slot.id) ? 'checked' : '';
      const selected = app.selectedSlotId === slot.id ? 'selected' : '';
      return `
        <div class="slot-card ${selected}" data-slot="${slot.id}">
          ${app.mode === 'director' ? `<input type="checkbox" class="card-check" data-check="${slot.id}" ${checked} />` : ''}
          <div class="card-thumb-split">
            <div class="thumb-half dark"><img ${imgAttrs} /></div>
            <div class="thumb-half light"><img ${imgAttrs} /></div>
          </div>
          <div class="card-title" title="${slot.label}">${slot.label}</div>
          <div class="card-spec">
            <span>${slot.canvas.width}×${slot.canvas.height} · ${slot.expectedFrames}F</span>
            <span>${slot.assetIds.length}장</span>
          </div>
          <div class="card-badges">
            <span class="badge ${meta.cls}">${meta.label}</span>
            ${st.artistLocked ? '<span class="badge badge-lock">🔒 잠금</span>' : ''}
            ${rep && !rep.ok ? `<span class="badge badge-reject">반려 ${rep.rejects.length}</span>` : ''}
            ${rep && rep.ok && rep.warnings?.length ? `<span class="badge badge-warn">경고 ${rep.warnings.length}</span>` : ''}
            ${st.note ? '<span class="badge badge-wip">메모</span>' : ''}
          </div>
        </div>`;
    })
    .join('');

  if (app.staticEncrypted) {
    hydrateEncryptedThumbnails(grid);
  }
}

function hydrateEncryptedThumbnails(container) {
  if (app.thumbObserver) app.thumbObserver.disconnect();
  const imgs = [...container.querySelectorAll('img[data-enc-asset]')];
  if (!imgs.length) return;
  const loadEl = async (el) => {
    const aid = el.dataset.encAsset;
    const variant = el.dataset.encVariant || 'live';
    if (!aid) return;
    delete el.dataset.encAsset;
    const url = await resolveAssetSrc(aid, variant);
    if (url) el.src = url;
  };
  app.thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        app.thumbObserver.unobserve(entry.target);
        loadEl(entry.target);
      }
    },
    { root: container, rootMargin: '260px' },
  );
  for (const img of imgs) app.thumbObserver.observe(img);
}

function currentSlot() {
  return app.state?.slots.find((s) => s.id === app.selectedSlotId) ?? null;
}

function renderInspector() {
  const slot = currentSlot();
  if (!slot) {
    $('#emptyInspector').classList.remove('hidden');
    $('#inspectorContent').classList.add('hidden');
    return;
  }
  $('#emptyInspector').classList.add('hidden');
  const box = $('#inspectorContent');
  box.classList.remove('hidden');

  const st = slot.state;
  const meta = STATUS_META[st.status] ?? STATUS_META.draft;
  const rep = st.lastReport;
  const hasMultiFrame = slot.expectedFrames > 1;
  const isSheet = slot.format === 'sheet_2row';
  const isLayers = slot.format === 'layered_pack_layers';

  if (!app._zoomTouched) {
    app.zoom = slot.canvas.width <= 24 ? 6 : slot.canvas.width <= 48 ? 4 : slot.canvas.width <= 120 ? 2 : 1;
  }

  let diagHtml = '';
  if (!rep) {
    diagHtml = `<div class="diag-item ok">아직 수정 전 원본 상태입니다. ${app.staticMode ? '.aseprite 템플릿을 내려받아 작업 후 여기에 드롭하면 브라우저에서 즉시 규격 검사가 실행됩니다.' : 'Aseprite로 열거나 PNG를 드롭하면 자동 규격 검사가 실행됩니다.'}</div>`;
  } else {
    const items = [];
    for (const r of rep.rejects ?? []) {
      items.push(`<div class="diag-item reject"><strong>[차단 · ${r.code}]</strong> ${r.message}</div>`);
    }
    for (const w of rep.warnings ?? []) {
      items.push(`<div class="diag-item warn"><strong>[경고 · ${w.code}]</strong> ${w.message}</div>`);
    }
    if (rep.ok && !(rep.warnings?.length)) {
      const diffPct = rep.metrics?.diffs?.[0] ? Math.round(rep.metrics.diffs[0].diffRatio * 1000) / 10 : null;
      items.push(`<div class="diag-item ok"><strong>[PASS]</strong> 모든 가드레일(크기·프레임·레이어·알파·${app.state.palette.length}색 팔레트)을 완벽히 통과했습니다!${diffPct !== null ? ` (원본 대비 변경 ${diffPct}%)` : ''}</div>`);
    }
    diagHtml = items.join('');
  }

  const hasFixableWarn = Boolean(rep?.warnings?.some((w) => w.fixable));

  const assetSelectorHtml = slot.assetIds.length > 1
    ? `<label class="field" style="margin:6px 0 0"><span>개별 PNG 교체 대상 에셋</span>
        <select id="pngTargetAsset">${slot.assetIds.map((id, i) => `<option value="${id}" ${i === app.activeAssetIdx ? 'selected' : ''}>${id}.png</option>`).join('')}</select>
       </label>`
    : '';

  box.innerHTML = `
    <div class="insp-head">
      <div>
        <h3 class="insp-title">${slot.label}</h3>
        <div class="insp-sub">
          <code>${slot.id}</code> · ${FORMAT_LABELS[slot.format] ?? slot.format} ·
          캔버스 <strong>${slot.canvas.width}×${slot.canvas.height}</strong> · ${slot.expectedFrames}프레임 ·
          필수 레이어: <code>${(slot.requiredLayers ?? []).join(', ')}</code>
        </div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <span class="badge ${meta.cls}">${meta.label}</span>
        ${st.artistLocked ? '<span class="badge badge-lock">🔒 아티스트 잠금</span>' : ''}
      </div>
    </div>

    <div class="stage-card">
      <div class="stage-controls">
        <div class="seg-group">
          ${[1, 2, 4, 6, 8].map((z) => `<button class="seg-btn ${app.zoom === z ? 'active' : ''}" data-zoom="${z}">${z}x</button>`).join('')}
        </div>
        <div class="seg-group">
          ${[
            ['single', '단독'],
            ['side', '원본↔현재'],
            ['slider', '슬라이더'],
            ['onion', '어니언 50%'],
            ['blink', '점멸'],
          ].map(([m, l]) => `<button class="seg-btn ${app.compareMode === m ? 'active' : ''}" data-cmp="${m}">${l}</button>`).join('')}
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <label class="check"><input type="checkbox" id="chkGrid" ${app.showGrid ? 'checked' : ''} /> 격자</label>
          <label class="check"><input type="checkbox" id="chkGuides" ${app.showGuides ? 'checked' : ''} /> 안전선</label>
          ${slot.frames?.some((f) => f.anchors) ? `<label class="check"><input type="checkbox" id="chkAnchors" ${app.showAnchors ? 'checked' : ''} /> 앵커</label>` : ''}
        </div>
      </div>

      <div class="dual-stage">
        <div class="stage-box dark">
          <div class="stage-tag">DARK BG</div>
          <canvas id="inspCanvasDark"></canvas>
        </div>
        <div class="stage-box light">
          <div class="stage-tag">LIGHT BG</div>
          <canvas id="inspCanvasLight"></canvas>
        </div>
      </div>

      ${app.compareMode === 'slider' ? `
        <div class="slider-bar">
          <span>원본</span>
          <input type="range" id="cmpSlider" min="0" max="100" value="${app.sliderVal}" />
          <span>현재</span>
        </div>` : ''}

      ${(hasMultiFrame || isSheet || isLayers) ? `
        <div class="anim-bar">
          ${hasMultiFrame ? `
            <button class="btn btn-sm btn-ghost" id="btnAnimToggle">${app.playing ? '⏸ 일시정지' : '▶ 재생'}</button>
            <button class="btn btn-sm btn-ghost" id="btnAnimPrev">◀</button>
            <span id="frameLabel" class="muted">Frame 1 / ${slot.expectedFrames}</span>
            <button class="btn btn-sm btn-ghost" id="btnAnimNext">▶</button>
          ` : ''}
          ${isSheet ? `
            <div class="seg-group" style="margin-left:auto">
              ${[['both', '배경+전경'], ['back', 'back_stage만'], ['front', 'front_props만']]
                .map(([k, l]) => `<button class="seg-btn ${app.sheetLayerMode === k ? 'active' : ''}" data-sheet-layer="${k}">${l}</button>`).join('')}
            </div>` : ''}
          ${isLayers ? `
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;width:100%">
              <label class="check"><span>꼬리:</span>
                <select id="inspLayerTail" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:3px 6px;border-radius:6px;font-size:11px">
                  <option value="">(숨김)</option>
                  ${(slot.parts ?? []).filter((p) => p.layerRole === 'tail').map((p) => `<option value="${p.stateRole}" ${app.layerTailState === p.stateRole ? 'selected' : ''}>${p.layerName}</option>`).join('')}
                </select>
              </label>
              <label class="check"><span>장부:</span>
                <select id="inspLayerLedger" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:3px 6px;border-radius:6px;font-size:11px">
                  <option value="">(숨김)</option>
                  ${(slot.parts ?? []).filter((p) => p.layerRole === 'ledger').map((p) => `<option value="${p.stateRole}" ${app.layerLedgerState === p.stateRole ? 'selected' : ''}>${p.layerName}</option>`).join('')}
                </select>
              </label>
              ${slot.bodyAssetId ? `<label class="check"><input type="checkbox" id="inspLayerShowBody" ${app.layerShowBody ? 'checked' : ''} /> 본체 기준(_REF_BODY)</label>` : ''}
            </div>` : ''}
        </div>` : ''}
    </div>

    <div class="action-bar">
      ${app.staticMode ? '' : '<button class="btn btn-accent" id="btnOpenAse">✏️ Aseprite로 열기</button>'}
      <button class="btn ${app.staticMode ? 'btn-accent' : 'btn-ghost'}" id="btnDownloadAse">⬇️ .aseprite 템플릿 받기</button>
      ${app.staticMode ? '' : '<button class="btn btn-ghost" id="btnRevealAse">📂 폴더 열기</button><button class="btn btn-ghost" id="btnCompileDisk">🔄 재검수/컴파일</button>'}
      ${(slot.category === 'stage' && app.state.simulator?.stage) ? '<button class="btn btn-accent" id="btnPreviewInStage">🌃 배경 조립에서 보기</button>' : ''}
      ${(!app.staticMode && slot.remoteAction) ? `<button class="btn btn-warn" id="btnRemoteSlot">🎮 게임에서 보기</button>` : ''}
      ${slot.hasOriginal ? `<button class="btn btn-danger" id="btnRevertSlot">↩️ 원본 복원</button>` : ''}
    </div>

    <div class="dropzone" id="slotDropzone">
      <div><strong>.aseprite</strong> 또는 <strong>.png</strong> 파일을 여기에 드래그&드롭하거나 클릭해 즉시 교체·검수</div>
      <div class="dropzone-sub">${app.staticMode ? '브라우저 내장 코덱이 즉시 규격 검수 · 어니언스킨 비교 · 착장 시뮬레이터 반영을 수행합니다' : 'Ctrl+S 저장 감시기가 켜져 있어 Aseprite에서 저장만 해도 자동 반영됩니다'}</div>
      ${assetSelectorHtml}
      <input type="file" id="slotFileInput" accept=".aseprite,.ase,.png" hidden />
    </div>

    <div class="panel-card">
      <h4>
        <span>🛡️ 가드레일 자동 검수</span>
        <span class="muted" style="font-weight:400;font-size:11px">크기·레이어·프레임=차단 / 알파·팔레트=경고+보정</span>
      </h4>
      <div class="diag-list">${diagHtml}</div>
      ${hasFixableWarn ? `
        <div class="autofix-row">
          <button class="btn btn-sm btn-warn" id="btnFixAlpha">✨ 반투명 알파 정리</button>
          <button class="btn btn-sm btn-warn" id="btnFixPalette">🎨 ${app.state.palette.length}색 팔레트 스냅</button>
          <button class="btn btn-sm btn-accent" id="btnFixBoth">⚡ 알파+팔레트 일괄 보정</button>
        </div>` : ''}
    </div>

    <div class="panel-card">
      <h4><span>📋 디렉터 의도 브리프 & 검수 핸드오프</span></h4>
      <div class="brief-rules">
        ${slot.brief ? `<div><strong>규격/용도:</strong> ${slot.brief}</div>` : ''}
        ${slot.dos?.length ? `<div><strong>지켜야 할 것:</strong><ul>${slot.dos.map((d) => `<li>${d}</li>`).join('')}</ul></div>` : ''}
        ${slot.donts?.length ? `<div><strong>금지 사항:</strong><ul>${slot.donts.map((d) => `<li>${d}</li>`).join('')}</ul></div>` : ''}
      </div>

      <label class="field">
        <span>디렉터 의도 메모 (아트팀에게 전달되는 지시)</span>
        <textarea id="inspNote" rows="2" placeholder="예: 오른쪽 시선 유지, 네온 시안 광택 강조, 과장된 SD 금지">${st.note}</textarea>
      </label>

      <label class="field">
        <span>검수 코멘트 / 반려 사유</span>
        <textarea id="inspReviewComment" rows="2" placeholder="반려 시 수정 요청 사항 입력">${st.reviewComment}</textarea>
      </label>

      <div class="workflow-btns">
        <button class="btn btn-ghost" id="btnSaveNotes">💾 메모 저장</button>
        <button class="btn btn-warn" id="btnMarkTodo">📌 교체 필요</button>
        <button class="btn btn-ghost" id="btnMarkReview">📨 검수 요청</button>
        <button class="btn btn-success" id="btnApproveSlot">✅ 승인 & 잠금 (Approve)</button>
        <button class="btn btn-danger" id="btnRejectRevision">🔁 수정 반려</button>
        <button class="btn btn-ghost" id="btnMarkKeep">➖ 원본 유지</button>
      </div>
    </div>
  `;

  bindInspectorEvents(slot);
  drawInspectorCanvases();
}

function updateStaticSlot(slotId, patch) {
  app.staticSlotOverrides[slotId] = {
    ...(app.staticSlotOverrides[slotId] ?? {}),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  saveStaticLocalOverrides(app.state.slug, app.staticSlotOverrides);
  recomputeStaticState();
}

async function handleStaticDrop(slot, file) {
  const palette = app.state.palette ?? [];
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.aseprite') || lower.endsWith('.ase')) {
    const ab = await file.arrayBuffer();
    const ase = await decodeAsepriteBrowser(ab);
    const { report, outputs, anchorUpdates } = validateAndExtractAseBrowser(slot, ase, palette);
    if (report.ok) {
      for (const [aid, dataUrl] of Object.entries(outputs)) app.liveAssetUrls[aid] = dataUrl;
      for (const [aid, anc] of Object.entries(anchorUpdates ?? {})) {
        app.liveAnchorOverrides[aid] = { ...(app.liveAnchorOverrides[aid] ?? {}), ...anc };
      }
      app.liveUploadedFiles[slot.id] = { name: `${slot.id}.aseprite`, bytes: new Uint8Array(ab) };
      updateStaticSlot(slot.id, { status: 'review', lastReport: report });
      bustCache();
      toast(`${file.name} 브라우저 검수 통과! Before/After로 비교하고 Art Kit으로 내보낼 수 있습니다.`, 'success');
    } else {
      updateStaticSlot(slot.id, { lastReport: report });
      toast(`차단됨: ${report.rejects[0]?.message ?? ''}`, 'error');
    }
    renderAll();
    return;
  }

  if (lower.endsWith('.png')) {
    const targetId = $('#pngTargetAsset')?.value || slot.assetIds[0];
    const rgba = await pngBlobToRgba(file);
    const expW = slot.format === 'sheet_2row' ? slot.sheetSize.width : slot.canvas.width;
    const expH = slot.format === 'sheet_2row' ? slot.sheetSize.height : slot.canvas.height;
    const rejects = [];
    const warnings = [];
    if (rgba.width !== expW || rgba.height !== expH) {
      rejects.push({ code: 'CANVAS_SIZE', message: `PNG 크기 불일치: 기대 ${expW}x${expH}, 실제 ${rgba.width}x${rgba.height}` });
    }
    const stat = inspectRgbaBrowser(rgba, palette, { margin: slot.safeMargin ?? 0, expectBottomBaseline: Boolean(slot.bottomBaseline) });
    if (stat.opaqueCount === 0) rejects.push({ code: 'EMPTY_CANVAS', message: '빈 이미지입니다' });
    if (stat.semiAlphaCount > 0) warnings.push({ code: 'SEMI_ALPHA', fixable: true, count: stat.semiAlphaCount, message: `반투명 알파 픽셀 ${stat.semiAlphaCount}개 감지 — 원클릭 보정 가능` });
    if (stat.offPaletteCount > 0 && palette.length > 0) warnings.push({ code: 'OFF_PALETTE', fixable: true, count: stat.offPaletteCount, message: `잠금 팔레트 외 색상 ${stat.offPaletteUnique}종(${stat.offPaletteCount}px) — 원클릭 팔레트 스냅 가능` });
    const report = { ok: rejects.length === 0, rejects, warnings, metrics: {} };
    if (report.ok) {
      app.liveAssetRgba[targetId] = rgba;
      app.liveAssetUrls[targetId] = rgbaToDataUrl(rgba);
      app.liveUploadedFiles[slot.id] = { name: `${targetId}.png`, bytes: new Uint8Array(await file.arrayBuffer()) };
      updateStaticSlot(slot.id, { status: 'review', lastReport: report });
      bustCache();
      toast(`${targetId}.png 브라우저 검수 통과 & 반영!`, 'success');
    } else {
      updateStaticSlot(slot.id, { lastReport: report });
      toast(`차단됨: ${rejects[0]?.message ?? ''}`, 'error');
    }
    renderAll();
    return;
  }
  toast('.aseprite 또는 .png 파일만 지원합니다', 'error');
}

async function handleStaticAutoFix(slot, fixAlpha, fixPalette) {
  const palette = app.state.palette ?? [];
  const uploaded = app.liveUploadedFiles[slot.id];
  if (uploaded && uploaded.name.endsWith('.aseprite')) {
    const ase = await decodeAsepriteBrowser(uploaded.bytes);
    const { report, outputs, anchorUpdates } = validateAndExtractAseBrowser(slot, ase, palette, { fixAlpha, fixPalette });
    for (const [aid, dataUrl] of Object.entries(outputs)) app.liveAssetUrls[aid] = dataUrl;
    for (const [aid, anc] of Object.entries(anchorUpdates ?? {})) {
      app.liveAnchorOverrides[aid] = { ...(app.liveAnchorOverrides[aid] ?? {}), ...anc };
    }
    updateStaticSlot(slot.id, { lastReport: report });
    bustCache();
    toast('브라우저 자동 보정 완료!', 'success');
    renderAll();
    return;
  }
  for (const aid of slot.assetIds) {
    const cur = app.liveAssetRgba[aid];
    if (!cur) continue;
    const fixed = autoFixRgbaBrowser(cur, palette, { fixAlpha, fixPalette });
    app.liveAssetRgba[aid] = fixed;
    app.liveAssetUrls[aid] = rgbaToDataUrl(fixed);
  }
  updateStaticSlot(slot.id, { lastReport: { ok: true, rejects: [], warnings: [], metrics: {} } });
  bustCache();
  toast('브라우저 자동 보정 완료!', 'success');
  renderAll();
}

function bindInspectorEvents(slot) {
  $$('#inspectorContent [data-zoom]').forEach((b) =>
    b.addEventListener('click', () => {
      app._zoomTouched = true;
      app.zoom = Number(b.dataset.zoom);
      renderInspector();
    }),
  );
  $$('#inspectorContent [data-cmp]').forEach((b) =>
    b.addEventListener('click', () => {
      app.compareMode = b.dataset.cmp;
      renderInspector();
    }),
  );
  $$('#inspectorContent [data-sheet-layer]').forEach((b) =>
    b.addEventListener('click', () => {
      app.sheetLayerMode = b.dataset.sheetLayer;
      renderInspector();
    }),
  );
  $('#chkGrid')?.addEventListener('change', (e) => { app.showGrid = e.target.checked; drawInspectorCanvases(); });
  $('#chkGuides')?.addEventListener('change', (e) => { app.showGuides = e.target.checked; drawInspectorCanvases(); });
  $('#chkAnchors')?.addEventListener('change', (e) => { app.showAnchors = e.target.checked; drawInspectorCanvases(); });
  $('#inspLayerTail')?.addEventListener('change', (e) => { app.layerTailState = e.target.value; drawInspectorCanvases(); });
  $('#inspLayerLedger')?.addEventListener('change', (e) => { app.layerLedgerState = e.target.value; drawInspectorCanvases(); });
  $('#inspLayerShowBody')?.addEventListener('change', (e) => { app.layerShowBody = e.target.checked; drawInspectorCanvases(); });
  $('#cmpSlider')?.addEventListener('input', (e) => { app.sliderVal = Number(e.target.value); drawInspectorCanvases(); });
  $('#pngTargetAsset')?.addEventListener('change', (e) => { app.activeAssetIdx = e.target.selectedIndex; });

  $('#btnAnimToggle')?.addEventListener('click', () => { app.playing = !app.playing; renderInspector(); });
  $('#btnAnimPrev')?.addEventListener('click', () => { app.playing = false; app.frameIdx = (app.frameIdx - 1 + slot.expectedFrames) % slot.expectedFrames; drawInspectorCanvases(); });
  $('#btnAnimNext')?.addEventListener('click', () => { app.playing = false; app.frameIdx = (app.frameIdx + 1) % slot.expectedFrames; drawInspectorCanvases(); });
  $('#btnDownloadAse')?.addEventListener('click', () => downloadSlotTemplate(slot));

  $('#btnOpenAse')?.addEventListener('click', async () => {
    try {
      const res = await api(`./api/slot/${encodeURIComponent(slot.id)}/open-aseprite`, { method: 'POST' });
      if (res.ok) toast(`Aseprite로 열었습니다: ${slot.id}.aseprite`, 'success');
      else toast(res.error || 'Aseprite를 실행하지 못했습니다', 'error');
      await refreshState();
    } catch (e) { toast(e.message, 'error'); }
  });

  $('#btnRevealAse')?.addEventListener('click', async () => {
    try { await api(`./api/slot/${encodeURIComponent(slot.id)}/reveal`, { method: 'POST' }); }
    catch (e) { toast(e.message, 'error'); }
  });

  $('#btnCompileDisk')?.addEventListener('click', async () => {
    try {
      const res = await api(`./api/slot/${encodeURIComponent(slot.id)}/compile`, { method: 'POST' });
      bustCache();
      toast(res.ok ? '규격 통과 & 컴파일 완료!' : `규격 차단: ${res.report.rejects[0]?.message ?? ''}`, res.ok ? 'success' : 'error');
      await refreshState();
    } catch (e) { toast(e.message, 'error'); }
  });

  $('#btnRemoteSlot')?.addEventListener('click', async () => {
    try {
      const res = await api('./api/remote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(slot.remoteAction),
      });
      toast(res.ok ? '실행 중인 게임에 해당 장면을 띄웠습니다!' : (res.error || '게임 응답 없음'), res.ok ? 'success' : 'error');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('#btnPreviewInStage')?.addEventListener('click', () => {
    const m = slot.id.match(/^roof_(.+)_(back|front)$/);
    if (m && app.state?.simulator?.stage?.zones?.some((z) => z.id === m[1])) {
      app.stage.zoneId = m[1];
      if ($('#stageZone')) $('#stageZone').value = m[1];
    } else if (/^(infra_|seam_|frontier_)/.test(slot.id)) {
      app.stage.viewW = 900;
      app.stage.viewH = 520;
      app.stage.scale = 1;
      app.stage.unlockedZones = app.state?.simulator?.stage?.zones?.length || 8;
      if ($('#stageViewportSize')) $('#stageViewportSize').value = '900x520';
    }
    switchView('stage-sim');
  });

  $('#btnRevertSlot')?.addEventListener('click', async () => {
    if (!confirm(`"${slot.label}"을(를) 원본 이미지로 복원할까요?`)) return;
    if (app.staticMode) {
      for (const aid of slot.assetIds) {
        delete app.liveAssetUrls[aid];
        delete app.liveAssetRgba[aid];
        delete app.liveAnchorOverrides[aid];
      }
      delete app.liveUploadedFiles[slot.id];
      updateStaticSlot(slot.id, { status: 'draft', artistLocked: false, lastReport: null });
      bustCache();
      toast('원본으로 복원했습니다.', 'success');
      renderAll();
      return;
    }
    try {
      await api(`./api/slot/${encodeURIComponent(slot.id)}/revert`, { method: 'POST' });
      bustCache();
      toast('원본으로 복원하고 게임에 반영했습니다.', 'success');
      await refreshState();
    } catch (e) { toast(e.message, 'error'); }
  });

  const doAutoFix = async (fixAlpha, fixPalette) => {
    if (app.staticMode) return handleStaticAutoFix(slot, fixAlpha, fixPalette);
    try {
      const res = await api(`./api/slot/${encodeURIComponent(slot.id)}/autofix`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fixAlpha, fixPalette }),
      });
      bustCache();
      toast(res.ok ? '자동 보정 및 게임 핫리로드 완료!' : '보정 실패', res.ok ? 'success' : 'error');
      await refreshState();
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#btnFixAlpha')?.addEventListener('click', () => doAutoFix(true, false));
  $('#btnFixPalette')?.addEventListener('click', () => doAutoFix(false, true));
  $('#btnFixBoth')?.addEventListener('click', () => doAutoFix(true, true));

  const saveStatus = async (status, extra = {}) => {
    const payload = {
      ...(status ? { status } : {}),
      note: $('#inspNote').value,
      reviewComment: $('#inspReviewComment').value,
      ...extra,
    };
    if (app.staticMode) {
      updateStaticSlot(slot.id, payload);
      toast(status === 'approved' ? '승인 완료 & 잠금 저장(브라우저 로컬 저장)!' : '상태가 저장되었습니다.', 'success');
      renderAll();
      return;
    }
    try {
      await api(`./api/slot/${encodeURIComponent(slot.id)}/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      bustCache();
      toast(status === 'approved' ? '승인 완료 & 아티스트 잠금(🔒) 적용!' : '상태가 저장되었습니다.', 'success');
      await refreshState();
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#btnSaveNotes')?.addEventListener('click', () => saveStatus(null));
  $('#btnMarkTodo')?.addEventListener('click', () => saveStatus('todo', { artistLocked: false }));
  $('#btnMarkReview')?.addEventListener('click', () => saveStatus('review'));
  $('#btnApproveSlot')?.addEventListener('click', () => saveStatus('approved', { artistLocked: true }));
  $('#btnRejectRevision')?.addEventListener('click', () => saveStatus('todo', { artistLocked: false }));
  $('#btnMarkKeep')?.addEventListener('click', () => saveStatus('keep'));

  const dz = $('#slotDropzone');
  const fileInput = $('#slotFileInput');
  const handleFile = async (file) => {
    if (!file) return;
    if (app.staticMode) {
      try { await handleStaticDrop(slot, file); }
      catch (e) { toast(e.message, 'error'); }
      return;
    }
    const buf = await file.arrayBuffer();
    try {
      if (file.name.toLowerCase().endsWith('.aseprite') || file.name.toLowerCase().endsWith('.ase')) {
        const res = await api(`./api/slot/${encodeURIComponent(slot.id)}/compile`, { method: 'POST', body: buf });
        bustCache();
        toast(res.ok ? `${file.name} 검수 통과 & 반영!` : `차단됨: ${res.report.rejects[0]?.message}`, res.ok ? 'success' : 'error');
      } else if (file.name.toLowerCase().endsWith('.png')) {
        const targetId = $('#pngTargetAsset')?.value || slot.assetIds[0];
        const res = await api(`./api/slot/${encodeURIComponent(slot.id)}/upload-png?assetId=${encodeURIComponent(targetId)}`, {
          method: 'POST',
          body: buf,
        });
        bustCache();
        toast(res.report.ok ? `${targetId}.png 교체 & 게임 반영!` : `차단됨: ${res.report.rejects[0]?.message}`, res.report.ok ? 'success' : 'error');
      } else {
        toast('.aseprite 또는 .png 파일만 지원합니다', 'error');
        return;
      }
      await refreshState();
    } catch (e) { toast(e.message, 'error'); }
  };

  dz?.addEventListener('click', (e) => {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'OPTION') return;
    fileInput.click();
  });
  fileInput?.addEventListener('change', (e) => handleFile(e.target.files?.[0]));
  dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
  dz?.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz?.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('over');
    handleFile(e.dataTransfer.files?.[0]);
  });
}

async function drawInspectorCanvases() {
  const slot = currentSlot();
  if (!slot) return;
  const cDark = $('#inspCanvasDark');
  const cLight = $('#inspCanvasLight');
  if (!cDark || !cLight) return;

  const w = slot.canvas.width;
  const h = slot.canvas.height;
  const z = app.zoom;
  const isSide = app.compareMode === 'side';
  const cw = (isSide ? w * 2 + 8 : w) * z;
  const ch = h * z;

  const fIdx = app.frameIdx % Math.max(1, slot.expectedFrames);
  const fLabel = $('#frameLabel');
  if (fLabel) {
    const tag = slot.frames?.[fIdx]?.tag ? ` (${slot.frames[fIdx].tag})` : '';
    fLabel.textContent = `Frame ${fIdx + 1} / ${slot.expectedFrames}${tag}`;
  }

  const activeVariant = slot.state.status === 'review' && slot.hasStaged ? 'staged' : 'live';

  const drawFrameTo = async (ctx, variant, ox, oy, alpha = 1) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (slot.format === 'sheet_2row') {
      const img = await loadAssetImage(slot.assetIds[0], variant, slot.id);
      if (img) {
        if (app.sheetLayerMode === 'both' || app.sheetLayerMode === 'back') {
          ctx.drawImage(img, fIdx * w, 0, w, h, ox, oy, w * z, h * z);
        }
        if (app.sheetLayerMode === 'both' || app.sheetLayerMode === 'front') {
          ctx.drawImage(img, fIdx * w, h, w, h, ox, oy, w * z, h * z);
        }
      }
    } else if (slot.format === 'layered_pack_layers') {
      const offX = Number(slot.layerOffset?.left ?? 4);
      const offY = Number(slot.layerOffset?.top ?? 14);
      const tailTuck = Number(slot.tailTuck ?? 6);
      const tailPart = app.layerTailState
        ? (slot.parts ?? []).find((p) => p.layerRole === 'tail' && p.stateRole === app.layerTailState)
        : null;
      const ledgerPart = app.layerLedgerState
        ? (slot.parts ?? []).find((p) => p.layerRole === 'ledger' && p.stateRole === app.layerLedgerState)
        : null;
      // 인게임 Z-순서 100% 동일: Tail(-tailTuck, 0) -> Body(+offX, +offY) -> Ledger(0, 0)
      if (tailPart) {
        const tImg = await loadAssetImage(tailPart.assetId, variant, slot.id);
        if (tImg) ctx.drawImage(tImg, ox - tailTuck * z, oy, w * z, h * z);
      }
      if (app.layerShowBody && slot.bodyAssetId) {
        const bImg = await loadAssetImage(slot.bodyAssetId, 'live');
        if (bImg) ctx.drawImage(bImg, ox + offX * z, oy + offY * z, bImg.width * z, bImg.height * z);
      }
      if (ledgerPart) {
        const lImg = await loadAssetImage(ledgerPart.assetId, variant, slot.id);
        if (lImg) ctx.drawImage(lImg, ox, oy, w * z, h * z);
      }
    } else {
      const aid = slot.frames?.[fIdx]?.assetId ?? slot.assetIds[0];
      const img = await loadAssetImage(aid, variant, slot.id);
      if (img) ctx.drawImage(img, ox, oy, w * z, h * z);
    }
    ctx.restore();
  };

  for (const canvas of [cDark, cLight]) {
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, cw, ch);

    if (app.compareMode === 'side') {
      await drawFrameTo(ctx, 'original', 0, 0, 1);
      await drawFrameTo(ctx, activeVariant, (w + 8) * z, 0, 1);
      ctx.fillStyle = 'rgba(71, 244, 233, 0.5)';
      ctx.fillRect(w * z + 3 * z, 0, Math.max(1, z), ch);
    } else if (app.compareMode === 'slider') {
      const splitX = Math.round((cw * app.sliderVal) / 100);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, splitX, ch); ctx.clip();
      await drawFrameTo(ctx, 'original', 0, 0, 1);
      ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(splitX, 0, cw - splitX, ch); ctx.clip();
      await drawFrameTo(ctx, activeVariant, 0, 0, 1);
      ctx.restore();
      ctx.fillStyle = '#47f4e9';
      ctx.fillRect(splitX - 1, 0, 2, ch);
    } else if (app.compareMode === 'onion') {
      await drawFrameTo(ctx, 'original', 0, 0, 0.45);
      await drawFrameTo(ctx, activeVariant, 0, 0, 0.8);
    } else if (app.compareMode === 'blink') {
      await drawFrameTo(ctx, app.blinkToggle ? 'original' : activeVariant, 0, 0, 1);
    } else {
      await drawFrameTo(ctx, activeVariant, 0, 0, 1);
    }

    const drawOverlays = (ox) => {
      if (app.showGrid && z >= 3) {
        ctx.strokeStyle = 'rgba(160, 160, 210, 0.22)';
        ctx.lineWidth = 1;
        for (let x = 0; x <= w; x++) {
          ctx.beginPath(); ctx.moveTo(ox + x * z + 0.5, 0); ctx.lineTo(ox + x * z + 0.5, ch); ctx.stroke();
        }
        for (let y = 0; y <= h; y++) {
          ctx.beginPath(); ctx.moveTo(ox, y * z + 0.5); ctx.lineTo(ox + w * z, y * z + 0.5); ctx.stroke();
        }
      }
      if (app.showGuides) {
        if (slot.safeMargin > 0) {
          ctx.strokeStyle = 'rgba(71, 244, 233, 0.75)';
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(ox + slot.safeMargin * z + 0.5, slot.safeMargin * z + 0.5, (w - slot.safeMargin * 2) * z - 1, (h - slot.safeMargin * 2) * z - 1);
          ctx.setLineDash([]);
        }
        if (slot.bottomBaseline) {
          ctx.fillStyle = 'rgba(245, 91, 166, 0.85)';
          ctx.fillRect(ox, (h - 1) * z, w * z, Math.max(2, Math.floor(z / 2)));
        }
      }
      if (app.showAnchors && slot.frames?.[fIdx]?.anchors) {
        const frameMeta = slot.frames[fIdx];
        const anchors = resolveFrameAnchors(frameMeta);
        const colors = { head: '#ff00ff', neck: '#00ffff', feet: '#00ff00', hold: '#ffff00' };
        if (anchors) {
          for (const k of ['head', 'neck', 'feet', 'hold']) {
            const pt = anchors[k];
            if (pt && pt.x >= 0 && pt.y >= 0) {
              ctx.fillStyle = colors[k];
              ctx.fillRect(ox + pt.x * z, pt.y * z, z, z);
            }
          }
        }
      }
    };
    drawOverlays(0);
    if (isSide) drawOverlays((w + 8) * z);
  }
}

let simInitialized = false;
function populateSimulators() {
  if (!app.state || simInitialized) return;
  simInitialized = true;

  const { wears, crowLooks, buyerPacks } = app.state.simulator;
  const lookSel = $('#simCrowLook');
  lookSel.innerHTML = crowLooks.map((l) => `<option value="${l.look}">${l.label || l.look} (${l.frames.length}F)</option>`).join('');

  const fillWear = (sel, slotName) => {
    const list = wears.filter((w) => w.slot === slotName);
    sel.innerHTML = `<option value="">(착용 안 함)</option>` + list.map((w) => `<option value="${w.assetId}" data-id="${w.id}">${w.name} (${w.assetId})</option>`).join('');
  };
  fillWear($('#simWearHead'), 'head');
  fillWear($('#simWearNeck'), 'neck');
  fillWear($('#simWearFeet'), 'feet');

  const packSel = $('#simBuyerPack');
  packSel.innerHTML = buyerPacks.map((b) => `<option value="${b.pack}">${b.pack}</option>`).join('');
  const syncBuyerOptions = () => {
    const pack = buyerPacks.find((b) => b.pack === packSel.value);
    if (!pack) return;
    $('#simBuyerFace').innerHTML = pack.faces.map((f, idx) => `<option value="${f.assetId}" ${idx === 0 ? 'selected' : ''}>${f.tag} (${f.assetId})</option>`).join('');
    const tails = pack.parts.filter((p) => p.layerRole === 'tail');
    const ledgers = pack.parts.filter((p) => p.layerRole === 'ledger');
    $('#simBuyerTail').innerHTML = `<option value="">(꼬리 없음)</option>` + tails.map((p, idx) => `<option value="${p.assetId}" ${idx === 0 ? 'selected' : ''}>${p.stateRole}</option>`).join('');
    $('#simBuyerLedger').innerHTML = `<option value="">(장부 없음)</option>` + ledgers.map((p, idx) => `<option value="${p.assetId}" ${idx === 0 ? 'selected' : ''}>${p.stateRole}</option>`).join('');
    drawBuyerSim();
  };
  packSel.addEventListener('change', syncBuyerOptions);
  ['#simBuyerFace', '#simBuyerTail', '#simBuyerLedger', '#simBuyerShowBack', '#simBuyerShowFace', '#simBuyerShowCounter'].forEach((s) =>
    $(s)?.addEventListener('change', drawBuyerSim),
  );
  syncBuyerOptions();

  ['#simCrowLook', '#simWearHead', '#simWearNeck', '#simWearFeet', '#simShowAnchors', '#simFlipX', '#simBounceMotion'].forEach((s) =>
    $(s)?.addEventListener('change', drawCrowWearSim),
  );
  $('#btnSimPrev')?.addEventListener('click', () => {
    const chk = $('#simPlayAnim');
    if (chk) chk.checked = false;
    const look = app.state?.simulator?.crowLooks?.find((l) => l.look === $('#simCrowLook')?.value);
    const len = Math.max(1, look?.frames?.length ?? 1);
    app.simFrame = (app.simFrame - 1 + len) % len;
    drawCrowWearSim();
  });
  $('#btnSimNext')?.addEventListener('click', () => {
    const chk = $('#simPlayAnim');
    if (chk) chk.checked = false;
    app.simFrame++;
    drawCrowWearSim();
  });
  $('#btnResetWearSim').addEventListener('click', () => {
    $('#simWearHead').value = '';
    $('#simWearNeck').value = '';
    $('#simWearFeet').value = '';
    if ($('#simFlipX')) $('#simFlipX').checked = false;
    if ($('#simBounceMotion')) $('#simBounceMotion').checked = false;
    drawCrowWearSim();
  });
  $('#btnApplyWearToGame').addEventListener('click', async () => {
    if (app.staticMode) return toast('로컬 Art Studio(art-studio.cmd)에서 실행 중인 게임과 연동되는 기능입니다.', 'info');
    const res = await api('./api/remote', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cmd: 'preview.wear',
        args: { head: $('#simWearHead').value, neck: $('#simWearNeck').value, feet: $('#simWearFeet').value },
      }),
    });
    toast(res.ok ? '실행 중인 게임 까마귀에 착장을 적용했습니다!' : (res.error || '게임 미연결'), res.ok ? 'success' : 'error');
  });
  $('#btnOpenBuyerInGame').addEventListener('click', async () => {
    if (app.staticMode) return toast('로컬 Art Studio(art-studio.cmd)에서 실행 중인 게임과 연동되는 기능입니다.', 'info');
    const res = await api('./api/remote', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd: 'preview.haggle', args: { buyer: packSel.value } }),
    });
    toast(res.ok ? `${packSel.value} 흥정 창을 게임에 열었습니다!` : (res.error || '게임 미연결'), res.ok ? 'success' : 'error');
  });
}

function resolveFrameAnchors(frame) {
  const base = frame?.anchors ?? { head: { x: -1, y: -1 }, neck: { x: -1, y: -1 }, feet: { x: -1, y: -1 }, footL: -1, footR: -1, hold: { x: -1, y: -1 } };
  const ov = frame?.assetId ? app.liveAnchorOverrides[frame.assetId] : null;
  if (!ov) return base;
  return {
    ...base,
    head: ov.head ?? base.head,
    neck: ov.neck ?? base.neck,
    feet: ov.feet ?? base.feet,
    hold: ov.hold ?? base.hold,
  };
}

function getWearColumnRuns(img) {
  if (!img) return [];
  const key = img.src;
  if (app.wearRunsCache.has(key)) return app.wearRunsCache.get(key);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  const runs = [];
  let start = -1;
  for (let x = 0; x <= img.width; x++) {
    let hasPx = false;
    if (x < img.width) {
      for (let y = 0; y < img.height; y++) {
        if (data[(y * img.width + x) * 4 + 3] >= 128) { hasPx = true; break; }
      }
    }
    if (hasPx) {
      if (start < 0) start = x;
    } else if (start >= 0) {
      runs.push([start, x - 1]);
      start = -1;
    }
  }
  app.wearRunsCache.set(key, runs);
  return runs;
}

// 인게임 CrowActing 바운스(착지 스쿼시 -> 도약 스트레치 -> 기본)를 시뮬레이터 픽셀 버퍼에 동일 적용해 악세서리 일체 추적 검증
const SIM_ACTING_CURVE = [
  { dy: 0, mode: 0 },  // 기본
  { dy: 0, mode: 1 },  // 착지 스쿼시
  { dy: -4, mode: 2 }, // 도약 스트레치
  { dy: -5, mode: 2 }, // 정점 스트레치
  { dy: -1, mode: 1 }, // 착지 직전
  { dy: 0, mode: 0 },  // 복귀
];

function applySimActingWarp(srcCanvas, bodyFootY, bodyTopY, mode) {
  if (mode === 0) return srcCanvas;
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const sctx = srcCanvas.getContext('2d');
  const sdata = sctx.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  const oimg = octx.createImageData(w, h);
  const odata = oimg.data;

  const bh = Math.max(1, bodyFootY - bodyTopY + 1);
  const midX = (w - 1) * 0.5;
  const sqPx = 3;
  const stPx = 3;
  const crownOutY = mode === 1
    ? bodyFootY - Math.round((bh * bh) / (bh + sqPx))
    : bodyTopY - stPx;
  const headDy = crownOutY - bodyTopY;
  const xScale = mode === 1 ? 0.93 : 1.07;

  for (let y = 0; y < h; y++) {
    let sy = y;
    if (y < crownOutY) {
      sy = y - headDy;
    } else if (mode === 1 && y <= bodyFootY) {
      const rel = (bodyFootY - y) / bh;
      sy = bodyFootY - Math.round(rel * (bh + sqPx));
    } else if (mode === 2 && y <= bodyFootY) {
      const rel = (bodyFootY - y) / (bh + stPx);
      sy = bodyFootY - Math.round(rel * bh);
    }
    if (sy < 0 || sy >= h) continue;
    for (let x = 0; x < w; x++) {
      const sx = Math.round(midX + (x - midX) * xScale);
      if (sx < 0 || sx >= w) continue;
      const si = (sy * w + sx) * 4;
      if (sdata[si + 3] >= 128) {
        const di = (y * w + x) * 4;
        odata[di] = sdata[si];
        odata[di + 1] = sdata[si + 1];
        odata[di + 2] = sdata[si + 2];
        odata[di + 3] = 255;
      }
    }
  }
  octx.putImageData(oimg, 0, 0);
  return out;
}

async function drawCrowWearSim() {
  if (!app.state || app.view !== 'wear-sim') return;
  const lookName = $('#simCrowLook')?.value;
  const look = app.state.simulator.crowLooks.find((l) => l.look === lookName);
  if (!look || !look.frames.length) return;
  const fIdx = app.simFrame % look.frames.length;
  const f = look.frames[fIdx];
  const anc = resolveFrameAnchors(f);

  const bodyImg = await loadAssetImage(f.assetId, 'live');
  const headId = $('#simWearHead').value;
  const neckId = $('#simWearNeck').value;
  const feetId = $('#simWearFeet').value;
  const headImg = headId ? await loadAssetImage(headId, 'live') : null;
  const neckImg = neckId ? await loadAssetImage(neckId, 'live') : null;
  const feetImg = feetId ? await loadAssetImage(feetId, 'live') : null;

  const flipX = Boolean($('#simFlipX')?.checked);
  const bounceMotion = Boolean($('#simBounceMotion')?.checked);
  const actSpec = bounceMotion ? SIM_ACTING_CURVE[app.simFrame % SIM_ACTING_CURVE.length] : { dy: 0, mode: 0 };

  const isHi = look.width >= 40;
  const padTop = isHi ? 16 : 8;
  const scale = isHi ? 3 : 6;
  const natW = look.width;
  const natH = look.height + padTop;
  const cw = natW * scale;
  const ch = natH * scale;

  // 1:1 네이티브 픽셀 버퍼에 본체 + 발(좌우 분리형 자동 매칭)/목/머리 악세서리를 인게임 CrowWear와 동일 규칙으로 합성
  const nat = document.createElement('canvas');
  nat.width = natW;
  nat.height = natH;
  const nctx = nat.getContext('2d');
  nctx.imageSmoothingEnabled = false;
  if (bodyImg) nctx.drawImage(bodyImg, 0, padTop);

  if (feetImg && anc.feet && anc.feet.x >= 0 && anc.feet.y >= 0) {
    const fy = padTop + anc.feet.y - (feetImg.height - 1);
    const runs = getWearColumnRuns(feetImg);
    const footL = Number(anc.footL ?? -1);
    const footR = Number(anc.footR ?? -1);
    if (runs.length === 2 && footL >= 0 && footR >= 0) {
      const [l0, l1] = runs[0];
      const [r0, r1] = runs[1];
      const lw = l1 - l0 + 1;
      const rw = r1 - r0 + 1;
      const lx = footL - Math.floor(lw / 2);
      const rx = footR - Math.floor(rw / 2);
      nctx.drawImage(feetImg, l0, 0, lw, feetImg.height, lx, fy, lw, feetImg.height);
      nctx.drawImage(feetImg, r0, 0, rw, feetImg.height, rx, fy, rw, feetImg.height);
    } else {
      const fx = anc.feet.x - Math.floor(feetImg.width / 2);
      nctx.drawImage(feetImg, fx, fy);
    }
  }
  if (neckImg && anc.neck && anc.neck.x >= 0 && anc.neck.y >= 0) {
    const nx = anc.neck.x - Math.floor(neckImg.width / 2);
    const ny = padTop + anc.neck.y;
    nctx.drawImage(neckImg, nx, ny);
  }
  if (headImg && anc.head && anc.head.x >= 0 && anc.head.y >= 0) {
    const hx = anc.head.x - Math.floor(headImg.width / 2);
    const hy = padTop + anc.head.y - (headImg.height - 1);
    nctx.drawImage(headImg, hx, hy);
  }

  let composed = nat;
  if (flipX) {
    const flipped = document.createElement('canvas');
    flipped.width = natW;
    flipped.height = natH;
    const fctx = flipped.getContext('2d');
    fctx.imageSmoothingEnabled = false;
    fctx.translate(natW, 0);
    fctx.scale(-1, 1);
    fctx.drawImage(composed, 0, 0);
    composed = flipped;
  }
  if (bounceMotion && actSpec.mode !== 0) {
    const footY = padTop + (anc.feet?.y >= 0 ? anc.feet.y : look.height - 1);
    const headY = padTop + (anc.head?.y >= 0 ? anc.head.y : 8);
    composed = applySimActingWarp(composed, footY, headY, actSpec.mode);
  }

  for (const canvas of [$('#simCrowDark'), $('#simCrowLight')]) {
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, cw, ch);

    ctx.drawImage(composed, 0, actSpec.dy * scale, natW * scale, natH * scale);

    if ($('#simShowAnchors').checked) {
      const cols = { head: '#ff00ff', neck: '#00ffff', feet: '#00ff00', hold: '#ffff00' };
      const mapX = (x) => (flipX ? (natW - 1 - x) : x);
      for (const k of ['head', 'neck', 'feet', 'hold']) {
        const pt = anc[k];
        if (pt && pt.x >= 0 && pt.y >= 0) {
          ctx.fillStyle = cols[k];
          ctx.fillRect(mapX(pt.x) * scale, (padTop + pt.y + actSpec.dy) * scale, scale, scale);
        }
      }
      if (Number(anc.footL ?? -1) >= 0 && Number(anc.footR ?? -1) >= 0 && anc.feet?.y >= 0) {
        ctx.fillStyle = 'rgba(0, 255, 136, 0.7)';
        const fy = (padTop + anc.feet.y + actSpec.dy) * scale;
        ctx.fillRect(mapX(anc.footL) * scale, fy, scale, scale);
        ctx.fillRect(mapX(anc.footR) * scale, fy, scale, scale);
      }
    }
  }
  const lrTag = Number(anc.footL ?? -1) >= 0 && Number(anc.footR ?? -1) >= 0 ? ` [L:${anc.footL} R:${anc.footR}]` : '';
  const tagTxt = f.tag ? ` · ${f.tag}` : '';
  const modeTxt = bounceMotion ? ` · acting(dy=${actSpec.dy},m=${actSpec.mode})` : '';
  $('#simAnchorReadout').textContent = `look=${look.look} frame=${fIdx + 1}/${look.frames.length} (${f.assetId}${tagTxt}${modeTxt}) | head(${anc.head.x},${anc.head.y}) neck(${anc.neck.x},${anc.neck.y}) feet(${anc.feet.x},${anc.feet.y})${lrTag}`;
}

function getImageOpaqueMaxY(img) {
  if (!img) return -1;
  const key = img.src;
  if (app.opaqueMaxYCache.has(key)) return app.opaqueMaxYCache.get(key);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  let maxY = -1;
  for (let y = img.height - 1; y >= 0; y--) {
    for (let x = 0; x < img.width; x++) {
      if (data[(y * img.width + x) * 4 + 3] >= 128) {
        maxY = y;
        break;
      }
    }
    if (maxY >= 0) break;
  }
  app.opaqueMaxYCache.set(key, maxY);
  return maxY;
}

async function drawBuyerSim() {
  if (!app.state) return;
  const pack = app.state.simulator.buyerPacks.find((b) => b.pack === $('#simBuyerPack')?.value);
  if (!pack) return;
  const canvas = $('#simBuyerCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const scale = 2;
  const offX = Number(pack.layerOffset?.left ?? 4);
  const offY = Number(pack.layerOffset?.top ?? 14);
  const tailTuck = Number(pack.tailTuck ?? 6);
  const baseBodyId = pack.bodyAssetId || pack.faces?.[0]?.assetId || '';
  const selectedFaceId = $('#simBuyerFace')?.value || baseBodyId;
  const portraitId = ($('#simBuyerShowFace')?.checked && selectedFaceId) ? selectedFaceId : baseBodyId;
  const tailId = $('#simBuyerTail')?.value || '';
  const ledgerId = $('#simBuyerLedger')?.value || '';

  const [backImg, tailImg, portraitImg, ledgerImg] = await Promise.all([
    ($('#simBuyerShowBack')?.checked && pack.backAssetId) ? loadAssetImage(pack.backAssetId, 'live') : null,
    tailId ? loadAssetImage(tailId, 'live') : null,
    portraitId ? loadAssetImage(portraitId, 'live') : null,
    ledgerId ? loadAssetImage(ledgerId, 'live') : null,
  ]);

  // 인게임 cat_ledger.gd 와 동일하게 장부 불투명 하단을 계산대 기준선(cy + 192)에 밀착 안착
  const ledgerMaxY = ledgerImg ? getImageOpaqueMaxY(ledgerImg) : -1;
  const ledgerBottomPad = ledgerImg && ledgerMaxY >= 0 ? (ledgerImg.height - (ledgerMaxY + 1)) * scale : 0;

  // 인게임 Z-순서 100% 동일: 1) Back -> 2) Tail(-tailTuck, 0) -> 3) Body/Face(+offX, +offY) -> 4) Ledger(전경·계산대 밀착)
  const cx = Math.floor((canvas.width - 96 * scale) / 2);
  const cy = Math.floor((canvas.height - 96 * scale) / 2);
  if (backImg) ctx.drawImage(backImg, 0, 0, canvas.width, canvas.height);
  if (tailImg) ctx.drawImage(tailImg, cx - tailTuck * scale, cy, tailImg.width * scale, tailImg.height * scale);
  if (portraitImg) {
    ctx.drawImage(
      portraitImg,
      cx + offX * scale,
      cy + offY * scale,
      portraitImg.width * scale,
      portraitImg.height * scale,
    );
  }
  if (ledgerImg) ctx.drawImage(ledgerImg, cx, cy + ledgerBottomPad, ledgerImg.width * scale, ledgerImg.height * scale);

  if ($('#simBuyerShowCounter')?.checked) {
    const counterY = cy + 96 * scale;
    ctx.save();
    ctx.strokeStyle = 'rgba(71, 244, 233, 0.8)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(0, counterY + 0.5);
    ctx.lineTo(canvas.width, counterY + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  // Light BG 듀얼 투명 경계 검수 캔버스 (배경 제외, 동일 Z-순서 및 계산대 접지 정렬)
  const lightCanvas = $('#simBuyerCanvasLight');
  if (lightCanvas) {
    const lctx = lightCanvas.getContext('2d');
    lctx.imageSmoothingEnabled = false;
    lctx.clearRect(0, 0, lightCanvas.width, lightCanvas.height);
    const lx = Math.floor((lightCanvas.width - 96 * scale) / 2);
    const ly = Math.floor((lightCanvas.height - 96 * scale) / 2);
    if (tailImg) lctx.drawImage(tailImg, lx - tailTuck * scale, ly, tailImg.width * scale, tailImg.height * scale);
    if (portraitImg) {
      lctx.drawImage(
        portraitImg,
        lx + offX * scale,
        ly + offY * scale,
        portraitImg.width * scale,
        portraitImg.height * scale,
      );
    }
    if (ledgerImg) lctx.drawImage(ledgerImg, lx, ly + ledgerBottomPad, ledgerImg.width * scale, ledgerImg.height * scale);
  }

  const readout = $('#simBuyerReadout');
  if (readout) {
    const zTxt = (pack.zOrder ?? ['back', 'tail', 'body', 'ledger']).join(' -> ');
    readout.textContent = `pack=${pack.pack} | zOrder: ${zTxt} | bodyOffset=(+${offX},+${offY}) tailTuck=-${tailTuck} | portrait=${portraitId || 'none'} tail=${tailId || 'none'} ledger=${ledgerId || 'none'}`;
  }
}

// =========================================================================
// STAGE, SKY & CONSTELLATION COMPOSER
// =========================================================================
function formatStageHour(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  const pad = (n) => String(n).padStart(2, '0');
  let period = '심야';
  if (h >= 5 && h < 7.5) period = '새벽';
  else if (h >= 7.5 && h < 11) period = '아침';
  else if (h >= 11 && h < 16.5) period = '낮';
  else if (h >= 16.5 && h < 19.5) period = '노을';
  else if (h >= 19.5 && h < 23) period = '밤';
  return `${pad(hh)}:${pad(mm)} · ${period}`;
}

function formatFacingDeg(deg) {
  const d = ((Math.round(deg) % 360) + 360) % 360;
  const dirs = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  const idx = Math.round(d / 45) % 8;
  return `${dirs[idx]} ${d}°`;
}

function formatMoonPhase(cycle) {
  const c = ((cycle % 1) + 1) % 1;
  const pct = Math.round(lunarIllumination(c) * 100);
  let label = '초승달';
  if (c < 0.06 || c >= 0.94) label = '신월';
  else if (c < 0.2) label = '초승달';
  else if (c < 0.3) label = '상현달';
  else if (c < 0.44) label = '차는 달';
  else if (c < 0.56) label = '보름달';
  else if (c < 0.7) label = '기는 달';
  else if (c < 0.8) label = '하현달';
  else label = '그믐달';
  return `${label} ${pct}%`;
}

function syncStageLabels() {
  const st = app.stage;
  if ($('#stageHourLabel')) $('#stageHourLabel').textContent = formatStageHour(st.hour);
  if ($('#stageHourSlider')) $('#stageHourSlider').value = String(Math.round(st.hour * 10) / 10);
  if ($('#stageFacingLabel')) $('#stageFacingLabel').textContent = formatFacingDeg(st.facingDeg);
  if ($('#stageFacingSlider')) $('#stageFacingSlider').value = String(Math.round(st.facingDeg));
  if ($('#stageMoonLabel')) $('#stageMoonLabel').textContent = formatMoonPhase(st.lunarCycle);
  if ($('#stageMoonSlider')) $('#stageMoonSlider').value = st.lunarCycle.toFixed(2);
  if ($('#stageParallaxLabel')) $('#stageParallaxLabel').textContent = `${Math.round(st.parallax.x)}px`;
  if ($('#stageUnlockedLabel')) $('#stageUnlockedLabel').textContent = `${st.unlockedZones}구역 + 1잠금`;
  if ($('#stageUnlockedZones')) $('#stageUnlockedZones').value = String(st.unlockedZones);
  if ($('#stageScrollLabel')) $('#stageScrollLabel').textContent = `${Math.round(st.scrollX)} / ${Math.round(st.maxScroll)}px`;
  const scSlider = $('#stageScrollSlider');
  if (scSlider) {
    scSlider.max = String(Math.round(st.maxScroll));
    scSlider.value = String(Math.round(Math.min(st.scrollX, st.maxScroll)));
    scSlider.disabled = st.maxScroll <= 0.5;
  }
  const vpVal = `${st.viewW}x${st.viewH}`;
  $$('#stageWidthPresets [data-vp]').forEach((b) =>
    b.classList.toggle('active', b.dataset.vp === vpVal),
  );
  $('#stageSimStage')?.classList.toggle('wide-mode', st.viewW >= 540);
  $$('#stageFacingPresets [data-facing]').forEach((b) =>
    b.classList.toggle('active', Math.abs(Number(b.dataset.facing) - st.facingDeg) < 1),
  );
  $$('#stageTimePresets [data-hour]').forEach((b) =>
    b.classList.toggle('active', Math.abs(Number(b.dataset.hour) - st.hour) < 0.25),
  );
}

function populateStageSim() {
  const stageCfg = app.state?.simulator?.stage;
  const st = app.stage;
  if (!stageCfg || st.initialized) return;
  st.initialized = true;

  st.zoneId = stageCfg.zones[0]?.id || 'alley';
  st.cityId = stageCfg.cities[0]?.id || 'seoul';
  st.crowAssetId = stageCfg.assets.defaultCrowAssetId || '';
  st.lunarCycle = lunarCycleAt(Date.now() / 1000);

  $('#stageZone').innerHTML = stageCfg.zones
    .map((z) => `<option value="${z.id}">${z.name} (${z.id})</option>`)
    .join('');
  $('#stageCity').innerHTML = stageCfg.cities
    .map((c) => `<option value="${c.id}">${c.name} (${c.lat.toFixed(1)}°, ${c.lon.toFixed(1)}°)</option>`)
    .join('');
  const crowLooks = app.state.simulator.crowLooks ?? [];
  $('#stageCrowForm').innerHTML = `<option value="">(까마귀 숨김)</option>` + crowLooks
    .map((l) => `<option value="${l.frames?.[0]?.assetId || ''}" ${l.frames?.[0]?.assetId === st.crowAssetId ? 'selected' : ''}>${l.label || l.look}</option>`)
    .join('');

  $('#stageMonth').value = String(st.month);
  syncStageLabels();

  $('#stageHourSlider').addEventListener('input', (e) => {
    st.hour = Number(e.target.value);
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#stageTimePresets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hour]');
    if (!btn) return;
    st.hour = Number(btn.dataset.hour);
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#btnStagePlayTime').addEventListener('click', () => {
    st.playingTime = !st.playingTime;
    $('#btnStagePlayTime').textContent = st.playingTime ? '⏸ 시간 흐름 정지' : '▶ 시간 흐름 재생';
    $('#btnStagePlayTime').classList.toggle('btn-warn', st.playingTime);
    $('#btnStagePlayTime').classList.toggle('btn-accent', !st.playingTime);
  });
  $('#stageTimeSpeed').addEventListener('change', (e) => { st.timeSpeed = Number(e.target.value) || 1.6; });
  $('#btnStageNowTime').addEventListener('click', () => {
    const now = new Date();
    st.hour = now.getHours() + now.getMinutes() / 60;
    st.month = now.getMonth() + 1;
    st.day = now.getDate();
    $('#stageMonth').value = String(st.month);
    syncStageLabels();
    renderStageSimFrame(true);
  });

  $('#stageCity').addEventListener('change', (e) => { st.cityId = e.target.value; st.pinnedConstellationId = ''; renderStageSimFrame(true); });
  $('#stageMonth').addEventListener('change', (e) => { st.month = Number(e.target.value); st.pinnedConstellationId = ''; renderStageSimFrame(true); });
  $('#stageFacingSlider').addEventListener('input', (e) => {
    st.facingDeg = Number(e.target.value);
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#stageFacingPresets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-facing]');
    if (!btn) return;
    st.facingDeg = Number(btn.dataset.facing);
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#stageMoonSlider').addEventListener('input', (e) => {
    st.lunarCycle = Number(e.target.value);
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#btnStageRealMoon').addEventListener('click', () => {
    st.lunarCycle = lunarCycleAt(Date.now() / 1000);
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#stageConstGuide').addEventListener('change', (e) => { st.showConstellationGuide = e.target.checked; renderStageSimFrame(true); });
  $('#stageAllLabels').addEventListener('change', (e) => { st.showAllLabels = e.target.checked; renderStageSimFrame(true); });

  $('#stageZone').addEventListener('change', (e) => { st.zoneId = e.target.value; renderStageSimFrame(true); });
  $('#stageWeather').addEventListener('change', (e) => { st.weather = e.target.value; renderStageSimFrame(true); });
  $('#stageSkyEvent').addEventListener('change', (e) => { st.skyEvent = e.target.value; renderStageSimFrame(true); });
  $('#stageDecorTier').addEventListener('change', (e) => { st.decorTier = e.target.value; renderStageSimFrame(true); });
  $('#stageCrowForm').addEventListener('change', (e) => { st.crowAssetId = e.target.value; renderStageSimFrame(true); });
  $('#stageCatPose').addEventListener('change', (e) => { st.catPose = e.target.value; renderStageSimFrame(true); });

  const applyViewportPreset = (vpStr) => {
    const [w, h] = String(vpStr).split('x').map(Number);
    st.viewW = w || 180;
    st.viewH = h || 520;
    if (st.zoomMode === 'fit') {
      st.scale = st.viewW > 540 ? 1 : 2;
    }
    if ($('#stageViewportSize')) $('#stageViewportSize').value = `${st.viewW}x${st.viewH}`;
    syncStageLabels();
    renderStageSimFrame(true);
  };
  $('#stageViewportSize').addEventListener('change', (e) => applyViewportPreset(e.target.value));
  $('#stageWidthPresets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vp]');
    if (!btn) return;
    applyViewportPreset(btn.dataset.vp);
  });

  const unlockedEl = $('#stageUnlockedZones');
  if (unlockedEl) {
    unlockedEl.max = String(Math.max(1, stageCfg.zones.length));
    unlockedEl.value = String(Math.min(st.unlockedZones, stageCfg.zones.length));
    unlockedEl.addEventListener('input', (e) => {
      st.unlockedZones = Number(e.target.value) || 1;
      syncStageLabels();
      renderStageSimFrame(true);
    });
  }
  $('#stageScrollSlider')?.addEventListener('input', (e) => {
    st.scrollX = Number(e.target.value) || 0;
    syncStageLabels();
    renderStageSimFrame(true);
  });
  $('#stageScrollPresets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-scroll]');
    if (!btn) return;
    const mode = btn.dataset.scroll;
    if (mode === '0') st.scrollX = 0;
    else if (mode === 'mid') st.scrollX = Math.round(st.maxScroll * 0.5);
    else if (mode === 'max') st.scrollX = Math.round(st.maxScroll);
    syncStageLabels();
    renderStageSimFrame(true);
  });

  $('#stageZoomGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-stage-zoom]');
    if (!btn) return;
    st.zoomMode = btn.dataset.stageZoom;
    st.scale = st.zoomMode === '1' ? 1 : (st.zoomMode === '2' ? 2 : (st.viewW > 540 ? 1 : 2));
    $$('#stageZoomGroup [data-stage-zoom]').forEach((b) => b.classList.toggle('active', b === btn));
    $('#simStageCanvas')?.classList.toggle('fit', st.zoomMode === 'fit');
    renderStageSimFrame(true);
  });

  $('#stageMouseParallax').addEventListener('change', (e) => {
    st.mouseParallax = e.target.checked;
    if (!st.mouseParallax) {
      st.targetParallax.x = Number($('#stageParallaxSlider').value);
      st.targetParallax.y = 0;
    }
  });
  $('#stageParallaxSlider').addEventListener('input', (e) => {
    st.mouseParallax = false;
    $('#stageMouseParallax').checked = false;
    const v = Number(e.target.value);
    st.parallax.x = v;
    st.targetParallax.x = v;
    st.parallax.y = 0;
    st.targetParallax.y = 0;
    syncStageLabels();
    renderStageSimFrame(true);
  });

  const bindLayer = (sel, key) => {
    $(sel)?.addEventListener('change', (e) => { st.layers[key] = e.target.checked; renderStageSimFrame(true); });
  };
  bindLayer('#stageLayerSkyShader', 'skyShader');
  bindLayer('#stageLayerConstellations', 'constellations');
  bindLayer('#stageLayerSkylines', 'skylines');
  bindLayer('#stageLayerRoofBack', 'roofBack');
  bindLayer('#stageLayerRoofFront', 'roofFront');
  bindLayer('#stageLayerWorldInfra', 'worldInfra');
  bindLayer('#stageLayerForeground', 'foreground');
  bindLayer('#stageLayerLight', 'stageLight');
  $('#stageLayoutGuides').addEventListener('change', (e) => { st.showLayoutGuides = e.target.checked; renderStageSimFrame(true); });

  const canvas = $('#simStageCanvas');
  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    st.hoverPt = { x: nx * st.viewW, y: ny * st.viewH };
    if (st.mouseParallax) {
      const maxPx = stageCfg.sky.parallaxPx ?? 8;
      st.targetParallax.x = -(nx * 2 - 1) * maxPx * 1.2;
      st.targetParallax.y = -(ny * 2 - 1) * maxPx * 0.45;
    }
  });
  canvas.addEventListener('mouseleave', () => {
    st.hoverPt = null;
    if (st.mouseParallax) {
      st.targetParallax.x = 0;
      st.targetParallax.y = 0;
    }
  });
  canvas.addEventListener('click', () => {
    if (!st.hoverPt) return;
    const list = app.stageCompositor.getLastConstellations();
    const shiftX = Math.round(st.parallax.x * 0.14);
    const shiftY = Math.round(st.parallax.y * 0.14);
    let best = '';
    let bestD = 24;
    for (const c of list) {
      for (const p of c.points) {
        const d = Math.hypot(st.hoverPt.x - (p.x + shiftX), st.hoverPt.y - (p.y + shiftY));
        if (d < bestD) { bestD = d; best = c.id; }
      }
    }
    st.pinnedConstellationId = best && st.pinnedConstellationId !== best ? best : '';
    renderStageSimFrame(true);
  });

  $('#stageConstellationChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-const-id]');
    if (!btn) return;
    const cid = btn.dataset.constId;
    st.pinnedConstellationId = st.pinnedConstellationId === cid ? '' : cid;
    renderStageSimFrame(true);
  });
  $('#stageConstellationChips').addEventListener('mouseover', (e) => {
    const btn = e.target.closest('[data-const-id]');
    st.hoveredChipId = btn ? btn.dataset.constId : '';
  });
  $('#stageConstellationChips').addEventListener('mouseleave', () => {
    st.hoveredChipId = '';
  });

  $('#stageUsedAssets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump-slot]');
    if (!btn) return;
    const sid = btn.dataset.jumpSlot;
    const slot = app.state?.slots.find((s) => s.id === sid || s.assetIds.includes(sid));
    if (!slot) return;
    app.selectedSlotId = slot.id;
    app.category = slot.category;
    app.statusFilter = 'all';
    app.frameIdx = 0;
    app._zoomTouched = false;
    switchView('catalog');
    renderSidebar();
    renderCatalog();
    renderInspector();
  });
}

async function ensureStageImages(stageCfg) {
  const st = app.stage;
  const zone = stageCfg.zones.find((z) => z.id === st.zoneId) ?? stageCfg.zones[0];
  const defaultBuyer = app.state.simulator.buyerPacks.find((b) => b.pack === (stageCfg.assets.defaultBuyerPack || 'cat')) ?? app.state.simulator.buyerPacks[0];
  const catSideId = defaultBuyer?.sides?.find((f) => f.tag === st.catPose)?.assetId || defaultBuyer?.sides?.[0]?.assetId || '';
  const helperId = stageCfg.assets.helperCoats?.[0] || stageCfg.assets.helper || '';
  const isWide = st.viewW > (stageCfg.panorama?.bayWidth ?? 180) + 0.5 || st.scrollX > 0.5;

  const spec = {
    roofBack: zone?.roofBackAssetId || '',
    roofFront: zone?.roofFrontAssetId || '',
    ground: stageCfg.assets.ground || '',
    polePiece: stageCfg.assets.polePiece || '',
    poleTop: stageCfg.assets.poleTop || '',
    poleBase: stageCfg.assets.poleBase || '',
    nest: stageCfg.assets.nest || '',
    crow: st.crowAssetId || '',
    catSide: catSideId,
    helper: helperId,
    frontierBack: isWide ? (stageCfg.assets.frontierBack || '') : '',
    frontierFront: isWide ? (stageCfg.assets.frontierFront || '') : '',
    frontierBeacon: isWide ? (stageCfg.assets.frontierBeacon || '') : '',
  };
  const key = `${app.cacheBust}|${isWide ? 'wide' : 'compact'}|${Object.values(spec).join(',')}`;
  if (st.assetsKey === key) return spec;
  st.assetsKey = key;

  const baseEntries = await Promise.all(
    Object.entries(spec).map(async ([k, aid]) => [k, aid ? await loadAssetImage(aid, 'live') : null]),
  );
  if (st.assetsKey !== key) return spec;
  const imgs = {};
  for (const [k, img] of baseEntries) imgs[k] = img;

  if (isWide) {
    const roofBackEntries = await Promise.all(
      stageCfg.zones.map(async (z) => [z.id, z.roofBackAssetId ? await loadAssetImage(z.roofBackAssetId, 'live') : null]),
    );
    const roofFrontEntries = await Promise.all(
      stageCfg.zones.map(async (z) => [z.id, z.roofFrontAssetId ? await loadAssetImage(z.roofFrontAssetId, 'live') : null]),
    );
    const infraIds = [...new Set((stageCfg.worldInfra ?? []).map((r) => r.assetId).filter(Boolean))];
    const seamIds = [...new Set((stageCfg.worldInfra ?? []).map((r) => r.seamAsset).filter(Boolean))];
    const infraEntries = await Promise.all(infraIds.map(async (aid) => [aid, await loadAssetImage(aid, 'live')]));
    const seamEntries = await Promise.all(seamIds.map(async (aid) => [aid, await loadAssetImage(aid, 'live')]));
    if (st.assetsKey !== key) return spec;
    imgs.roofBacks = Object.fromEntries(roofBackEntries);
    imgs.roofFronts = Object.fromEntries(roofFrontEntries);
    imgs.infras = Object.fromEntries(infraEntries);
    imgs.seams = Object.fromEntries(seamEntries);
  }
  st.imgs = imgs;
  return spec;
}

async function renderStageSimFrame(forceImmediate = false) {
  if (!app.state?.simulator?.stage || app.view !== 'stage-sim') return;
  const stageCfg = app.state.simulator.stage;
  const st = app.stage;
  const canvas = $('#simStageCanvas');
  if (!canvas) return;

  const spec = await ensureStageImages(stageCfg);
  const res = app.stageCompositor.render(canvas, stageCfg, {
    hour: st.hour,
    zoneId: st.zoneId,
    weather: st.weather,
    skyEvent: st.skyEvent,
    cityId: st.cityId,
    year: st.year,
    month: st.month,
    day: st.day,
    facingDeg: st.facingDeg,
    lunarCycle: st.lunarCycle,
    showConstellationGuide: st.showConstellationGuide,
    showAllLabels: st.showAllLabels,
    decorTier: st.decorTier,
    viewW: st.viewW,
    viewH: st.viewH,
    scale: st.scale,
    unlockedZones: st.unlockedZones,
    scrollX: st.scrollX,
    parallax: st.parallax,
    hoverPt: st.hoverPt,
    hoveredChipId: st.hoveredChipId,
    pinnedConstellationId: st.pinnedConstellationId,
    showLayoutGuides: st.showLayoutGuides,
    animTime: st.animTime,
    layers: st.layers,
  }, st.imgs);

  if (!res) return;

  if (res.panorama) {
    const newMax = Math.round(res.panorama.maxScroll || 0);
    const newScroll = Math.round(res.panorama.scrollX || 0);
    if (st.maxScroll !== newMax || Math.abs(st.scrollX - newScroll) > 0.5) {
      st.maxScroll = newMax;
      st.scrollX = newScroll;
      syncStageLabels();
    }
  }

  if ($('#stagePreviewBadge')) {
    const panTag = res.panorama && !res.panorama.isCompact ? ` · ${res.panorama.bays.length}베이 FOV ${res.fovDeg}°` : '';
    $('#stagePreviewBadge').textContent = `${res.zone.name} · ${st.viewW}×${st.viewH} (${st.scale}x)${panTag} · ${formatStageHour(st.hour)}`;
  }

  const constKey = `${st.pinnedConstellationId}|${res.constellations.map((c) => c.id).join(',')}`;
  if (forceImmediate || st.lastConstKey !== constKey) {
    st.lastConstKey = constKey;
    const chipsBox = $('#stageConstellationChips');
    if (chipsBox) {
      if (!res.constellations.length) {
        chipsBox.innerHTML = `<span class="muted" style="font-size:11px">현재 방위·시각에 지평선 위로 뜬 카탈로그 별자리가 없습니다(방위각이나 계절 월을 돌려 보세요).</span>`;
      } else {
        chipsBox.innerHTML = res.constellations
          .map((c) => {
            const cls = `${c.id === 'corvus' ? 'corvus ' : ''}${st.pinnedConstellationId === c.id ? 'active' : ''}`;
            const starIcon = c.id === 'corvus' ? '★ ' : '✦ ';
            return `<button type="button" class="chip ${cls}" data-const-id="${c.id}">${starIcon}${c.name} (${Math.round(c.meanAlt)}°)</button>`;
          })
          .join('');
      }
    }
  }

  const panModeKey = res.panorama && !res.panorama.isCompact ? `wide:${res.panorama.bays.map((b) => b.zoneId || b.kind).join(',')}` : 'compact';
  const zoneAssetsKey = `${res.zone.id}|${panModeKey}|${spec.roofBack}|${spec.roofFront}|${spec.crow}|${spec.catSide}`;
  if (forceImmediate || st.lastZoneAssetsKey !== zoneAssetsKey) {
    st.lastZoneAssetsKey = zoneAssetsKey;
    const usedBox = $('#stageUsedAssets');
    if (usedBox) {
      const pairs = [
        ['지붕 Back', spec.roofBack],
        ['지붕 Front', spec.roofFront],
        ['땅', spec.ground],
        ['전봇대 기둥', spec.polePiece],
        ['전봇대 꼭대기', spec.poleTop],
        ['둥지', spec.nest],
        ['까마귀', spec.crow],
        ['상인 미니', spec.catSide],
        ['조수', spec.helper],
      ];
      if (res.panorama && !res.panorama.isCompact) {
        const infraByZone = new Map((stageCfg.worldInfra ?? []).map((r) => [r.zoneId, r]));
        for (const bay of res.panorama.bays.slice(1)) {
          if (bay.unlocked) {
            const inf = infraByZone.get(bay.zoneId);
            if (inf?.assetId) pairs.push([`타워(${bay.zoneId})`, inf.assetId]);
          } else if (spec.frontierBeacon) {
            pairs.push(['잠금 비콘', spec.frontierBeacon]);
            break;
          }
        }
      }
      usedBox.innerHTML = pairs
        .filter(([, aid]) => Boolean(aid))
        .map(([label, aid]) => `<button type="button" class="chip asset-jump" data-jump-slot="${aid}" title="클릭해 카탈로그에서 교체·검수">${label}: ${aid}</button>`)
        .join('');
    }
  }

  const readout = $('#stageSimReadout');
  if (readout) {
    const city = stageCfg.cities.find((c) => c.id === st.cityId);
    const starsPct = Math.round(res.starsRate * 100);
    const moonTxt = res.moonVis ? `${formatMoonPhase(st.lunarCycle)}` : '달 숨김(주간/우천)';
    const panTxt = res.panorama && !res.panorama.isCompact
      ? ` | 파노라마 ${res.panorama.unlockedVisible}해금+${res.panorama.lockedVisible}잠금 · 스크롤 ${Math.round(res.panorama.scrollX)}/${Math.round(res.panorama.maxScroll)}px · FOV ${res.fovDeg}°`
      : '';
    readout.textContent =
      `zone=${res.zone.id} | ${st.month}월 ${formatStageHour(st.hour)} | ${city?.name || st.cityId} ${formatFacingDeg(st.facingDeg)} | ` +
      `별 가시도 ${starsPct}% · ${moonTxt} · 별자리 ${res.constellations.length}개 · 시차 (${st.parallax.x.toFixed(1)}, ${st.parallax.y.toFixed(1)})${panTxt}`;
  }
}

function startStageLoop() {
  const st = app.stage;
  if (st.rafId) return;
  st.lastRafMs = performance.now();
  st.lastDrawMs = 0;
  const tick = (now) => {
    if (app.view !== 'stage-sim') {
      st.rafId = 0;
      return;
    }
    const dt = Math.min(0.1, Math.max(0, (now - st.lastRafMs) / 1000));
    st.lastRafMs = now;
    st.animTime += dt;
    if (st.playingTime) {
      st.hour = (st.hour + dt * st.timeSpeed) % 24;
      syncStageLabels();
    }
    if (st.mouseParallax) {
      const k = Math.min(1, dt * 6.5);
      st.parallax.x += (st.targetParallax.x - st.parallax.x) * k;
      st.parallax.y += (st.targetParallax.y - st.parallax.y) * k;
      if ($('#stageParallaxLabel')) $('#stageParallaxLabel').textContent = `${Math.round(st.parallax.x)}px`;
    }
    const minStepMs = (app.stageCompositor.isConstellationAnimating() || st.hoverPt || st.hoveredChipId) ? 16 : 50;
    if (now - st.lastDrawMs >= minStepMs) { // 별자리 호버/드로잉 중에는 60Hz, 평상시는 20Hz 저전력 주기
      st.lastDrawMs = now;
      renderStageSimFrame(false);
    }
    st.rafId = requestAnimationFrame(tick);
  };
  st.rafId = requestAnimationFrame(tick);
}

function stopStageLoop() {
  if (app.stage.rafId) {
    cancelAnimationFrame(app.stage.rafId);
    app.stage.rafId = 0;
  }
}

function switchView(viewName) {
  app.view = viewName;
  $$('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.view === viewName));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${viewName}`));
  $('#catalogSidebarControls').classList.toggle('hidden', viewName !== 'catalog');
  if (viewName === 'stage-sim') {
    populateStageSim();
    renderStageSimFrame(true);
    startStageLoop();
  } else {
    stopStageLoop();
  }
  if (viewName === 'wear-sim') drawCrowWearSim();
  if (viewName === 'buyer-sim') drawBuyerSim();
  if (viewName === 'sound') showSoundView();
  else soundModule?.onHideSound();
}

// 사운드 미리듣기는 로컬 서버(오디오 API)에서만 동작한다. 모듈은 처음 열 때만 불러 온다(정적 공개판에는 포함되지 않는다)
let soundModule = null;
async function showSoundView() {
  if (app.staticMode) {
    $('#sndDetail').innerHTML = '<div class="empty-inspector"><div class="empty-icon">🔇</div><h3>로컬 Art Studio 전용</h3><p>사운드 미리듣기는 PC 의 art-studio.cmd(또는 npm run art-studio -- serve)에서 동작합니다.</p></div>';
    return;
  }
  try {
    if (!soundModule) {
      soundModule = await import('./sound-preview.js');
      soundModule.initSoundPreview({ $, $$, api, toast });
    }
    soundModule.onShowSound();
  } catch (e) {
    toast(`사운드 미리듣기를 여는 데 실패했습니다: ${e.message}`, 'error');
  }
}

let remoteInitialized = false;
function populateRemote() {
  if (!app.state || remoteInitialized) return;
  remoteInitialized = true;

  const fire = async (cmd, args = {}) => {
    if (app.staticMode) {
      toast('인게임 리모컨은 로컬 PC에서 게임(play.cmd)과 함께 art-studio.cmd를 실행할 때 동작합니다.', 'info');
      $('#remoteLog').textContent = JSON.stringify({ mode: 'static-live', info: '로컬 PC에서 npm run art-studio -- serve crow-hoard 실행 시 실시간 게임 제어 가능', cmd, args }, null, 2);
      return;
    }
    try {
      const res = await api('./api/remote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cmd, args }),
      });
      $('#remoteLog').textContent = JSON.stringify(res, null, 2);
      if (cmd === 'screenshot' && res.ok) {
        $('#remoteShotFrame').innerHTML = `<img src="./api/remote/screenshot?v=${Date.now()}" />`;
      }
      toast(res.ok ? `명령 실행 완료: ${cmd}` : (res.error || '실패'), res.ok ? 'success' : 'error');
      refreshState();
    } catch (e) { toast(e.message, 'error'); }
  };

  $('#remoteBuyers').innerHTML = app.state.simulator.buyerPacks
    .map((b) => `<button class="btn btn-sm btn-ghost" data-rbuyer="${b.pack}">${b.pack}</button>`).join('');
  $$('[data-rbuyer]').forEach((b) => b.addEventListener('click', () => fire('preview.haggle', { buyer: b.dataset.rbuyer })));

  const evos = app.state.slots.filter((s) => s.format === 'evolution_set');
  $('#remoteEvos').innerHTML = evos
    .map((s) => `<button class="btn btn-sm btn-ghost" data-revo="${s.evolutionId}">${s.evolutionId}</button>`).join('');
  $$('[data-revo]').forEach((b) => b.addEventListener('click', () => fire('preview.evolution', { form: b.dataset.revo })));

  const trays = app.state.slots.filter((s) => s.format === 'sheet_2row' && s.mbti);
  $('#remoteTrays').innerHTML = trays
    .map((s) => `<button class="btn btn-sm btn-ghost" data-rmbti="${s.mbti}" data-rstage="${s.stage}">${s.mbti.toUpperCase()} ${s.stage}막</button>`).join('');
  $$('[data-rmbti]').forEach((b) =>
    b.addEventListener('click', () => fire('preview.tray', { mbti: b.dataset.rmbti, stage: Number(b.dataset.rstage) })),
  );

  $('#btnRemoteShot').addEventListener('click', () => fire('screenshot'));
  $('#btnRemoteReloadAll').addEventListener('click', () => fire('reload_assets', { assets: app.state.slots.flatMap((s) => s.assetIds) }));
  $('#btnRemoteReset').addEventListener('click', () => fire('preview.reset'));
}

async function exportStaticKit(scope) {
  let selected = app.state.slots;
  if (scope === 'todo') {
    selected = selected.filter((s) => ['todo', 'wip', 'review'].includes(s.state.status));
    if (!selected.length) selected = app.state.slots.filter((s) => Boolean(app.liveUploadedFiles[s.id]));
  } else if (scope === 'selected') {
    selected = selected.filter((s) => app.checkedIds.has(s.id));
  }
  if (!selected.length) {
    toast('내보낼 슬롯이 없습니다. 먼저 교체필요 지정 또는 체크박스로 슬롯을 선택하세요.', 'error');
    return;
  }

  toast(`Art Kit ZIP(${selected.length}슬롯)을 브라우저에서 패키징 중...`, 'info');
  const entries = [];
  for (const slot of selected) {
    const uploaded = app.liveUploadedFiles[slot.id];
    if (uploaded) {
      entries.push({ name: `work/${slot.category}/${uploaded.name}`, data: uploaded.bytes });
    } else if (app.staticEncrypted) {
      try {
        const plain = await fetchDecryptedBytes(`./templates/${encodeURIComponent(slot.id)}.enc`);
        entries.push({ name: `work/${slot.category}/${slot.id}.aseprite`, data: plain });
      } catch {}
    } else {
      const r = await fetch(`./templates/${encodeURIComponent(slot.id)}.aseprite`);
      if (r.ok) {
        entries.push({ name: `work/${slot.category}/${slot.id}.aseprite`, data: new Uint8Array(await r.arrayBuffer()) });
      }
    }
  }
  if (app.staticEncrypted) {
    try {
      const pal = await fetchDecryptedBytes('./palette.enc');
      entries.push({ name: 'palette.gpl', data: pal });
    } catch {}
  } else {
    const palRes = await fetch('./palette.gpl');
    if (palRes.ok) entries.push({ name: 'palette.gpl', data: new Uint8Array(await palRes.arrayBuffer()) });
  }
  entries.push({
    name: 'kit-manifest.json',
    data: JSON.stringify({
      version: 1,
      slug: app.state.slug,
      exportedAt: new Date().toISOString(),
      slots: selected.map((s) => ({ id: s.id, label: s.label, status: s.state.status, note: s.state.note })),
    }, null, 2),
  });

  const blob = encodeZipBrowser(entries);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${app.state.slug}-art-kit.zip`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Art Kit ZIP 다운로드 완료 (${selected.length}슬롯)!`, 'success');
}

function startSse() {
  if (app.sse) { app.sse.close(); app.sse = null; }
  let disconnectedToastShown = false;
  const es = new EventSource('./api/events');
  app.sse = es;
  es.onopen = () => {
    if (disconnectedToastShown) {
      disconnectedToastShown = false;
      bustCache();
      toast('Art Studio 로컬 서버에 다시 연결되었습니다.', 'success');
      refreshState();
    }
  };
  es.onerror = () => {
    if (!disconnectedToastShown) {
      disconnectedToastShown = true;
      toast('⚠️ Art Studio 로컬 서버 연결이 끊어졌습니다. art-studio.cmd 를 실행해 주세요.', 'error');
    }
  };
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'slot_compiled') {
        bustCache();
        if (msg.ok) toast(`💾 ${msg.slotId}.aseprite 저장 감지 → 규격 통과${msg.applied ? ' → 게임 실기 반영!' : ''}`, 'success');
        else toast(`🚫 ${msg.slotId}.aseprite 규격 차단: ${msg.report?.rejects?.[0]?.message ?? ''}`, 'error');
        refreshState();
      } else if (msg.type === 'slot_updated' || msg.type === 'batch_updated' || msg.type === 'kit_imported') {
        bustCache();
        refreshState();
      }
    } catch {}
  };
}

function initEvents() {
  // Password Gate submit & Logout
  $('#authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('#authPasswordInput').value;
    const errEl = $('#authError');
    const btn = $('#authSubmitBtn');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = '검증 중...';
    try {
      if (app.staticMode && app.staticEncrypted) {
        const remember = Boolean($('#authRemember')?.checked);
        await unlockStaticEncrypted(pw, remember);
        hideAuthGate();
        renderAll();
        toast('암호화 잠금이 해제되었습니다!', 'success');
      } else {
        const res = await fetch('./api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: pw }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '비밀번호가 올바르지 않습니다');
        hideAuthGate();
        app.state = await api('./api/state');
        renderAll();
        startSse();
        toast('인증되었습니다!', 'success');
      }
    } catch {
      errEl.textContent = '비밀번호가 올바르지 않습니다. 다시 확인해 주세요.';
      errEl.classList.remove('hidden');
      $('#authPasswordInput').select();
    } finally {
      btn.disabled = false;
      btn.textContent = '🔓 잠금 해제';
    }
  });
  $('#btnLogout')?.addEventListener('click', () => doLogout());

  $$('.mode-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      app.mode = btn.dataset.mode;
      $$('.mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (app.mode === 'review') app.statusFilter = 'review';
      else if (app.mode === 'artist') app.statusFilter = 'todo';
      else app.statusFilter = 'all';
      renderSidebar();
      renderCatalog();
    }),
  );

  $$('.nav-tab').forEach((btn) =>
    btn.addEventListener('click', () => switchView(btn.dataset.view)),
  );

  $('#searchInput').addEventListener('input', (e) => { app.search = e.target.value; renderCatalog(); });
  $('#statusChips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-status]');
    if (!chip) return;
    app.statusFilter = chip.dataset.status;
    renderSidebar();
    renderCatalog();
  });
  $('#categoryList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-cat]');
    if (!item) return;
    app.category = item.dataset.cat;
    renderSidebar();
    renderCatalog();
  });

  $('#slotGrid').addEventListener('click', (e) => {
    const chk = e.target.closest('[data-check]');
    if (chk) {
      e.stopPropagation();
      if (chk.checked) app.checkedIds.add(chk.dataset.check);
      else app.checkedIds.delete(chk.dataset.check);
      return;
    }
    const card = e.target.closest('[data-slot]');
    if (!card) return;
    app.selectedSlotId = card.dataset.slot;
    app.frameIdx = 0;
    app.activeAssetIdx = 0;
    app._zoomTouched = false;
    renderCatalog();
    renderInspector();
  });

  $('#btnSelectVisible').addEventListener('click', () => {
    const vis = getFilteredSlots();
    const allChecked = vis.every((s) => app.checkedIds.has(s.id));
    for (const s of vis) {
      if (allChecked) app.checkedIds.delete(s.id);
      else app.checkedIds.add(s.id);
    }
    renderCatalog();
  });

  const batchStatus = async (status) => {
    const ids = [...app.checkedIds];
    if (!ids.length) return toast('먼저 체크박스로 슬롯을 선택하세요', 'error');
    if (app.staticMode) {
      for (const id of ids) updateStaticSlot(id, { status, artistLocked: status === 'approved' });
      app.checkedIds.clear();
      toast(`${ids.length}개 슬롯을 '${STATUS_META[status].label}'(으)로 변경했습니다.`, 'success');
      renderAll();
      return;
    }
    const res = await api('./api/batch/status', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slotIds: ids, status }),
    });
    app.checkedIds.clear();
    toast(`${res.changed}개 슬롯을 '${STATUS_META[status].label}'(으)로 변경했습니다.`, 'success');
    await refreshState();
  };
  $('#btnBatchTodo').addEventListener('click', () => batchStatus('todo'));
  $('#btnBatchKeep').addEventListener('click', () => batchStatus('keep'));

  $('#btnInitTemplates').addEventListener('click', async () => {
    toast('가드레일 .aseprite 템플릿을 일괄 생성 중...', 'info');
    const res = await api('./api/batch/init-templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    toast(`${res.created}개 .aseprite 템플릿 준비 완료!`, 'success');
    await refreshState();
  });

  $('#btnLaunchGame').addEventListener('click', async () => {
    if (app.staticMode) return toast('현재 GitHub Pages 라이브 모드입니다. 게임 실시간 핫리로드는 로컬 PC에서 art-studio.cmd 실행 시 사용 가능합니다.', 'info');
    try {
      await api('./api/game/launch', { method: 'POST' });
      toast('게임을 실행했습니다. 잠시 후 자동으로 연결됩니다.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });
  $('#btnPingGame').addEventListener('click', async () => {
    const res = await api('./api/remote', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd: 'ping' }),
    });
    toast(res.ok ? `게임 연결 확인됨! (${(res.commands || []).length}개 명령 활성)` : res.error, res.ok ? 'success' : 'error');
    refreshState();
  });

  $('#btnSettings').addEventListener('click', () => {
    const s = app.state;
    $('#settingAsePath').value = s.settings?.asepritePath || '';
    $('#settingAutoApply').checked = Boolean(s.settings?.autoApplyOnPass);
    $('#settingAutoAlpha').checked = Boolean(s.settings?.autoFixAlpha);
    $('#settingAutoPalette').checked = Boolean(s.settings?.autoFixPalette);
    $('#paletteCount').textContent = String(s.palette.length);
    $('#paletteSwatches').innerHTML = s.palette
      .map((hex) => `<div class="swatch" style="background:#${hex}" title="#${hex}"></div>`).join('');
    $('#settingsModal').classList.remove('hidden');
  });
  $('#btnSaveSettings').addEventListener('click', async () => {
    if (app.staticMode) {
      $('#settingsModal').classList.add('hidden');
      return toast('라이브 웹 모드에서는 잠금 팔레트 열람 전용입니다.', 'info');
    }
    await api('./api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        asepritePath: $('#settingAsePath').value.trim(),
        autoApplyOnPass: $('#settingAutoApply').checked,
        autoFixAlpha: $('#settingAutoAlpha').checked,
        autoFixPalette: $('#settingAutoPalette').checked,
      }),
    });
    $('#settingsModal').classList.add('hidden');
    toast('설정이 저장되었습니다.', 'success');
    await refreshState();
  });

  $('#btnExportKit').addEventListener('click', () => $('#exportKitModal').classList.remove('hidden'));
  $('#btnConfirmExportKit').addEventListener('click', async () => {
    const scope = document.querySelector('input[name="kitScope"]:checked')?.value || 'todo';
    if (app.staticMode) {
      $('#exportKitModal').classList.add('hidden');
      return exportStaticKit(scope);
    }
    const body = scope === 'todo'
      ? { statuses: ['todo', 'wip'] }
      : scope === 'selected'
        ? { slotIds: [...app.checkedIds] }
        : {};
    try {
      const res = await api('./api/kit/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const nameMatch = cd.match(/filename="([^"]+)"/);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nameMatch ? nameMatch[1] : 'art-kit.zip';
      a.click();
      URL.revokeObjectURL(a.href);
      $('#exportKitModal').classList.add('hidden');
      toast(`Art Kit ZIP 생성 완료! (${res.headers.get('x-kit-slots') || ''}슬롯)`, 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('#btnImportKit').addEventListener('click', () => {
    if (app.staticMode) return toast('라이브 웹에서는 개별 슬롯 드롭존에 .aseprite / .png를 직접 드롭해 검수하세요. ZIP 일괄 반입은 로컬 Art Studio에서 지원합니다.', 'info');
    $('#kitFileInput').click();
  });
  $('#kitFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const res = await api('./api/kit/import', { method: 'POST', body: await file.arrayBuffer() });
      bustCache();
      toast(`Art Kit 반입 완료: 통과 ${res.passed}건 / 차단 ${res.rejected}건 (검수대기 탭에서 승인하세요)`, res.rejected ? 'error' : 'success');
      app.mode = 'review';
      app.statusFilter = 'review';
      await refreshState();
    } catch (err) { toast(err.message, 'error'); }
  });

  $$('[data-close-modal]').forEach((b) =>
    b.addEventListener('click', () => $(`#${b.dataset.closeModal}`).classList.add('hidden')),
  );

  setInterval(() => {
    app.blinkToggle = !app.blinkToggle;
    const slot = currentSlot();
    if (app.view === 'catalog' && slot) {
      if (app.playing && slot.expectedFrames > 1) {
        app.frameIdx = (app.frameIdx + 1) % slot.expectedFrames;
        drawInspectorCanvases();
      } else if (app.compareMode === 'blink') {
        drawInspectorCanvases();
      }
    }
    if (app.view === 'wear-sim' && $('#simPlayAnim')?.checked) {
      app.simFrame++;
      drawCrowWearSim();
    }
  }, 320);
}

initEvents();
detectAndBoot();
