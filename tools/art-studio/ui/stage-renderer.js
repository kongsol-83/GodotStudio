// GodotStudio Art Studio — Crow Hoard 배경·하늘·별자리·무대 1:1 조립 렌더러
// 인게임 sky.gd / night_sky.gdshader / real_constellations.gd / roofs.gd /
// glow_layer.gd / stage.gd / invest_decor.gd / stage_light.gdshader 의 수식과 Z-순서를 그대로 재현한다.

const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const HASH_MASK = 0x7fffffff;
const HASH_SPAN = 1024;

const JD_UNIX_EPOCH = 2440587.5;
const JD_J2000 = 2451545.0;
const SEC_PER_DAY = 86400.0;
const GMST_BASE_DEG = 280.46061837;
const GMST_RATE_DEG = 360.98564736629;
const LUNAR_REF_UNIX = 947182440.0;
const LUNAR_SYNODIC_SEC = 2551442.8768992;

const CAMERA_CENTER_ALT_DEG = 46.0;
const CAMERA_MIN_DOT = 0.15;
const MIN_ALT_DEG = 8.0;

const SKY_PARALLAX_OVERSCAN = 28.0;
const LAYER1_PARALLAX = 0.28;
const LAYER2_PARALLAX = 0.56;
const FAR_ROOF_PARALLAX = 0.68;
const MOON_PARALLAX = 0.06;
const CONSTELLATION_PARALLAX = 0.14;
const MOTE_FAR_PARALLAX = 0.35;
const MOTE_MID_PARALLAX = 0.65;
const MOTE_NEAR_PARALLAX = 1.15;

const STAR_TINT_HEX = {
  warm: '#f9d7a9',
  blue: '#aefbf3',
  white: '#f5f3f0',
};

const ROOF_NEON_COLORS = ['#f55ba6', '#47f4e9', '#fdd636', '#cdacfa'];

const BAYER4 = new Float32Array([
  0.5 / 16, 8.5 / 16, 2.5 / 16, 10.5 / 16,
  12.5 / 16, 4.5 / 16, 14.5 / 16, 6.5 / 16,
  3.5 / 16, 11.5 / 16, 1.5 / 16, 9.5 / 16,
  15.5 / 16, 7.5 / 16, 13.5 / 16, 5.5 / 16,
]);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function fposmod(x, y) {
  const m = x % y;
  return m < 0 ? m + y : m;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fract(x) {
  return x - Math.floor(x);
}

export function hexToRgb(hex) {
  const clean = String(hex || '#0d0c27').replace(/^#/, '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  const n = parseInt(full.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexToRgb01(hex) {
  const [r, g, b] = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

function rgb01Lerp(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function rgbCss(rgb01, alpha = 1) {
  const r = clamp(Math.round(rgb01[0] * 255), 0, 255);
  const g = clamp(Math.round(rgb01[1] * 255), 0, 255);
  const b = clamp(Math.round(rgb01[2] * 255), 0, 255);
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(3)})`;
}

function darken01(c, amt) {
  const k = 1 - amt;
  return [c[0] * k, c[1] * k, c[2] * k];
}

function lighten01(c, amt) {
  return [c[0] + (1 - c[0]) * amt, c[1] + (1 - c[1]) * amt, c[2] + (1 - c[2]) * amt];
}

// GDScript sky.gd / roofs.gd 와 1:1 동일한 결정론적 31비트 정수 해시
function gameHash(index, salt) {
  let mixed = (Math.imul(index | 0, 374761393) + Math.imul((salt + 1) | 0, 668265263)) & HASH_MASK;
  mixed = Math.imul(mixed ^ (mixed >>> 13), 1274126177) & HASH_MASK;
  return (mixed ^ (mixed >>> 16)) & HASH_MASK;
}

function gameUnit(index, salt) {
  return (gameHash(index, salt) % HASH_SPAN) / HASH_SPAN;
}

function zoneStringSeed(zoneId, init) {
  let s = init | 0;
  const str = String(zoneId || 'alley');
  for (let i = 0; i < str.length; i++) {
    s = (Math.imul(s, 31) + str.charCodeAt(i)) & HASH_MASK;
  }
  return s;
}

// 시간표 보간 (sky.gd _mixed() 1:1 재현, 자정 래핑 포함)
export function mixSkyHours(skyHours, hour, fallbackHex = '#27324d') {
  const h = fposmod(Number(hour) || 0, 24);
  if (!Array.isArray(skyHours) || skyHours.length === 0) {
    const fb = hexToRgb01(fallbackHex);
    return { top: fb, bottom: fb, stars: 0, phaseLabel: '기본' };
  }
  const rows = [...skyHours].sort((a, b) => a.hour - b.hour);
  let before = rows[rows.length - 1];
  let after = rows[0];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].hour > h) {
      after = rows[i];
      before = rows[(i - 1 + rows.length) % rows.length];
      break;
    }
  }
  const from = before.hour;
  const span = fposmod(after.hour - from, 24);
  const rate = span > 0 ? fposmod(h - from, 24) / span : 0;
  const top = rgb01Lerp(hexToRgb01(before.top), hexToRgb01(after.top), rate);
  const bottom = rgb01Lerp(hexToRgb01(before.bottom), hexToRgb01(after.bottom), rate);
  const stars = clamp(lerp(Number(before.stars ?? 0), Number(after.stars ?? 0), rate), 0, 1);
  return { top, bottom, stars, beforeId: before.id, afterId: after.id, rate };
}

export function lunarCycleAt(unixSec) {
  return fposmod((unixSec - LUNAR_REF_UNIX) / LUNAR_SYNODIC_SEC, 1.0);
}

export function lunarIllumination(cycle) {
  return 0.5 - 0.5 * Math.cos(fposmod(cycle, 1.0) * TAU);
}

// 선택한 월·일·시각(도시 로컬 기준)을 UTC Unix 타임스탬프로 변환
export function computeUnixForDateAndHour(year, month, day, localHour, tzMin = 540) {
  const wholeH = Math.floor(localHour);
  const fracMin = (localHour - wholeH) * 60;
  const wholeM = Math.floor(fracMin);
  const wholeS = Math.floor((fracMin - wholeM) * 60);
  const utcMs = Date.UTC(year, month - 1, day, wholeH, wholeM, wholeS) - tzMin * 60 * 1000;
  return utcMs / 1000;
}

// RealConstellations 1:1 포팅: GMST/LST -> 지평좌표 Alt/Az -> 3D 등각 스테레오그래픽 투영
export function localSiderealDeg(unixUtc, lonDeg) {
  const jd = unixUtc / SEC_PER_DAY + JD_UNIX_EPOCH;
  const d = jd - JD_J2000;
  const gmst = fposmod(GMST_BASE_DEG + GMST_RATE_DEG * d, 360.0);
  return fposmod(gmst + lonDeg, 360.0);
}

export function equatorialToHorizontal(raHours, decDeg, latDeg, lstDeg) {
  const haRad = (lstDeg - raHours * 15.0) * DEG2RAD;
  const decRad = decDeg * DEG2RAD;
  const latRad = latDeg * DEG2RAD;
  const sinAlt = clamp(Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad), -1, 1);
  const altRad = Math.asin(sinAlt);
  const cosAlt = Math.max(0.0001, Math.cos(altRad));
  const sinAz = (-Math.cos(decRad) * Math.sin(haRad)) / cosAlt;
  const cosAz = (Math.sin(decRad) - Math.sin(latRad) * sinAlt) / (Math.max(0.0001, Math.cos(latRad)) * cosAlt);
  const azDeg = fposmod(Math.atan2(sinAz, cosAz) * RAD2DEG, 360.0);
  return { altDeg: altRad * RAD2DEG, azDeg };
}

export function projectHorizontalStereographic(altDeg, azDeg, facingDeg, centerAltDeg = CAMERA_CENTER_ALT_DEG) {
  const fRad = facingDeg * DEG2RAD;
  const eRad = centerAltDeg * DEG2RAD;
  const fwdX = Math.cos(eRad) * Math.sin(fRad);
  const fwdY = Math.cos(eRad) * Math.cos(fRad);
  const fwdZ = Math.sin(eRad);
  const rightX = Math.cos(fRad);
  const rightY = -Math.sin(fRad);
  const upX = -Math.sin(eRad) * Math.sin(fRad);
  const upY = -Math.sin(eRad) * Math.cos(fRad);
  const upZ = Math.cos(eRad);

  const altR = altDeg * DEG2RAD;
  const azR = azDeg * DEG2RAD;
  const vx = Math.cos(altR) * Math.sin(azR);
  const vy = Math.cos(altR) * Math.cos(azR);
  const vz = Math.sin(altR);

  const cz = vx * fwdX + vy * fwdY + vz * fwdZ;
  if (cz <= CAMERA_MIN_DOT) return { ok: false, xDeg: 0, yDeg: 0 };
  const stereo = 2.0 / (1.0 + cz);
  return {
    ok: true,
    xDeg: (vx * rightX + vy * rightY) * stereo * RAD2DEG,
    yDeg: (vx * upX + vy * upY + vz * upZ) * stereo * RAD2DEG,
  };
}

export function isPanoramicSky(skyRect) {
  return Boolean(skyRect) && skyRect.w > 340.0;
}

export function panoramicFovDeg(widthPx) {
  const t = clamp((widthPx - 340.0) / (1612.0 - 340.0), 0, 1);
  return 114.0 + 146.0 * Math.pow(t, 0.72);
}

// WorldPanorama.compute_layout() 1:1 포팅 (우측 홈 고정 + 왼쪽 해금 구역 순차 전개 + 최대 1칸 COMING SOON)
export function computePanoramaLayout(viewW, currentZoneId, zones, unlockedCount = 8, bayW = 180, scrollX = 0) {
  const bw = Math.max(80, Number(bayW) || 180);
  const w = Math.max(1, Number(viewW) || bw);
  const ordered = [...(zones || [])].sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  const activeZone = currentZoneId || ordered[0]?.id || 'alley';
  const count = clamp(Math.round(Number(unlockedCount) || ordered.length || 1), 1, Math.max(1, ordered.length));

  const openedIds = [];
  for (let i = 0; i < ordered.length && openedIds.length < count; i++) {
    openedIds.push(ordered[i].id);
  }
  if (activeZone && !openedIds.includes(activeZone)) {
    openedIds.unshift(activeZone);
    if (openedIds.length > count) openedIds.pop();
  }
  const others = openedIds.filter((id) => id && id !== activeZone);
  const nextLocked = ordered.find((z) => !openedIds.includes(z.id))?.id || '';

  const openedTotal = Math.max(1, others.length + 1);
  const worldW = (openedTotal + 1) * bw;
  const maxScroll = Math.max(0, worldW - w);
  const clampedScroll = clamp(Number(scrollX) || 0, 0, maxScroll);
  const isCompact = w <= bw + 0.5 && clampedScroll <= 0.5;
  const homeRight = isCompact ? w : w + clampedScroll;
  const homeLeft = isCompact ? 0 : homeRight - bw;
  const homeCenterX = isCompact ? w * 0.5 : homeRight - bw * 0.5;

  const bays = [{
    slot: 0,
    left: homeLeft,
    right: homeRight,
    centerX: homeCenterX,
    width: homeRight - homeLeft,
    kind: 'home',
    zoneId: activeZone,
    unlocked: true,
  }];

  let unlockedLeftX = homeLeft;
  let unlockedVisible = (homeRight > 0.5 && homeLeft < w - 0.5) ? 1 : 0;
  let lockedVisible = 0;

  if (!isCompact) {
    let slot = 1;
    let rightEdge = homeLeft;
    while (rightEdge > 0.5) {
      const leftEdge = rightEdge - bw;
      const otherIdx = slot - 1;
      const inView = rightEdge > 0.5 && leftEdge < w - 0.5;
      if (otherIdx < others.length) {
        const oz = others[otherIdx];
        bays.push({
          slot,
          left: leftEdge,
          right: rightEdge,
          centerX: leftEdge + bw * 0.5,
          width: bw,
          kind: 'unlocked',
          zoneId: oz,
          unlocked: true,
        });
        unlockedLeftX = Math.min(unlockedLeftX, leftEdge);
        if (inView) unlockedVisible++;
      } else if (otherIdx === others.length) {
        bays.push({
          slot,
          left: leftEdge,
          right: rightEdge,
          centerX: leftEdge + bw * 0.5,
          width: bw,
          kind: nextLocked ? 'locked_next' : 'coming_soon',
          zoneId: nextLocked,
          unlocked: false,
        });
        if (inView) lockedVisible++;
      } else {
        bays.push({
          slot,
          left: leftEdge,
          right: rightEdge,
          centerX: leftEdge + bw * 0.5,
          width: bw,
          kind: 'coming_soon',
          zoneId: '',
          unlocked: false,
        });
        if (inView) lockedVisible++;
      }
      rightEdge = leftEdge;
      slot++;
    }
  }

  return {
    viewWidth: w,
    bayWidth: bw,
    worldWidth: worldW,
    scrollX: clampedScroll,
    maxScroll,
    isCompact,
    homeLeft,
    homeRight,
    homeCenterX,
    unlockedLeftX: Math.max(0, unlockedLeftX),
    openedTotal,
    unlockedVisible,
    lockedVisible,
    nextLocked,
    bays,
  };
}

export function catenaryPoints(ax, ay, bx, by, sag, steps = 14) {
  const n = Math.max(4, steps);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = lerp(ax, bx, t);
    const y = lerp(ay, by, t) + 4.0 * sag * t * (1.0 - t);
    out.push({ x: Math.round(x), y: Math.round(y) });
  }
  out[0] = { x: Math.round(ax), y: Math.round(ay) };
  out[n] = { x: Math.round(bx), y: Math.round(by) };
  return out;
}

export function sampleCatenary(ax, ay, bx, by, sag, t) {
  const u = clamp(t, 0, 1);
  return {
    x: Math.round(lerp(ax, bx, u)),
    y: Math.round(lerp(ay, by, u) + 4.0 * sag * u * (1.0 - u)),
  };
}

export function projectVisibleConstellations(constellations, skyRect, latDeg, lonDeg, unixUtc, facingDeg, parallaxShift = { x: 0, y: 0 }) {
  const out = [];
  if (!Array.isArray(constellations) || skyRect.w < 60 || skyRect.h < 50) return out;
  const lst = localSiderealDeg(unixUtc, lonDeg);
  const camCenterX = skyRect.x + skyRect.w * 0.5;

  // 와이드 파노라마(>340px, 최대 1620px): RealConstellations.project_visible() 260° 광시야 접평면 투영 1:1 재현
  if (isPanoramicSky(skyRect)) {
    const panFov = panoramicFovDeg(skyRect.w);
    const halfPan = panFov * 0.5;
    const horizPxPerDeg = (skyRect.w * 0.96) / panFov;
    const localScale = clamp(Math.min(horizPxPerDeg * 0.74, skyRect.h / 92.0), 2.15, 3.6);
    const fRad = facingDeg * DEG2RAD;
    const tiltRad = 24.0 * DEG2RAD;
    const fwdHx = Math.sin(fRad);
    const fwdHy = Math.cos(fRad);
    const rightTx = Math.cos(fRad);
    const rightTy = -Math.sin(fRad);
    const cosT = Math.cos(tiltRad);
    const sinT = Math.sin(tiltRad);
    let fwdTx = fwdHx * cosT;
    let fwdTy = fwdHy * cosT;
    let fwdTz = sinT;
    const fLen = Math.hypot(fwdTx, fwdTy, fwdTz) || 1;
    fwdTx /= fLen; fwdTy /= fLen; fwdTz /= fLen;
    let upTx = -fwdHx * sinT;
    let upTy = -fwdHy * sinT;
    let upTz = cosT;
    const uLen = Math.hypot(upTx, upTy, upTz) || 1;
    upTx /= uLen; upTy /= uLen; upTz /= uLen;

    let yHigh = skyRect.y + 24.0;
    let yLow = Math.min(skyRect.y + skyRect.h - 30.0, skyRect.y + Math.max(138.0, skyRect.h * 0.58));
    if (yHigh >= yLow) {
      yHigh = skyRect.y + skyRect.h * 0.22;
      yLow = skyRect.y + skyRect.h - skyRect.h * 0.24;
    }

    for (const entry of constellations) {
      const stars = entry.stars ?? [];
      const vList = [];
      let cxv = 0; let cyv = 0; let czv = 0;
      let altSum = 0;
      let valid = true;
      for (const st of stars) {
        const h = equatorialToHorizontal(st.ra, st.dec, latDeg, lst);
        if (h.altDeg < MIN_ALT_DEG - 6.0) {
          valid = false;
          break;
        }
        const altR = h.altDeg * DEG2RAD;
        const azR = h.azDeg * DEG2RAD;
        const sv = {
          x: Math.cos(altR) * Math.sin(azR),
          y: Math.cos(altR) * Math.cos(azR),
          z: Math.sin(altR),
        };
        cxv += sv.x; cyv += sv.y; czv += sv.z;
        altSum += h.altDeg;
        vList.push(sv);
      }
      const cLen2 = cxv * cxv + cyv * cyv + czv * czv;
      if (!valid || cLen2 < 0.0001) continue;
      const cLen = Math.sqrt(cLen2);
      const cvx = cxv / cLen; const cvy = cyv / cLen; const cvz = czv / cLen;
      const panAz = Math.atan2(cvx * rightTx + cvy * rightTy, cvx * fwdTx + cvy * fwdTy + cvz * fwdTz) * RAD2DEG;
      if (Math.abs(panAz) > halfPan + 14.0) continue;
      const elevT = Math.asin(clamp(cvx * upTx + cvy * upTy + cvz * upTz, -1, 1)) * RAD2DEG;
      const anchorX = camCenterX + panAz * horizPxPerDeg;
      const altFrac = clamp((elevT + 16.0) / 90.0, 0, 1);
      const anchorY = lerp(yLow, yHigh, altFrac);

      // right_c = c_vec x up_t
      let rcx = cvy * upTz - cvz * upTy;
      let rcy = cvz * upTx - cvx * upTz;
      let rcz = cvx * upTy - cvy * upTx;
      const rcLen2 = rcx * rcx + rcy * rcy + rcz * rcz;
      if (rcLen2 < 0.0001) {
        rcx = rightTx; rcy = rightTy; rcz = 0;
      } else {
        const rcLen = Math.sqrt(rcLen2);
        rcx /= rcLen; rcy /= rcLen; rcz /= rcLen;
      }
      // up_c = right_c x c_vec
      let ucx = rcy * cvz - rcz * cvy;
      let ucy = rcz * cvx - rcx * cvz;
      let ucz = rcx * cvy - rcy * cvx;
      const ucLen = Math.hypot(ucx, ucy, ucz) || 1;
      ucx /= ucLen; ucy /= ucLen; ucz /= ucLen;

      const pts = [];
      const mags = [];
      const tints = [];
      let inView = 0;
      for (let si = 0; si < stars.length; si++) {
        const st = stars[si];
        const sv = vList[si];
        const cz = sv.x * cvx + sv.y * cvy + sv.z * cvz;
        if (cz <= CAMERA_MIN_DOT) {
          valid = false;
          break;
        }
        const stereo = 2.0 / (1.0 + cz);
        const sxDeg = (sv.x * rcx + sv.y * rcy + sv.z * rcz) * stereo * RAD2DEG;
        const syDeg = (sv.x * ucx + sv.y * ucy + sv.z * ucz) * stereo * RAD2DEG;
        const pt = {
          x: Math.round(anchorX + sxDeg * localScale + parallaxShift.x),
          y: Math.round(anchorY - syDeg * localScale + parallaxShift.y),
        };
        pts.push(pt);
        mags.push(st.mag);
        tints.push(STAR_TINT_HEX[st.tint] || STAR_TINT_HEX.white);
        if (pt.x >= skyRect.x - 4 && pt.x <= skyRect.x + skyRect.w + 4 && pt.y >= skyRect.y - 4 && pt.y <= skyRect.y + skyRect.h + 4) {
          inView++;
        }
      }
      if (!valid || inView < Math.max(2, Math.ceil(stars.length * 0.5))) continue;
      let cx = 0; let cy = 0;
      for (const p of pts) { cx += p.x; cy += p.y; }
      out.push({
        id: entry.id,
        name: entry.name || entry.id,
        points: pts,
        mags,
        tints,
        edges: entry.edges ?? [],
        center: { x: Math.round(cx / pts.length), y: Math.round(cy / pts.length) },
        meanAlt: altSum / stars.length,
      });
    }
    return out;
  }

  const pxPerDeg = clamp(Math.min(skyRect.w / 84.0, skyRect.h / 80.0), 1.85, 3.4);
  const halfFovX = (skyRect.w / pxPerDeg) * 0.5 + 18.0;
  const halfFovY = (skyRect.h / pxPerDeg) * 0.5 + 18.0;
  const camCenterY = skyRect.y + Math.min(skyRect.h * 0.5, 44.0 * pxPerDeg + 6.0);

  for (const entry of constellations) {
    const stars = entry.stars ?? [];
    const pts = [];
    const mags = [];
    const tints = [];
    let inView = 0;
    let altSum = 0;
    let valid = true;

    for (const st of stars) {
      const h = equatorialToHorizontal(st.ra, st.dec, latDeg, lst);
      if (h.altDeg < MIN_ALT_DEG - 6.0) {
        valid = false;
        break;
      }
      const proj = projectHorizontalStereographic(h.altDeg, h.azDeg, facingDeg, CAMERA_CENTER_ALT_DEG);
      if (!proj.ok || Math.abs(proj.xDeg) > halfFovX || Math.abs(proj.yDeg) > halfFovY) {
        valid = false;
        break;
      }
      const pt = {
        x: Math.round(camCenterX + proj.xDeg * pxPerDeg + parallaxShift.x),
        y: Math.round(camCenterY - proj.yDeg * pxPerDeg + parallaxShift.y),
      };
      pts.push(pt);
      mags.push(st.mag);
      tints.push(STAR_TINT_HEX[st.tint] || STAR_TINT_HEX.white);
      altSum += h.altDeg;
      if (pt.x >= skyRect.x - 4 && pt.x <= skyRect.x + skyRect.w + 4 && pt.y >= skyRect.y - 4 && pt.y <= skyRect.y + skyRect.h + 4) {
        inView++;
      }
    }
    if (!valid || inView < Math.max(2, Math.ceil(stars.length * 0.5))) continue;
    let cx = 0;
    let cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    out.push({
      id: entry.id,
      name: entry.name || entry.id,
      points: pts,
      mags,
      tints,
      edges: entry.edges ?? [],
      center: { x: Math.round(cx / pts.length), y: Math.round(cy / pts.length) },
      meanAlt: altSum / stars.length,
    });
  }
  return out;
}

export function computeConstellationTrace(progress, edgeCount) {
  const p = clamp(Number(progress) || 0, 0, 1);
  if (p <= 0.001) {
    return { p: 0, lineProg: 0, glowProg: 0, nameProg: 0, sparkActive: false, scaledEdges: 0 };
  }
  const lineU = clamp(p / 0.80, 0, 1);
  const lineProg = 1 - Math.pow(1 - lineU, 2.2);
  const glowProg = smoothstep(0.04, 0.78, p);
  const nameProg = smoothstep(0.22, 1.0, p);
  const sparkActive = p > 0.01 && p < 0.82 && edgeCount > 0;
  return {
    p,
    lineProg,
    glowProg,
    nameProg,
    sparkActive,
    scaledEdges: lineProg * Math.max(0, edgeCount),
  };
}

export function stepConstellationReveal(revealMap, activeIds, dtSec, inRate = 1.35, outRate = 1.55) {
  const activeSet = activeIds instanceof Set ? activeIds : new Set(activeIds || []);
  let animating = false;
  for (const id of activeSet) {
    if (!(id in revealMap)) revealMap[id] = 0;
  }
  for (const id of Object.keys(revealMap)) {
    const cur = revealMap[id] ?? 0;
    const target = activeSet.has(id) ? 1 : 0;
    let next = cur;
    if (target > cur) {
      next = Math.min(1, cur + dtSec * inRate);
    } else if (target < cur) {
      next = Math.max(0, cur - dtSec * outRate);
    }
    if (next <= 0.0005 && target === 0) {
      delete revealMap[id];
    } else {
      revealMap[id] = next;
      if (Math.abs(next - target) > 0.001) animating = true;
    }
  }
  return animating;
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  if (len2 <= 0.0001) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / len2, 0, 1);
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

// stage.gd _layout() 1:1 재현 (우측 홈 고정 파노라마 지원)
export function computeStageLayout(viewW, viewH, vp, panorama = null) {
  const groundH = vp.groundHeight ?? 24;
  const poleH = vp.poleHeight ?? 350;
  const poleW = vp.poleWidth ?? 12;
  const poleTopRise = vp.poleTopRise ?? 28;
  const nestW = vp.nestWidth ?? 48;
  const nestH = vp.nestHeight ?? 22;
  const catSize = vp.catSize ?? 32;
  const catGap = vp.catGap ?? 6;
  const helperSize = vp.helperSize ?? 16;
  const helperGap = vp.helperGap ?? 3;
  const roofH = vp.roofHeight ?? 75;
  const coverY = vp.topbarHeight ?? 14;

  const isWide = Boolean(panorama && !panorama.isCompact);
  const groundTop = viewH - groundH;
  const poleTop = groundTop - poleH;
  const middle = isWide ? panorama.homeCenterX : viewW * 0.5;
  const homeRight = isWide ? panorama.homeRight : viewW;
  const homeLeft = isWide ? panorama.homeLeft : 0;
  const roofTop = groundTop - roofH;
  const poleRect = {
    x: Math.round(middle - poleW * 0.5),
    y: Math.round(poleTop),
    w: poleW,
    h: poleH,
  };
  const nestPos = {
    x: Math.round(middle),
    y: Math.round(poleTop - nestH * 0.5),
  };
  const clearTop = poleTop - Math.max(nestH, poleTopRise);
  const catLeft = Math.round(middle + poleW * 0.5 + catGap);
  const catRect = {
    x: catLeft,
    y: Math.round(groundTop - catSize),
    w: catSize,
    h: catSize,
  };
  let helperLeft = catLeft + catSize + helperGap;
  if (helperLeft + helperSize > homeRight) {
    helperLeft = Math.round(middle - poleW * 0.5 - catGap - helperSize);
  }
  const helperPos = {
    x: Math.round(helperLeft + helperSize * 0.5),
    y: Math.round(groundTop - helperSize * 0.5),
  };
  const moonR = 9;
  const moonBase = {
    x: Math.floor(viewW - Math.max(24, moonR + 16)),
    y: Math.floor(coverY + Math.max(26, moonR + 19)),
  };
  const skyTopY = coverY + 8;
  const skyBotY = roofTop > skyTopY + 64
    ? (viewW > 340 ? roofTop - 10 : roofTop - 42)
    : (clearTop > skyTopY + 40 ? clearTop : viewH * 0.65);
  const constellationRect = {
    x: 4,
    y: skyTopY,
    w: Math.max(0, viewW - 8),
    h: Math.max(0, skyBotY - skyTopY),
  };
  return {
    viewW,
    viewH,
    coverY,
    groundTop,
    groundH,
    poleTop,
    poleH,
    poleTopRise,
    poleRect,
    roofTop,
    roofH,
    horizonY: roofTop,
    clearTop,
    homeLeft,
    homeRight,
    homeCenterX: middle,
    nestPos,
    nestW,
    nestH,
    catRect,
    catCenter: { x: catRect.x + catRect.w * 0.5, y: catRect.y + catRect.h * 0.5 },
    helperPos,
    helperSize,
    moonBase,
    constellationRect,
  };
}

// =========================================================================
// GLSL 셰이더 노이즈 / 디더링 유틸 (night_sky.gdshader & stage_light.gdshader)
// =========================================================================
function bayer4(px, py) {
  return BAYER4[((py & 3) << 2) | (px & 3)];
}

function ditherQuant(val, steps, px, py, strength) {
  if (strength <= 0.001) return val;
  const b = bayer4(px, py) - 0.5;
  const q = Math.floor(clamp(val * steps + b, 0, steps)) / Math.max(1, steps);
  return val + (q - val) * strength;
}

function hash21(px, py) {
  let x = fract(px * 123.34);
  let y = fract(py * 456.21);
  const d = x * (x + 45.32) + y * (y + 45.32);
  x += d;
  y += d;
  return fract(x * y);
}

function valueNoise(px, py) {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function fbm3(px, py) {
  let v = 0;
  let amp = 0.5;
  let x = px;
  let y = py;
  for (let i = 0; i < 3; i++) {
    v += amp * valueNoise(x, y);
    const nx = (0.8 * x - 0.6 * y) * 2.01 + 11.3;
    const ny = (0.6 * x + 0.8 * y) * 2.01 + 23.9;
    x = nx;
    y = ny;
    amp *= 0.5;
  }
  return v;
}

function fbm5(px, py) {
  let v = 0;
  let amp = 0.5;
  let x = px;
  let y = py;
  for (let i = 0; i < 5; i++) {
    v += amp * valueNoise(x, y);
    const nx = (0.8 * x - 0.6 * y) * 2.03 + 17.1;
    const ny = (0.6 * x + 0.8 * y) * 2.03 + 31.7;
    x = nx;
    y = ny;
    amp *= 0.5;
  }
  return v;
}

function starTint01(h, bright) {
  if (h < 0.45) return bright;
  if (h < 0.68) return [0.682, 0.984, 0.953];
  if (h < 0.86) return [0.804, 0.675, 0.980];
  return [0.976, 0.843, 0.663];
}

function sampleStarLayer(wx, wy, cellPx, thresh, crossMode, boostMilky, tNow, twSpeed, brightCol) {
  const cellX = Math.floor(wx / cellPx);
  const cellY = Math.floor(wy / cellPx);
  const localX = wx - cellX * cellPx;
  const localY = wy - cellY * cellPx;
  const h = hash21(cellX + cellPx * 3.1, cellY + cellPx * 7.7);
  const effThresh = clamp(thresh - boostMilky * 0.075, 0.66, 0.996);
  if (h < effThresh) return null;

  const rndX = hash21(cellX + 13.7, cellY + 29.3);
  const rndY = hash21(cellX + 32.89, cellY + 103.03);
  const pad = crossMode ? 2 : 1;
  const span = Math.max(1, cellPx - pad * 2);
  const starX = Math.floor(pad + rndX * span);
  const starY = Math.floor(pad + rndY * span);
  const ax = Math.abs(localX - starX);
  const ay = Math.abs(localY - starY);
  if (ax > 2.2 || ay > 2.2) return null;

  const phase = rndX * TAU + rndY * 11.3;
  const spd = twSpeed * (0.65 + rndY * 0.85);
  const tw = 0.55 + 0.45 * Math.sin(tNow * spd + phase);
  const mag = (h - effThresh) / Math.max(0.001, 1 - effThresh);
  let brightness = 0;
  if (ax < 0.5 && ay < 0.5) {
    brightness = lerp(0.48, 1.0, mag) * lerp(0.62, 1.0, tw);
  } else if (crossMode) {
    const armLen = tw > 0.6 ? 2 : 1;
    if ((ax < 0.5 && ay <= armLen + 0.1) || (ay < 0.5 && ax <= armLen + 0.1)) {
      const d = Math.max(ax, ay);
      brightness = (d < 1.5 ? 0.58 : 0.28) * tw * (0.55 + 0.45 * mag);
    }
  }
  if (brightness <= 0.001) return null;
  const col = starTint01(rndY, brightCol);
  return [col[0] * brightness, col[1] * brightness, col[2] * brightness];
}

// =========================================================================
// 메인 스테이지 컴포지터 클래스
// =========================================================================
export class StageCompositor {
  constructor() {
    this._skyCanvas = null;
    this._skyKey = '';
    this._lightCanvas = null;
    this._lightKey = '';
    this._natCanvas = null;
    this._lastConstellations = [];
    this._lastLayout = null;
    this._constellationReveal = {};
    this._hoveredConstellationId = '';
    this._lastRevealAnimTime = null;
  }

  getLastConstellations() {
    return this._lastConstellations;
  }

  getLastLayout() {
    return this._lastLayout;
  }

  getHoveredConstellationId() {
    return this._hoveredConstellationId;
  }

  isConstellationAnimating() {
    for (const v of Object.values(this._constellationReveal)) {
      if (v > 0.001 && v < 0.999) return true;
    }
    return false;
  }

  _ensureCanvas(prop, w, h) {
    if (!this[prop]) {
      this[prop] = document.createElement('canvas');
    }
    if (this[prop].width !== w || this[prop].height !== h) {
      this[prop].width = w;
      this[prop].height = h;
      if (prop === '_skyCanvas') this._skyKey = '';
      if (prop === '_lightCanvas') this._lightKey = '';
    }
    return this[prop];
  }

  _renderSkyBuffer(stageCfg, zone, layout, params, panorama = null) {
    const { viewW, viewH, horizonY, clearTop, groundTop, coverY, moonBase } = layout;
    const isWide = Boolean(panorama && !panorama.isCompact);
    const skyCanvas = this._ensureCanvas('_skyCanvas', viewW, viewH);
    const sky = stageCfg.sky;
    const mixed = mixSkyHours(stageCfg.skyHours, params.hour, stageCfg.viewport.skyFallbackColor);
    const starsRate = mixed.stars;
    const rainDim = params.weather === 'neon_rain' ? 1.0 : 0.0;
    const auroraStr = params.weather === 'aurora' ? 1.0 : 0.0;
    const blackout = params.skyEvent === 'alley_blackout' ? 1.0 : 0.0;
    const surge = params.skyEvent === 'night_surge';
    const isNightMoon = (params.hour >= 19 || params.hour < 6) && params.weather !== 'neon_rain';
    const moonVis = isNightMoon && (clearTop - coverY >= 44 || clearTop <= 0) && viewW >= 90 ? 1.0 : 0.0;
    const moonCycle = params.lunarCycle;
    const moonIllum = lunarIllumination(moonCycle);
    const hazeBase = hexToRgb01(zone.hazeColor || '#634471');
    const hazeCol = rgb01Lerp(mixed.bottom, hazeBase, 0.35 + starsRate * 0.55);
    const hazeStr = blackout > 0.5 ? 0.0 : (sky.horizonHaze ?? 0.55);
    const ditherStr = params.ditherStrength ?? sky.ditherStrength ?? 0.9;
    const animHz = viewW > 540 ? 2 : 6;
    const animStep = Math.floor(params.animTime * animHz) / animHz; // 와이드 1620px는 2Hz, 컴팩트는 6Hz 캐시 양자화
    const pxIntX = Math.round(params.parallax.x);
    const pxIntY = Math.round(params.parallax.y);
    const cxAnchor = isWide ? Math.round(layout.homeCenterX) : Math.round(viewW * 0.5);

    const cacheKey = [
      viewW, viewH, Math.round(params.hour * 100), zone.id, params.weather, params.skyEvent,
      Math.round(moonCycle * 200), Math.round(ditherStr * 100), params.layers.skyShader ? 1 : 0,
      pxIntX, pxIntY, cxAnchor, animStep.toFixed(2),
    ].join('|');

    if (this._skyKey === cacheKey) {
      return { skyCanvas, mixed, hazeCol, moonVis, moonIllum, rainDim, blackout };
    }
    this._skyKey = cacheKey;

    const ctx = skyCanvas.getContext('2d');
    const imgData = ctx.createImageData(viewW, viewH);
    const data = imgData.data;

    const topCol = mixed.top;
    const botCol = mixed.bottom;
    const stratoCol = hexToRgb01(sky.stratoColor || '#0d0c27');
    const stratoH = sky.stratoHeight ?? 340;
    const stratoBlend = Math.max(1, sky.stratoBlend ?? 48);
    const stratoLine = groundTop - stratoH;
    const skyFrom = Math.max(0, stratoLine + stratoBlend);
    const hor = clamp(Math.round(horizonY), 1, viewH);
    const skySpan = Math.max(1, hor - skyFrom);
    const bands = Math.max(2, sky.bands ?? 6);
    const useShader = Boolean(params.layers.skyShader);

    const milkyInt = useShader ? (sky.milkyIntensity ?? 0.95) : 0;
    const milkyAng = sky.milkyAngle ?? -0.32;
    const milkyDrift = sky.milkyDrift ?? 0.008;
    const ca = Math.cos(milkyAng);
    const sa = Math.sin(milkyAng);
    const milkyOuter = hexToRgb01(sky.milkyOuterColor || '#4e3e72');
    const milkyCore = hexToRgb01(sky.milkyCoreColor || '#cdacfa');
    const milkyAcc = hexToRgb01(sky.milkyAccentColor || '#f55ba6');
    const midViolet = rgb01Lerp(milkyOuter, milkyCore, 0.42);

    const starBright = hexToRgb01(sky.starColor || '#f5f3f0');
    const starDens = useShader ? (sky.starFieldDensity ?? 1.0) : 0;
    const twSpeed = TAU / Math.max(0.5, sky.twinkleSec ?? 3.0);
    const densAdj = clamp((starDens - 1.0) * 0.025, -0.04, 0.04);

    const moonR = Math.max(4, sky.moonRadius ?? 9);
    const moonGlowCfg = sky.moonGlow ?? 1.0;
    const mCenterX = Math.floor(moonBase.x + pxIntX * MOON_PARALLAX);
    const mCenterY = Math.floor(moonBase.y + pxIntY * MOON_PARALLAX);
    const moonAng = moonCycle * TAU;
    const lightX = Math.sin(moonAng);
    const lightY = 0.12;
    const lightZ = -Math.cos(moonAng);
    const lightLen = Math.hypot(lightX, lightY, lightZ) || 1;
    const lx = lightX / lightLen;
    const ly = lightY / lightLen;
    const lz = lightZ / lightLen;

    const cloudStr = useShader ? (sky.cloudStrength ?? 0.3) : 0;
    const darkSkyBonus = 1.0 + (1.0 - moonIllum * moonVis) * 0.22 + blackout * 0.5;
    const weatherClear = 1.0 - rainDim * 0.72;
    const glowPower = moonGlowCfg * lerp(0.3, 1.05, moonIllum) * moonVis;

    const pOffMilkyX = Math.floor(pxIntX * 0.1);
    const pOffMilkyY = Math.floor(pxIntY * 0.1);
    const pOffStarFarX = Math.floor(pxIntX * 0.13);
    const pOffStarFarY = Math.floor(pxIntY * 0.13);
    const pOffStarMidX = Math.floor(pxIntX * 0.17);
    const pOffStarMidY = Math.floor(pxIntY * 0.17);
    const pOffCloudX = Math.floor(pxIntX * 0.24);
    const pOffCloudY = Math.floor(pxIntY * 0.24);
    const pOffAuX = Math.floor(pxIntX * 0.2);

    const auTop = coverY + 4;
    const auSpan = Math.max(46, Math.min(145, clearTop - auTop + 38));
    const coarseFbm = viewW > 540;
    let cachedRawM = 0;
    let cachedAccM = 0;
    let cachedCN = 0;

    for (let py = 0; py < viewH; py++) {
      const alt = groundTop - py;
      const inStrato = smoothstep(stratoH - stratoBlend * 0.85, stratoH, alt);
      const nightVis = clamp(Math.max(starsRate, inStrato), 0, 1);
      const horizonFade = smoothstep(hor + 6, hor - 36, py);
      const coverMask = py >= coverY - 0.5 ? 1 : 0;
      const skyMask = horizonFade * coverMask;
      const stratoT = clamp((py - stratoLine) / stratoBlend, 0, 1);
      const skyT = clamp((py - skyFrom) / skySpan, 0, 1);
      const clearBoost = lerp(0.68, 1.0, smoothstep(clearTop + 42, clearTop - 8, py));
      const upperStarFactor = smoothstep(clearTop + 24, clearTop - 10, py);
      const auY = (py - auTop) / auSpan;
      const cBand = smoothstep(hor, hor - 65, py) * smoothstep(coverY, coverY + 52, py);
      const hzDist = clamp((hor - py) / 96, 0, 1);
      const hzRaw = (py > hor ? 1.0 : (1 - hzDist) * (1 - hzDist)) * hazeStr * 0.52;

      for (let px = 0; px < viewW; px++) {
        const cx = px - cxAnchor;
        let r, g, b;

        // 1. 기본 그라데이션 + 성층권
        if (py < stratoLine) {
          r = stratoCol[0]; g = stratoCol[1]; b = stratoCol[2];
        } else if (py < stratoLine + stratoBlend) {
          const q = useShader ? ditherQuant(stratoT, bands, px, py, ditherStr) : Math.floor(stratoT * bands) / bands;
          r = lerp(stratoCol[0], topCol[0], q);
          g = lerp(stratoCol[1], topCol[1], q);
          b = lerp(stratoCol[2], topCol[2], q);
        } else if (py < hor) {
          const q = useShader ? ditherQuant(skyT, bands, px, py, ditherStr) : Math.floor(skyT * bands) / Math.max(1, bands - 1);
          r = lerp(topCol[0], botCol[0], q);
          g = lerp(topCol[1], botCol[1], q);
          b = lerp(topCol[2], botCol[2], q);
        } else {
          r = botCol[0]; g = botCol[1]; b = botCol[2];
        }

        const dxMoon = px - mCenterX;
        const dyMoon = py - mCenterY;
        const distMoon = Math.hypot(dxMoon, dyMoon);

        // 2. 5겹 FBM 대각선 은하수
        let milkyDensity = 0;
        if (milkyInt > 0.001 && nightVis > 0.01 && skyMask > 0.001) {
          const mx = cx + pOffMilkyX + 12;
          const my = alt - 255 - pOffMilkyY;
          const rotX = ca * mx - sa * my;
          const rotY = sa * mx + ca * my;
          const curve = Math.sin(rotY * 0.0095) * 22;
          const bandDist = Math.abs(rotX - curve) / 68;
          const bandEnv = Math.exp(-bandDist * bandDist * 1.35);

          if (bandEnv > 0.025) {
            let rawM;
            let accM;
            if (!coarseFbm || (px & 1) === 0) {
              const nu = rotX * 0.015 + animStep * milkyDrift;
              const nv = rotY * 0.015 - animStep * milkyDrift * 0.45;
              const warp = fbm3(nu * 0.85 + 4.2, nv * 0.85 + 1.7) * 1.25;
              const nCloud = fbm5(nu + warp, nv - warp * 0.65);
              const dust = fbm5(nu * 1.85 + 19.4, nv * 1.85 + 7.2);
              const dustLane = smoothstep(0.48, 0.76, dust) * Math.exp(-bandDist * bandDist * 5.2);
              rawM = clamp(smoothstep(0.24, 0.76, nCloud) * bandEnv - dustLane * 0.36, 0, 1);
              accM = rawM > 0.004 ? smoothstep(0.48, 0.86, fbm3(nu * 1.35 + 8.1, nv * 1.35 + 3.3)) : 0;
              cachedRawM = rawM;
              cachedAccM = accM;
            } else {
              rawM = cachedRawM;
              accM = cachedAccM;
            }

            if (rawM > 0.004) {
              const midM = smoothstep(0.18, 0.72, rawM);
              const coreM = smoothstep(0.38, 0.84, rawM);
              const effAcc = accM * midM;
              const moonClear = lerp(1.0, smoothstep(moonR * 1.1, moonR * 3.8, distMoon), moonVis);
              const effM = rawM * milkyInt * nightVis * skyMask * darkSkyBonus * weatherClear * moonClear;

              const qO = ditherQuant(clamp(effM * 1.25, 0, 1), 5, px, py, ditherStr);
              const qM = ditherQuant(clamp(midM * effM * 1.15, 0, 1), 5, px, py, ditherStr);
              const qC = ditherQuant(clamp(coreM * effM * 1.1, 0, 1), 4, px, py, ditherStr);
              const qA = ditherQuant(clamp(effAcc * effM * 0.9, 0, 1), 4, px, py, ditherStr);

              r += milkyOuter[0] * qO * 0.56 + midViolet[0] * qM * 0.42 + milkyCore[0] * qC * 0.48 + milkyAcc[0] * qA * 0.28;
              g += milkyOuter[1] * qO * 0.56 + midViolet[1] * qM * 0.42 + milkyCore[1] * qC * 0.48 + milkyAcc[1] * qA * 0.28;
              b += milkyOuter[2] * qO * 0.56 + midViolet[2] * qM * 0.42 + milkyCore[2] * qC * 0.48 + milkyAcc[2] * qA * 0.28;
              milkyDensity = clamp(rawM * nightVis * weatherClear * moonClear, 0, 1);
            }
          } else {
            cachedRawM = 0;
            cachedAccM = 0;
          }
        }

        // 3. 3층 격자 난수 별 필드
        if (starDens > 0.001 && nightVis > 0.01 && skyMask > 0.001) {
          const starVis = nightVis * skyMask * clearBoost * weatherClear * Math.min(1.4, darkSkyBonus);
          let sr = 0, sg = 0, sb = 0;
          const sA = sampleStarLayer(cx + pOffStarFarX, alt + pOffStarFarY, 4, 0.976 - densAdj, false, milkyDensity, animStep, twSpeed, starBright);
          if (sA) { sr += sA[0] * 0.68; sg += sA[1] * 0.68; sb += sA[2] * 0.68; }
          const sB = sampleStarLayer(cx + pOffStarMidX + 37, alt + pOffStarMidY + 19, 9, 0.942 - densAdj, false, milkyDensity * 0.85, animStep, twSpeed, starBright);
          if (sB) { sr += sB[0] * 0.92; sg += sB[1] * 0.92; sb += sB[2] * 0.92; }
          const upperOnly = Math.max(upperStarFactor, milkyDensity * 0.75);
          if (upperOnly > 0.01) {
            const sC = sampleStarLayer(cx + pOffStarMidX + 71, alt + pOffStarMidY + 53, 20, 0.885 - densAdj, true, milkyDensity * 0.5, animStep, twSpeed, starBright);
            if (sC) { sr += sC[0] * upperOnly; sg += sC[1] * upperOnly; sb += sC[2] * upperOnly; }
          }
          if (sr > 0 || sg > 0 || sb > 0) {
            r += sr * starVis * 0.92;
            g += sg * starVis * 0.92;
            b += sb * starVis * 0.92;
          }
        }

        // 4. 셰이더 오로라 커튼
        if (useShader && auroraStr > 0.01 && coverMask > 0.5 && auY >= 0 && auY <= 1.25) {
          const ax = cx + pOffAuX;
          const wave = Math.sin(ax * 0.032 + animStep * 0.55) * 0.16 + Math.sin(ax * 0.075 - animStep * 0.35) * 0.08;
          const ribbon = fbm3(ax * 0.022 + animStep * 0.08, auY * 1.4);
          const vEnv = smoothstep(0, 0.25, auY - wave) * (1 - smoothstep(0.55, 1.15, auY - wave));
          const curtain = clamp((ribbon - 0.3) * 2.2, 0, 1) * vEnv * auroraStr;
          if (curtain > 0.01) {
            const qAu = ditherQuant(curtain, 4, px, py, ditherStr);
            const tAu = smoothstep(0.25, 0.95, auY);
            const ar = lerp(lerp(0.278, 0.961, tAu), 0.627, 0.28);
            const ag = lerp(lerp(0.957, 0.357, tAu), 0.439, 0.28);
            const ab = lerp(lerp(0.914, 0.651, tAu), 0.878, 0.28);
            r += ar * qAu * 0.46;
            g += ag * qAu * 0.46;
            b += ab * qAu * 0.46;
          }
        }

        // 5. 실시간 음력 3D 구체 달 + 크레이터 + 3겹 디더링 대기광
        if (useShader && moonVis > 0.01 && coverMask > 0.5 && distMoon < moonR * 8.5) {
          const rNorm = distMoon / moonR;
          const r2 = rNorm * rNorm;
          const qHi = ditherQuant(clamp(Math.exp(-r2 * 0.36) * 0.58 * glowPower, 0, 1), 4, px, py, ditherStr);
          const qHm = ditherQuant(clamp(Math.exp(-r2 * 0.1) * 0.36 * glowPower, 0, 1), 4, px, py, ditherStr);
          const qHo = ditherQuant(clamp(Math.exp(-r2 * 0.028) * 0.22 * glowPower, 0, 1), 3, px, py, ditherStr);
          r += 1.0 * qHi * 0.48 + 0.76 * qHm * 0.34 + 0.45 * qHo * 0.3;
          g += 0.953 * qHi * 0.48 + 0.88 * qHm * 0.34 + 0.38 * qHo * 0.3;
          b += 0.769 * qHi * 0.48 + 0.99 * qHm * 0.34 + 0.72 * qHo * 0.3;

          if (distMoon <= moonR + 0.25) {
            const nx = clamp(dxMoon / moonR, -1, 1);
            const ny = clamp(dyMoon / moonR, -1, 1);
            const nz = Math.sqrt(Math.max(0, 1 - (nx * nx + ny * ny)));
            const ndl = nx * lx + -ny * ly + nz * lz;
            const qLit = ditherQuant(smoothstep(-0.08, 0.18, ndl), 3, px, py, ditherStr);
            const crShade = ditherQuant(smoothstep(0.32, 0.68, fbm3(nx * 3.4 + 2.7, ny * 3.4 + 5.1)), 3, px, py, ditherStr);
            let lr = lerp(0.84, 1.0, crShade);
            let lg = lerp(0.805, 0.965, crShade);
            let lb = lerp(0.71, 0.835, crShade);
            const edgeDim = (1 - nz) * 0.22;
            lr = lerp(lr, 0.725, edgeDim);
            lg = lerp(lg, 0.722, edgeDim);
            lb = lerp(lb, 0.776, edgeDim);

            const rim = smoothstep(0.68, 0.98, rNorm) * 0.85;
            const dr = lerp(0.125, 0.306, rim);
            const dg = lerp(0.118, 0.243, rim);
            const db = lerp(0.265, 0.447, rim);
            r = lerp(dr, lr, qLit);
            g = lerp(dg, lg, qLit);
            b = lerp(db, lb, qLit);
          }
        }

        // 6. 고층 야간 구름
        if (cloudStr > 0.01 && coverMask > 0.5 && py < hor && cBand > 0.01) {
          if (!coarseFbm || (px & 1) === 0) {
            cachedCN = fbm3((cx + pOffCloudX) * 0.015 + animStep * 0.014, (alt - pOffCloudY) * 0.042);
          }
          const cDens = smoothstep(0.54 - rainDim * 0.14, 0.8 - rainDim * 0.08, cachedCN) * cBand * cloudStr;
          if (cDens > 0.01) {
            const qCl = ditherQuant(clamp(cDens, 0, 1), 3, px, py, ditherStr);
            const nearMoon = Math.exp(-distMoon / Math.max(18, moonR * 4.5)) * moonVis * lerp(0.25, 1.0, moonIllum);
            const clR = lerp(lerp(0.11, botCol[0] * 0.95, 0.45), 0.682, nearMoon * 0.65);
            const clG = lerp(lerp(0.106, botCol[1] * 0.95, 0.45), 0.78, nearMoon * 0.65);
            const clB = lerp(lerp(0.22, botCol[2] * 0.95, 0.45), 0.94, nearMoon * 0.65);
            const mixW = qCl * (0.42 + rainDim * 0.28);
            r = lerp(r, clR, mixW);
            g = lerp(g, clG, mixW);
            b = lerp(b, clB, mixW);
          }
        }

        // 7. 지평선 도시 광해 대기 안개
        if (useShader && hazeStr > 0.001 && py <= groundTop && hzRaw > 0.005) {
          const qHz = ditherQuant(clamp(hzRaw, 0, 1), 4, px, py, ditherStr);
          r = lerp(r, hazeCol[0], qHz * 0.62) + hazeCol[0] * qHz * 0.2 * starsRate;
          g = lerp(g, hazeCol[1], qHz * 0.62) + hazeCol[1] * qHz * 0.2 * starsRate;
          b = lerp(b, hazeCol[2], qHz * 0.62) + hazeCol[2] * qHz * 0.2 * starsRate;
        }

        if (surge && py < hor) {
          r = lerp(r, 0.992, 0.09);
          g = lerp(g, 0.839, 0.09);
          b = lerp(b, 0.212, 0.09);
        }

        const idx = (py * viewW + px) * 4;
        data[idx] = clamp(Math.round(r * 255), 0, 255);
        data[idx + 1] = clamp(Math.round(g * 255), 0, 255);
        data[idx + 2] = clamp(Math.round(b * 255), 0, 255);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return { skyCanvas, mixed, hazeCol, moonVis, moonIllum, rainDim, blackout };
  }

  _drawHashStars(ctx, stageCfg, layout, starsRate, animTime) {
    const sky = stageCfg.sky;
    const density = Math.max(1, Math.round(sky.starDensity ?? 12));
    const every = Math.max(1, Math.round(sky.twinkleEvery ?? 4));
    const width = Math.max(1, Math.floor(layout.viewW));
    const cols = Math.max(1, Math.round(width / 180));
    const strato = sky.stratoHeight ?? 340;
    const cover = layout.coverY;
    const rows = Math.max(0, Math.floor((layout.clearTop - cover) / density) + 1);
    const step = Math.floor((animTime * 1000) / Math.max(1, ((sky.twinkleSec ?? 3) * 1000) / 4)) % 4;
    const bright = sky.starColor || '#b9b8c6';
    const dim = sky.starDimColor || '#87869a';

    for (let i = 0; i < rows * cols; i++) {
      const layer = Math.floor(i / cols);
      const sx = gameHash(i, 0) % width;
      const sy = Math.floor(layout.clearTop - 2 - layer * density - (gameHash(i, 1) % density));
      if (sy - 1 < cover) continue;
      if (layout.groundTop - sy < strato && gameUnit(i, 2) >= starsRate) continue;
      const twinkles = (gameHash(i, 3) % every) === 0;
      const st = twinkles ? (step + (gameHash(i, 4) % 4)) % 4 : 0;
      if (st === 2) {
        ctx.fillStyle = dim;
        ctx.fillRect(sx, sy - 1, 1, 1);
        ctx.fillRect(sx + 1, sy, 1, 1);
        ctx.fillRect(sx, sy + 1, 1, 1);
        ctx.fillRect(sx - 1, sy, 1, 1);
      }
      ctx.fillStyle = st === 0 ? dim : bright;
      ctx.fillRect(sx, sy, 1, 1);
    }
  }

  _drawFallbackMoon(ctx, layout, moonVis) {
    if (moonVis < 0.5) return;
    const mx = Math.floor(layout.viewW - 24);
    const my = Math.floor(layout.coverY + 18);
    ctx.fillStyle = 'rgba(255,233,166,0.08)';
    ctx.fillRect(mx - 7, my - 5, 15, 11);
    ctx.fillRect(mx - 5, my - 7, 11, 15);
    ctx.fillStyle = 'rgba(253,214,54,0.18)';
    ctx.fillRect(mx - 5, my - 4, 11, 9);
    ctx.fillRect(mx - 4, my - 5, 9, 11);
    ctx.fillStyle = 'rgba(255,243,196,0.92)';
    const pts = [
      [-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2],
      [-3, -1], [-2, -1], [-1, -1], [-3, 0], [-2, 0], [-1, 0],
      [-3, 1], [-2, 1], [-1, 1], [-2, 2], [-1, 2], [0, 2], [-1, 3], [0, 3], [1, 3],
    ];
    for (const [dx, dy] of pts) ctx.fillRect(mx + dx, my + dy, 1, 1);
  }

  _drawConstellations(ctx, stageCfg, layout, skyMeta, params, panorama = null) {
    const city = stageCfg.cities.find((c) => c.id === params.cityId) ?? stageCfg.cities[0];
    if (!city) {
      this._lastConstellations = [];
      this._hoveredConstellationId = '';
      return;
    }
    const unixUtc = computeUnixForDateAndHour(params.year, params.month, params.day, params.hour, city.tzMin);
    const scrollAzShift = (panorama && panorama.scrollX > 0.5)
      ? -(panorama.scrollX * (360.0 / (panorama.bayWidth * 10.0)))
      : 0;
    const effectiveFacingDeg = ((params.facingDeg + scrollAzShift) % 360 + 360) % 360;
    const projected = projectVisibleConstellations(
      stageCfg.constellations,
      layout.constellationRect,
      city.lat,
      city.lon,
      unixUtc,
      effectiveFacingDeg,
      { x: 0, y: 0 },
    );
    this._lastConstellations = projected;

    const forceAll = Boolean(params.showConstellationGuide) || Boolean(params.showAllLabels);
    const starsRate = skyMeta.mixed.stars;
    if (!forceAll && starsRate < 0.25) {
      this._hoveredConstellationId = '';
      this._constellationReveal = {};
      return;
    }
    if (!projected.length) {
      this._hoveredConstellationId = '';
      return;
    }

    const vis = forceAll ? Math.max(0.75, starsRate) : clamp((starsRate - 0.2) / 0.8, 0, 1);
    const rainMult = params.weather === 'neon_rain' ? 0.35 : 1.0;
    const blackoutMult = skyMeta.blackout > 0.5 ? 1.35 : 1.0;
    const shiftX = Math.round(params.parallax.x * CONSTELLATION_PARALLAX);
    const shiftY = Math.round(params.parallax.y * CONSTELLATION_PARALLAX);
    const maxY = layout.horizonY > layout.coverY + 20 ? layout.horizonY - 10 : layout.viewH;
    const moonC = {
      x: Math.floor(layout.moonBase.x + params.parallax.x * MOON_PARALLAX),
      y: Math.floor(layout.moonBase.y + params.parallax.y * MOON_PARALLAX),
    };

    // 마우스 근처 호버 판정 (별·중심점·연결선 최근접 거리 30px 이내)
    let hoveredId = '';
    if (params.hoverPt && params.hoverPt.y >= layout.coverY && params.hoverPt.y <= maxY) {
      let bestD = 30;
      for (const c of projected) {
        for (const p of c.points) {
          const d = Math.hypot(params.hoverPt.x - (p.x + shiftX), params.hoverPt.y - (p.y + shiftY));
          if (d < bestD) { bestD = d; hoveredId = c.id; }
        }
        const cd = Math.hypot(params.hoverPt.x - (c.center.x + shiftX), params.hoverPt.y - (c.center.y + shiftY));
        if (cd < bestD) { bestD = cd; hoveredId = c.id; }
        for (const [a, b] of c.edges) {
          const pa = c.points[a];
          const pb = c.points[b];
          if (!pa || !pb) continue;
          const sd = pointToSegmentDist(
            params.hoverPt.x, params.hoverPt.y,
            pa.x + shiftX, pa.y + shiftY,
            pb.x + shiftX, pb.y + shiftY,
          );
          if (sd < bestD) { bestD = sd; hoveredId = c.id; }
        }
      }
    }
    this._hoveredConstellationId = hoveredId;

    // 별자리별 독립 reveal 진행도 갱신 (호버 시 0->1 순차 드로잉, 언호버 시 1->0 역순 되감김)
    const activeSet = new Set();
    if (hoveredId) activeSet.add(hoveredId);
    if (params.hoveredChipId) activeSet.add(params.hoveredChipId);
    if (params.pinnedConstellationId) activeSet.add(params.pinnedConstellationId);
    if (forceAll) {
      for (const c of projected) activeSet.add(c.id);
    }
    const prevT = this._lastRevealAnimTime;
    const dt = prevT === null ? 0.016 : clamp(params.animTime - prevT, 0, 0.1);
    this._lastRevealAnimTime = params.animTime;
    stepConstellationReveal(this._constellationReveal, activeSet, dt);

    for (const c of projected) {
      const isCorvus = c.id === 'corvus';
      const rev = clamp(this._constellationReveal[c.id] ?? 0, 0, 1);
      const edgeCount = c.edges.length;
      const trace = computeConstellationTrace(rev, edgeCount);

      // 각 별이 라인 드로잉에 의해 처음 닿는 순서(0..1) 계산
      const starTouch = new Float32Array(c.points.length);
      starTouch.fill(1);
      if (edgeCount > 0) {
        c.edges.forEach(([a, b], ei) => {
          const tStart = ei / edgeCount;
          const tEnd = (ei + 1) / edgeCount;
          if (tStart < starTouch[a]) starTouch[a] = tStart;
          if (tEnd < starTouch[b]) starTouch[b] = tEnd;
        });
      } else {
        starTouch.fill(0);
      }

      // 1. 호버/강조 시에만 라인이 순차적으로 그려지며 빛남 (마우스 치우면 역순으로 지워짐)
      if (trace.p > 0.001 && edgeCount > 0) {
        const lineRgb = hexToRgb01(isCorvus ? '#fdd636' : '#aefbf3');
        const glowRgb = hexToRgb01(isCorvus ? '#ffae52' : '#47f4e9');
        const coreAlpha = clamp((0.35 + 0.55 * trace.glowProg) * vis * rainMult * blackoutMult, 0, 0.92);
        const haloAlpha = clamp(0.28 * trace.glowProg * vis * rainMult * blackoutMult, 0, 0.42);
        const fullCount = Math.floor(trace.scaledEdges);
        const partialFrac = trace.scaledEdges - fullCount;

        let tipX = null;
        let tipY = null;

        for (let ei = 0; ei < edgeCount; ei++) {
          if (ei > fullCount) break;
          const segT = ei < fullCount ? 1.0 : partialFrac;
          if (segT <= 0.005) continue;
          const [a, b] = c.edges[ei];
          const pa = c.points[a];
          const pb = c.points[b];
          if (!pa || !pb) continue;
          const ax = pa.x + shiftX;
          const ay = pa.y + shiftY;
          const bx = lerp(ax, pb.x + shiftX, segT);
          const by = lerp(ay, pb.y + shiftY, segT);
          if ((ay < layout.coverY && by < layout.coverY) || (ay > maxY && by > maxY)) continue;

          // 외곽 발광 라인 (additive glow)
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = rgbCss(glowRgb, haloAlpha);
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(ax + 0.5, ay + 0.5);
          ctx.lineTo(bx + 0.5, by + 0.5);
          ctx.stroke();
          ctx.restore();

          // 중심 선명 라인
          ctx.strokeStyle = rgbCss(lineRgb, coreAlpha);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(ax) + 0.5, Math.round(ay) + 0.5);
          ctx.lineTo(Math.round(bx) + 0.5, Math.round(by) + 0.5);
          ctx.stroke();

          if (ei === fullCount && segT < 0.995) {
            tipX = Math.round(bx);
            tipY = Math.round(by);
          }
        }

        // 선이 그려지거나 역순으로 회수되는 끝점의 빛나는 별빛 스파크
        if (trace.sparkActive && tipX !== null && tipY !== null && tipY >= layout.coverY && tipY <= maxY) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = rgbCss(glowRgb, 0.55);
          ctx.fillRect(tipX - 1, tipY, 3, 1);
          ctx.fillRect(tipX, tipY - 1, 1, 3);
          ctx.fillStyle = isCorvus ? '#fff3c4' : '#ffffff';
          ctx.fillRect(tipX, tipY, 1, 1);
          ctx.restore();
        }
      }

      // 2. 별자리 구성 별들 — 평소에는 밤하늘에 은은히 떠 있다가 선이 닿는 순서대로 환하게 점화(역순 소등)
      for (let i = 0; i < c.points.length; i++) {
        const px = Math.round(c.points[i].x + shiftX);
        const py = Math.round(c.points[i].y + shiftY);
        if (px < 1 || px >= layout.viewW - 1 || py < layout.coverY + 1 || py > maxY) continue;
        if (skyMeta.moonVis > 0.5 && Math.hypot(px - moonC.x, py - moonC.y) < 12) continue;
        const mag = c.mags[i];
        const ignite = trace.p <= 0.001
          ? 0
          : smoothstep(starTouch[i] * 0.72, Math.min(1.0, starTouch[i] * 0.72 + 0.24), trace.p);

        const baseStarA = clamp((0.48 + (1 - clamp((mag + 1) / 5, 0, 1)) * 0.42) * vis * rainMult, 0.16, 0.92);
        const starA = clamp(baseStarA + ignite * 0.35, 0.16, 1.0);
        const baseRgb = hexToRgb01(c.tints[i]);
        const hiRgb = hexToRgb01(isCorvus ? '#fdd636' : '#aefbf3');
        const col01 = ignite > 0.01 ? rgb01Lerp(baseRgb, hiRgb, ignite * (isCorvus ? 0.85 : 0.55)) : baseRgb;

        // 점화 시 3x3 미세 발광 후광
        if (ignite > 0.15) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = rgbCss(hiRgb, ignite * 0.26 * vis);
          ctx.fillRect(px - 1, py - 1, 3, 3);
          ctx.restore();
        }

        // 1등성 또는 점화된 별의 4갈래 십자 광채
        const crossA = mag <= 1.2 ? Math.max(starA * 0.42, ignite * 0.72) : (ignite > 0.2 ? ignite * 0.65 : 0);
        if (crossA > 0.04) {
          ctx.fillStyle = rgbCss(col01, crossA);
          ctx.fillRect(px, py - 1, 1, 1);
          ctx.fillRect(px + 1, py, 1, 1);
          ctx.fillRect(px, py + 1, 1, 1);
          ctx.fillRect(px - 1, py, 1, 1);
        }
        ctx.fillStyle = rgbCss(ignite > 0.5 ? [1, 0.98, 0.92] : col01, starA);
        ctx.fillRect(px, py, 1, 1);
      }

      // 3. 라인이 그려지며 빛남과 동시에 이름이 서서히 떠오름 (마우스 치우면 역순으로 먼저 서서히 사라짐)
      const labelAlpha = params.showAllLabels ? Math.max(trace.nameProg, trace.glowProg) : trace.nameProg;
      if (labelAlpha > 0.01) {
        ctx.font = 'bold 8px "Malgun Gothic", sans-serif';
        const tw = ctx.measureText(c.name).width;
        let lx = clamp(c.center.x + shiftX - tw * 0.5, 4, Math.max(4, layout.viewW - tw - 4));
        let ly = clamp(c.center.y + shiftY - 6, layout.coverY + 10, maxY - 3);
        const bandTop = layout.clearTop - 4;
        const bandBot = layout.clearTop + 42;
        if (layout.clearTop > layout.coverY + 24 && ly >= bandTop && ly - 9 <= bandBot) {
          ly = c.center.y <= (bandTop + bandBot) * 0.5 ? Math.max(layout.coverY + 10, bandTop - 4) : Math.min(maxY - 3, bandBot + 10);
        }
        const floatDy = (1 - labelAlpha) * 3.0;
        lx = Math.round(lx);
        ly = Math.round(ly + floatDy);
        ctx.fillStyle = `rgba(13,12,39,${(0.88 * labelAlpha).toFixed(3)})`;
        ctx.fillText(c.name, lx + 1, ly + 1);
        ctx.fillStyle = isCorvus
          ? `rgba(253,214,54,${(0.96 * labelAlpha).toFixed(3)})`
          : `rgba(174,251,243,${(0.95 * labelAlpha).toFixed(3)})`;
        ctx.fillText(c.name, lx, ly);
      }
    }
  }

  _drawParallaxSkylines(ctx, stageCfg, zone, layout, skyMeta, params, panorama = null) {
    const baseY = Math.floor(layout.horizonY);
    const skirtBot = layout.groundTop > baseY ? Math.floor(layout.groundTop) : layout.viewH;
    const skirtH = Math.max(2, skirtBot - baseY);
    const blackout = skyMeta.blackout > 0.5;
    const hazeMult = blackout ? 0 : (stageCfg.sky.horizonHaze ?? 0.55);
    const hazeCol = skyMeta.hazeCol;
    const zSeed = zoneStringSeed(zone.id, 23);
    const blinkOn = (Math.floor(params.animTime * 1.4) % 2) === 0;
    const w = layout.viewW;
    const isWide = Boolean(panorama && !panorama.isCompact);
    const cityClipL = isWide ? Math.max(0, Math.floor(panorama.unlockedLeftX)) : 0;
    if (cityClipL >= w) return;
    ctx.save();
    if (cityClipL > 0) {
      ctx.beginPath();
      ctx.rect(cityClipL, 0, w - cityClipL, layout.viewH);
      ctx.clip();
    }
    const scrollOff = isWide ? panorama.scrollX : 0;

    // Layer 1: 최원경 메가-타워 (0.28)
    const shift1 = Math.round(params.parallax.x * LAYER1_PARALLAX + scrollOff * LAYER1_PARALLAX);
    const farBase = rgb01Lerp(hexToRgb01('#161533'), hazeCol, 0.55);
    const farCol = rgbCss(farBase, 0.84);
    const farTop = rgbCss(lighten01(farBase, 0.08), 0.45);
    let x1 = -SKY_PARALLAX_OVERSCAN;
    let i1 = 0;
    while (x1 < w + SKY_PARALLAX_OVERSCAN) {
      const h1 = gameHash(zSeed + i1 * 13 + 7, 0);
      const h2 = gameHash(zSeed + i1 * 19 + 3, 1);
      const bw = 13 + (h1 % 15);
      const bh = 30 + (h2 % 38);
      const dx = Math.round(x1 + shift1);
      if (dx + bw > 0 && dx < w) {
        const cl = Math.max(0, dx);
        const cr = Math.min(w, dx + bw);
        const ty = baseY - bh;
        ctx.fillStyle = farCol;
        ctx.fillRect(cl, ty, cr - cl, bh + skirtH);
        ctx.fillStyle = farTop;
        ctx.fillRect(cl, ty, cr - cl, 1);
        if ((h1 % 3) === 0 && bw >= 16) {
          const cw = Math.max(4, Math.floor(bw * 0.5));
          const cx = Math.floor(dx + (bw - cw) * 0.5);
          if (cx >= 0 && cx + cw <= w) {
            ctx.fillStyle = farCol;
            ctx.fillRect(cx, ty - 6, cw, 6);
            const ax = Math.floor(cx + cw * 0.5);
            ctx.fillRect(ax, ty - 14, 1, 8);
            if (!blackout && blinkOn === ((i1 % 2) === 0)) {
              ctx.fillStyle = 'rgba(245,91,166,0.55)';
              ctx.fillRect(ax, ty - 15, 1, 1);
            }
          }
        }
      }
      x1 += bw + (h2 % 5);
      i1++;
    }

    // Depth Haze A
    if (hazeMult > 0.01) {
      ctx.fillStyle = rgbCss(hazeCol, 0.08 * hazeMult);
      ctx.fillRect(0, baseY - 38, w, 18);
      ctx.fillStyle = rgbCss(hazeCol, 0.14 * hazeMult);
      ctx.fillRect(0, baseY - 20, w, 20 + skirtH);
    }

    // Layer 2: 중원경 네온 스카이라인 (0.56)
    const shift2 = Math.round(params.parallax.x * LAYER2_PARALLAX + scrollOff * LAYER2_PARALLAX);
    const midBase = rgb01Lerp(hexToRgb01('#161530'), hazeCol, 0.26);
    const midCol = rgbCss(midBase, 0.94);
    const rimAlpha = skyMeta.moonVis > 0.5 ? (0.14 + 0.22 * skyMeta.moonIllum) * skyMeta.mixed.stars : 0;
    const rimCol = `rgba(174,251,243,${rimAlpha.toFixed(3)})`;
    const rimSideCol = `rgba(174,251,243,${(rimAlpha * 0.75).toFixed(3)})`;
    let x2 = -SKY_PARALLAX_OVERSCAN;
    let i2 = 0;
    while (x2 < w + SKY_PARALLAX_OVERSCAN) {
      const h1 = gameHash(zSeed + i2 * 29 + 101, 0);
      const h2 = gameHash(zSeed + i2 * 37 + 211, 1);
      const bw = 15 + (h1 % 16);
      const bh = 17 + (h2 % 23);
      const dx = Math.round(x2 + shift2);
      if (dx + bw > 0 && dx < w) {
        const cl = Math.max(0, dx);
        const cr = Math.min(w, dx + bw);
        const ty = baseY - bh;
        ctx.fillStyle = midCol;
        ctx.fillRect(cl, ty, cr - cl, bh + skirtH);
        if (rimAlpha > 0.02) {
          ctx.fillStyle = rimCol;
          ctx.fillRect(cl, ty, cr - cl, 1);
          if (dx + bw - 1 >= 0 && dx + bw - 1 < w) {
            ctx.fillStyle = rimSideCol;
            ctx.fillRect(dx + bw - 1, ty, 1, Math.min(7, bh));
          }
        }
        if ((h2 % 3) === 0 && bw >= 18) {
          const bx = Math.floor(dx + 3);
          if (bx >= 0 && bx + 5 <= w) {
            ctx.fillStyle = midCol;
            ctx.fillRect(bx, ty - 3, 5, 3);
          }
        }
        if (!blackout && (h1 % 4) === 0 && bw >= 16) {
          const nx = Math.max(0, dx + 2);
          const nr = Math.min(w, dx + bw - 2);
          if (nr - nx >= 4) {
            ctx.fillStyle = (h2 % 2) === 0 ? 'rgba(245,91,166,0.30)' : 'rgba(71,244,233,0.28)';
            ctx.fillRect(nx, ty + 2, nr - nx, 1);
          }
        }
        if (!blackout) {
          for (let wy = ty + 5; wy < baseY - 3; wy += 5) {
            for (let wx = dx + 3; wx < dx + bw - 3; wx += 5) {
              if (wx >= 0 && wx + 2 <= w) {
                const wh = gameHash(Math.trunc(x2) * 17 + wy * 31 + i2, 2) % 5;
                if (wh === 0) { ctx.fillStyle = 'rgba(253,214,54,0.26)'; ctx.fillRect(wx, wy, 2, 1); }
                else if (wh === 1) { ctx.fillStyle = 'rgba(71,244,233,0.28)'; ctx.fillRect(wx, wy, 2, 1); }
              }
            }
          }
        }
      }
      x2 += bw + (h1 % 4);
      i2++;
    }

    // 원경 4량 네온 모노레일
    if (!blackout && skyMeta.mixed.stars >= 0.2) {
      const railY = baseY - 14;
      const spanX = w + 120;
      const tx = fposmod(params.animTime * 11.0 + (zSeed % 97), spanX) - 40 + shift2;
      if (tx > -16 && tx < w + 4) {
        for (let car = 0; car < 4; car++) {
          const cx = Math.floor(tx + car * 4);
          if (cx >= 0 && cx + 2 <= w) {
            ctx.fillStyle = car === 3 ? 'rgba(71,244,233,0.55)' : 'rgba(253,214,54,0.42)';
            ctx.fillRect(cx, railY, 2, 1);
          }
        }
      }
    }

    // Depth Haze B
    if (hazeMult > 0.01) {
      ctx.fillStyle = rgbCss(hazeCol, 0.14 * hazeMult);
      ctx.fillRect(0, baseY - 10, w, 12 + skirtH);
    }
    ctx.restore();
  }

  _drawProceduralRoofsRange(ctx, seedVal, heightScale, baseRgb, fromX, toX, layout, drawAntennas, shiftX, blackout, blinkPhase) {
    const edgeCss = rgbCss(lighten01(baseRgb, 0.14), 1);
    const baseCss = rgbCss(baseRgb, 1);
    const roofTop = layout.roofTop;
    const roofH = layout.roofH;
    const w = layout.viewW;
    let x = fromX;
    let idx = 0;

    while (x < toX) {
      const h1 = gameHash(seedVal + idx, 1);
      const h2 = gameHash(seedVal + idx, 2);
      let bw = 16 + (h1 % 18);
      if (x + bw > toX) bw = toX - x;
      const drawX = Math.round(x + shiftX);
      const drawR = drawX + bw;
      if (drawR <= 0 || drawX >= w) { x += bw; idx++; continue; }
      const cl = Math.max(0, drawX);
      const cr = Math.min(w, drawR);
      const cw = cr - cl;
      const bh = Math.round(roofH * heightScale * (0.35 + (h2 % 65) / 100));
      const top = roofTop + roofH - bh;
      ctx.fillStyle = baseCss;
      ctx.fillRect(cl, top, cw, bh);
      ctx.fillStyle = edgeCss;
      ctx.fillRect(cl, top, cw, 1);

      if (drawAntennas && (h1 % 3) === 0 && bw >= 16) {
        const ax = Math.floor(drawX + bw * 0.5);
        if (ax >= 0 && ax < w) {
          const ah = 4 + (h2 % 7);
          ctx.fillStyle = edgeCss;
          ctx.fillRect(ax, top - ah, 1, ah);
          if (!blackout && (h2 % 2) === 0 && ((blinkPhase + idx) % 4) < 2) {
            ctx.fillStyle = ROOF_NEON_COLORS[0];
            ctx.fillRect(ax, top - ah, 1, 1);
          }
        }
      }
      if (!blackout && (h2 % 4) === 0 && bw >= 16 && bh >= 24) {
        const neonHex = ROOF_NEON_COLORS[h1 % ROOF_NEON_COLORS.length];
        const neonRgb = hexToRgb01(neonHex);
        const nw = Math.min(bw - 4, 6 + (h2 % 8));
        const nx = Math.floor(drawX + (bw - nw) * 0.5);
        const ny = top + 4;
        if (nx >= 1 && nx + nw <= w - 1) {
          const glowA = ((blinkPhase + idx) % 4) < 2 ? 0.28 : 0.16;
          ctx.fillStyle = rgbCss(neonRgb, glowA);
          ctx.fillRect(nx - 1, ny - 1, nw + 2, 5);
          ctx.fillStyle = neonHex;
          ctx.fillRect(nx, ny, nw, 3);
        }
      }
      if (!blackout) {
        let rowI = 0;
        for (let wy = top + 11; wy + 2 < roofTop + roofH - 4; wy += 6) {
          let colI = 0;
          for (let wx = drawX + 3; wx + 2 < drawX + bw - 2; wx += 5) {
            if (wx >= 0 && wx + 2 <= w) {
              const wh = gameHash(seedVal + idx * 31 + rowI * 7 + colI, 5);
              if ((wh % 5) === 0) {
                ctx.fillStyle = (wh % 2) === 0 ? 'rgba(253,214,54,0.75)' : 'rgba(71,244,233,0.55)';
                ctx.fillRect(wx, wy, 2, 2);
              }
            }
            colI++;
          }
          rowI++;
        }
      }
      x += bw;
      idx++;
    }
  }

  _drawZoneGlows(ctx, stageCfg, bayZone, left, top, blackout, animTime) {
    if (blackout || !bayZone?.glows?.length) return;
    const glowStrength = stageCfg.sky.glowStrength ?? 0.3;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    bayZone.glows.forEach((g, idx) => {
      const phase = fposmod(idx * 0.37 + 0.13, 1.0) * 31.4159;
      const breathe = 1.0 - 0.14 * (0.5 + 0.5 * Math.sin(animTime * 2.6 + phase));
      const cx = left + g.x;
      const cy = top + g.y;
      const r = g.radius * 1.45;
      const rgb = hexToRgb01(g.color);
      const alpha = clamp(glowStrength * 1.15 * breathe, 0, 0.9);
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, rgbCss(rgb, alpha));
      grad.addColorStop(0.45, rgbCss(rgb, alpha * 0.42));
      grad.addColorStop(1, rgbCss(rgb, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(Math.floor(cx - r), Math.floor(cy - r), Math.ceil(r * 2), Math.ceil(r * 2));
    });
    ctx.restore();
  }

  _drawRoofsAndGlows(ctx, stageCfg, zone, layout, skyMeta, params, imgs, panorama = null) {
    const blackout = skyMeta.blackout > 0.5;
    const tint = hexToRgb01(zone.roofColor || '#1f2536');
    const zSeed = zoneStringSeed(zone.id, 17);
    const blinkPhase = Math.floor(params.animTime / 0.45) % 8;
    const shiftX = Math.round(clamp(params.parallax.x * FAR_ROOF_PARALLAX, -SKY_PARALLAX_OVERSCAN, SKY_PARALLAX_OVERSCAN));
    const isWide = Boolean(panorama && !panorama.isCompact && panorama.bays?.length > 1);

    if (!isWide) {
      if (params.layers.skylines) {
        this._drawProceduralRoofsRange(ctx, zSeed, 0.85, darken01(tint, 0.18), -SKY_PARALLAX_OVERSCAN, layout.viewW + SKY_PARALLAX_OVERSCAN, layout, true, shiftX, blackout, blinkPhase);
      }

      const backImg = imgs.roofBack;
      if (params.layers.roofBack) {
        if (backImg) {
          const left = Math.floor((layout.viewW - backImg.width) * 0.5);
          const top = layout.groundTop - backImg.height;
          ctx.drawImage(backImg, left, top);
          this._drawZoneGlows(ctx, stageCfg, zone, left, top, blackout, params.animTime);
        } else {
          this._drawProceduralRoofsRange(ctx, zSeed + 101, 0.62, tint, 0, layout.viewW, layout, false, 0, blackout, blinkPhase);
        }
      }

      if (!blackout && params.layers.roofBack && params.layers.roofFront) {
        const hazeMult = stageCfg.sky.horizonHaze ?? 0.55;
        if (hazeMult > 0.01) {
          const hCol = lighten01(tint, 0.18);
          const bandH = Math.min(26, layout.roofH * 0.42);
          const baseY = layout.groundTop - bandH;
          ctx.fillStyle = rgbCss(hCol, 0.07 * hazeMult);
          ctx.fillRect(0, Math.floor(baseY), layout.viewW, Math.floor(bandH * 0.45));
          ctx.fillStyle = rgbCss(hCol, 0.13 * hazeMult);
          ctx.fillRect(0, Math.floor(baseY + Math.floor(bandH * 0.45)), layout.viewW, Math.ceil(bandH * 0.55));
        }
      }

      if (params.layers.roofFront) {
        if (imgs.roofFront) {
          const leftF = Math.floor((layout.viewW - imgs.roofFront.width) * 0.5);
          ctx.drawImage(imgs.roofFront, leftF, layout.groundTop - imgs.roofFront.height);
          if (layout.viewW > imgs.roofFront.width) {
            if (leftF > 0) this._drawProceduralRoofsRange(ctx, zSeed + 211, 0.62, lighten01(tint, 0.06), 0, leftF, layout, false, 0, blackout, blinkPhase);
            const rightF = leftF + imgs.roofFront.width;
            if (rightF < layout.viewW) this._drawProceduralRoofsRange(ctx, zSeed + 264, 0.62, lighten01(tint, 0.06), rightF, layout.viewW, layout, false, 0, blackout, blinkPhase);
          }
        } else if (backImg && layout.viewW > backImg.width) {
          const cL = Math.floor((layout.viewW - backImg.width) * 0.5);
          const cR = cL + backImg.width;
          if (cL > 0) this._drawProceduralRoofsRange(ctx, zSeed + 211, 0.62, lighten01(tint, 0.06), 0, cL, layout, false, 0, blackout, blinkPhase);
          if (cR < layout.viewW) this._drawProceduralRoofsRange(ctx, zSeed + 264, 0.62, lighten01(tint, 0.06), cR, layout.viewW, layout, false, 0, blackout, blinkPhase);
        }
      }
      return;
    }

    // 와이드 파노라마 다중 베이 지붕 합성 (우측 홈 + 좌측 해금 구역 순차 전개 + 미해금 평탄화 프론티어)
    const cityClipL = Math.max(0, Math.floor(panorama.unlockedLeftX));
    if (params.layers.skylines && cityClipL < layout.viewW) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(cityClipL, 0, layout.viewW - cityClipL, layout.viewH);
      ctx.clip();
      this._drawProceduralRoofsRange(ctx, zSeed, 0.85, darken01(tint, 0.18), cityClipL - SKY_PARALLAX_OVERSCAN, layout.viewW + SKY_PARALLAX_OVERSCAN, layout, true, shiftX, blackout, blinkPhase);
      ctx.restore();
    }

    const zoneMap = new Map(stageCfg.zones.map((z) => [z.id, z]));
    if (params.layers.roofBack) {
      for (const bay of panorama.bays) {
        if (bay.right <= 0 || bay.left >= layout.viewW) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(Math.max(0, Math.floor(bay.left)), 0, Math.min(layout.viewW, Math.ceil(bay.right)) - Math.max(0, Math.floor(bay.left)), layout.groundTop);
        ctx.clip();
        if (bay.unlocked) {
          const bayZone = zoneMap.get(bay.zoneId) ?? zone;
          const bImg = imgs.roofBacks?.[bay.zoneId] ?? (bay.zoneId === zone.id ? imgs.roofBack : null);
          if (bImg) {
            const left = Math.floor(bay.centerX - bImg.width * 0.5);
            const top = layout.groundTop - bImg.height;
            ctx.drawImage(bImg, left, top);
            this._drawZoneGlows(ctx, stageCfg, bayZone, left, top, blackout, params.animTime);
          } else {
            const bTint = hexToRgb01(bayZone.roofColor || '#1f2536');
            this._drawProceduralRoofsRange(ctx, zoneStringSeed(bayZone.id, 17) + 101, 0.62, bTint, bay.left, bay.right, layout, false, 0, blackout, blinkPhase);
          }
        } else if (imgs.frontierBack) {
          const left = Math.floor(bay.centerX - imgs.frontierBack.width * 0.5);
          ctx.drawImage(imgs.frontierBack, left, layout.groundTop - imgs.frontierBack.height);
        }
        ctx.restore();
      }
    }

    if (!blackout && params.layers.roofBack && params.layers.roofFront && cityClipL < layout.viewW) {
      const hazeMult = stageCfg.sky.horizonHaze ?? 0.55;
      if (hazeMult > 0.01) {
        const hCol = lighten01(tint, 0.18);
        const bandH = Math.min(26, layout.roofH * 0.42);
        const baseY = layout.groundTop - bandH;
        ctx.fillStyle = rgbCss(hCol, 0.07 * hazeMult);
        ctx.fillRect(cityClipL, Math.floor(baseY), layout.viewW - cityClipL, Math.floor(bandH * 0.45));
        ctx.fillStyle = rgbCss(hCol, 0.13 * hazeMult);
        ctx.fillRect(cityClipL, Math.floor(baseY + Math.floor(bandH * 0.45)), layout.viewW - cityClipL, Math.ceil(bandH * 0.55));
      }
    }

    if (params.layers.roofFront) {
      for (const bay of panorama.bays) {
        if (bay.right <= 0 || bay.left >= layout.viewW) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(Math.max(0, Math.floor(bay.left)), 0, Math.min(layout.viewW, Math.ceil(bay.right)) - Math.max(0, Math.floor(bay.left)), layout.groundTop);
        ctx.clip();
        if (bay.unlocked) {
          const fImg = imgs.roofFronts?.[bay.zoneId] ?? (bay.zoneId === zone.id ? imgs.roofFront : null);
          if (fImg) {
            const leftF = Math.floor(bay.centerX - fImg.width * 0.5);
            ctx.drawImage(fImg, leftF, layout.groundTop - fImg.height);
          }
        } else if (imgs.frontierFront) {
          const leftF = Math.floor(bay.centerX - imgs.frontierFront.width * 0.5);
          ctx.drawImage(imgs.frontierFront, leftF, layout.groundTop - imgs.frontierFront.height);
        }
        ctx.restore();
      }
    }
  }

  _drawPanoramaGroundDetails(ctx, layout, panorama, blackout, isSnow) {
    const gTop = layout.groundTop;
    const h = layout.groundH;
    const w = layout.viewW;
    const unlockedLeft = panorama.unlockedLeftX;
    const clipRect = (x, y, rw, rh, clipL, clipR, col) => {
      const lx = Math.max(clipL, x);
      const rx = Math.min(clipR, x + rw);
      const ty = Math.max(0, y);
      const by = Math.min(h, y + rh);
      if (rx > lx && by > ty) {
        ctx.fillStyle = col;
        ctx.fillRect(Math.floor(lx), Math.floor(gTop + ty), Math.ceil(rx - lx), Math.ceil(by - ty));
      }
    };
    const CURBS = {
      alley: ['#634471', '#3a2d55'],
      bazaar: ['#a75747', '#4c253e'],
      harbor: ['#0c8a82', '#242251'],
      neon_row: ['#4e3e72', '#242251'],
      clocktower: ['#634471', '#3a2d55'],
      skyline: ['#6772b6', '#3a3874'],
      subway: ['#87869a', '#3a2d55'],
      greenhouse: ['#1fb3a8', '#0b666c'],
    };
    let neighborZid = 'alley';
    for (const b of panorama.bays) {
      if (b.unlocked && Math.abs(b.left - unlockedLeft) <= 1.5) {
        neighborZid = b.zoneId || 'alley';
        break;
      }
    }

    for (let bi = 0; bi < panorama.bays.length; bi++) {
      const bay = panorama.bays[bi];
      if (bay.right <= 0 || bay.left >= w) continue;
      const clipL = Math.max(0, bay.left);
      const clipR = Math.min(w, bay.right);
      if (clipR <= clipL) continue;
      const spanW = bay.right - bay.left;
      if (bay.unlocked) {
        const zid = bay.zoneId || 'alley';
        if (bi > 0 || zid !== 'alley') {
          const [rim, body] = CURBS[zid] || CURBS.alley;
          clipRect(bay.left, 0, spanW, 1, clipL, clipR, rim);
          clipRect(bay.left, 1, spanW, 4, clipL, clipR, body);
          clipRect(bay.left, 5, spanW, 1, clipL, clipR, '#0d0c27');
          if (zid === 'neon_row' && !blackout) {
            for (let ti = 0; ti < 10; ti += 2) {
              clipRect(bay.left + ti * 18 + 3, 2, 10, 1, clipL, clipR, ti % 4 === 0 ? 'rgba(245,91,166,0.65)' : 'rgba(71,244,233,0.65)');
            }
          } else if (zid === 'subway') {
            for (let ti = 0; ti < 22; ti++) {
              clipRect(bay.left + 3 + ti * 8, 2, 5, 1, clipL, clipR, '#c08848');
            }
          } else if (zid === 'skyline' && !blackout) {
            for (let si = 0; si < 6; si++) {
              clipRect(bay.left + si * 30 + 12, 2, 4, 1, clipL, clipR, si % 2 === 0 ? 'rgba(71,244,233,0.72)' : 'rgba(253,214,54,0.72)');
            }
          } else if (zid === 'clocktower') {
            for (let ci = 0; ci < 12; ci += 2) {
              clipRect(bay.left + ci * 15 + 6, 2, 2, 2, clipL, clipR, '#c08848');
            }
          } else if (zid === 'greenhouse') {
            for (let mi = 0; mi < 9; mi += 2) {
              clipRect(bay.left + mi * 20 + 4, 1, 7, 2, clipL, clipR, '#0c8a82');
            }
          }
        }
        if (bi > 0) {
          const sx = Math.floor(bay.right);
          if (sx >= 1 && sx < w - 1) {
            ctx.fillStyle = '#0d0c27';
            ctx.fillRect(sx - 1, gTop, 1, h);
            ctx.fillStyle = 'rgba(78,62,114,0.45)';
            ctx.fillRect(sx, gTop + 1, 1, Math.max(1, h - 4));
          }
        }
      } else {
        // 미해금 외곽 비포장 자갈길
        clipRect(bay.left, 0, spanW, 1, clipL, clipR, '#2c2749');
        clipRect(bay.left, 1, spanW, Math.max(1, h - 5), clipL, clipR, '#1c1b37');
        clipRect(bay.left, Math.max(6, h - 4), spanW, 4, clipL, clipR, '#0d0c27');
        const isEdge = unlockedLeft > 0.5 && Math.abs(bay.right - unlockedLeft) <= 1.5;
        if (isEdge) {
          const edgeX = Math.floor(bay.right);
          const [rim, body] = CURBS[neighborZid] || CURBS.alley;
          clipRect(edgeX - 9, 0, 9, 1, clipL, clipR, rim);
          clipRect(edgeX - 7, 1, 7, 4, clipL, clipR, body);
          clipRect(edgeX - 4, 6, 4, 6, clipL, clipR, '#2c2749');
          clipRect(edgeX - 1, 0, 1, h, clipL, clipR, '#0d0c27');
        }
        const cell = 12;
        const startC = Math.floor((clipL - layout.homeLeft) / cell);
        const endC = Math.ceil((clipR - layout.homeLeft) / cell);
        for (let ci = startC; ci <= endC; ci++) {
          const h1 = gameHash(ci + 1000, 41);
          const h2 = gameHash(ci + 1000, 59);
          const gx = Math.floor(layout.homeLeft + ci * cell + (h1 % cell));
          if (gx < clipL || gx >= clipR - 2) continue;
          const gy = 6 + (h2 % 13);
          const pcol = h1 % 3 === 0 ? '#242251' : (h1 % 3 === 1 ? '#2c2749' : '#3a2d55');
          clipRect(gx, gy, h2 % 2 === 0 ? 2 : 1, 1, clipL, clipR, pcol);
          if ((h1 % 3) === 0 && (!isEdge || gx < Math.floor(bay.right) - 14)) {
            const gcol = isSnow ? '#aefbf3' : (h2 % 2 === 0 ? '#0b666c' : '#0c8a82');
            clipRect(gx, 0, 1, 2, clipL, clipR, gcol);
          }
        }
      }
    }
  }

  _drawWorldInfra(ctx, stageCfg, layout, panorama, skyMeta, params, imgs) {
    const infraList = stageCfg.worldInfra ?? [];
    if (!infraList.length || !panorama || panorama.isCompact || panorama.bays.length <= 1) return;
    const infraByZone = new Map(infraList.map((r) => [r.zoneId, r]));
    const zoneMap = new Map(stageCfg.zones.map((z) => [z.id, z]));
    const blackout = skyMeta.blackout > 0.5;
    const gTop = layout.groundTop;
    const w = layout.viewW;
    const animT = params.animTime;
    const towerVShift = Math.min(0, layout.poleH - 350);
    const wireSag = stageCfg.panorama?.wireSagPx ?? 16;
    const wireRows = stageCfg.panorama?.poleTopWireRows ?? [19, 25, 32];
    const topHalfW = imgs.poleTop ? imgs.poleTop.width * 0.5 : 90;
    const homeWireX = Math.floor(layout.homeCenterX - topHalfW);

    let prevWires = wireRows.map((ry) => ({
      x: homeWireX,
      y: Math.floor(layout.poleTop - layout.poleTopRise + ry),
    }));
    let prevUnlocked = true;
    const wireSpans = [];

    const drawClipped = (x, y, rw, rh, col) => {
      if (y >= gTop || x + rw <= 0 || x >= w) return;
      const ch = Math.min(rh, gTop - y);
      if (ch <= 0) return;
      ctx.fillStyle = col;
      ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(rw), Math.ceil(ch));
    };

    const drawPixelArc = (cx, cy, rad, col) => {
      ctx.fillStyle = col;
      for (const side of [-1, 1]) {
        for (let i = 0; i <= 8; i++) {
          const ang = lerp(-0.68, 0.68, i / 8);
          const px = Math.floor(cx + side * Math.cos(ang) * rad);
          const py = Math.floor(cy + Math.sin(ang) * rad);
          if (px >= 0 && px < w && py >= 0 && py < gTop) ctx.fillRect(px, py, 1, 1);
        }
      }
    };

    const drawSeam = (rightBay, leftBay) => {
      const seamX = leftBay.right;
      if (seamX < -24 || seamX > w + 24) return;
      let chosen = '';
      for (const pz of ['subway', 'greenhouse', 'harbor']) {
        if (leftBay.zoneId === pz || rightBay.zoneId === pz) {
          chosen = infraByZone.get(pz)?.seamAsset || '';
          break;
        }
      }
      if (!chosen) chosen = infraByZone.get(leftBay.zoneId)?.seamAsset || '';
      const stex = chosen ? imgs.seams?.[chosen] : null;
      if (stex) {
        ctx.drawImage(stex, Math.floor(seamX - stex.width * 0.5), Math.floor(gTop - stex.height));
      }
    };

    const pushSpan = (fromList, toList, powered, zid) => {
      const n = Math.min(fromList.length, toList.length);
      const strands = [];
      for (let wi = 0; wi < n; wi++) {
        const a = fromList[wi];
        const b = toList[wi];
        const dx = Math.abs(a.x - b.x);
        const dy = Math.abs(a.y - b.y);
        const distRatio = clamp(dx / 140.0, 0.25, 1.35);
        const strandSag = wireSag * distRatio * (0.85 + wi * 0.22);
        const pts = catenaryPoints(a.x, a.y, b.x, b.y, strandSag, 14);
        const gentle = dx >= 60 && (dy / Math.max(1, dx)) <= 0.45;
        strands.push({ a, b, strandSag, pts, gentle });
      }
      wireSpans.push({ powered, zoneId: zid, strands });
    };

    for (let i = 1; i < panorama.bays.length; i++) {
      const bay = panorama.bays[i];
      if (bay.unlocked) {
        drawSeam(panorama.bays[i - 1], bay);
        const row = infraByZone.get(bay.zoneId);
        if (row) {
          const tex = imgs.infras?.[row.assetId];
          const texW = tex ? tex.width : 52;
          const texH = tex ? tex.height : 298;
          const cx = Math.floor(bay.left + row.offsetX);
          const topY = Math.floor(gTop - texH - towerVShift);
          const drawLeft = Math.floor(cx - texW * 0.5);
          if (tex && drawLeft + texW > 0 && drawLeft < w) {
            const visH = Math.min(texH, gTop - topY);
            if (visH > 1) ctx.drawImage(tex, 0, 0, texW, visH, drawLeft, topY, texW, visH);
          }

          // 구역별 시그니처 구조물 애니메이션 FX (world_infra_layer.gd 1:1)
          if (!blackout && drawLeft + texW > -20 && drawLeft < w + 20) {
            const bx = drawLeft + row.beaconX;
            const by = topY + row.beaconY;
            switch (row.fxKind) {
              case 'lamp': {
                const p = 0.5 + 0.5 * Math.sin(animT * 2.1);
                drawClipped(bx - 1, by, 3, 2, `rgba(253,228,150,${(0.75 + p * 0.25).toFixed(2)})`);
                drawClipped(bx - 2, by + 2, 5, 2, `rgba(253,214,54,${(0.34 + p * 0.14).toFixed(2)})`);
                break;
              }
              case 'festoon': {
                const ph = Math.floor(animT * 2.6) % 2;
                for (const dx of [-19, 19]) {
                  const hot = (dx > 0) === (ph === 0);
                  drawClipped(cx + dx - 1, topY + 31, 3, 4, hot ? 'rgba(245,243,240,0.72)' : 'rgba(253,214,54,0.38)');
                }
                for (let bi = 0; bi < 5; bi++) {
                  const fbx = cx - 14 + bi * 7;
                  const fby = topY + 25 + (bi === 2 ? 2 : (bi === 1 || bi === 3 ? 1 : 0));
                  const lit = ((bi + ph) % 2) === 0;
                  drawClipped(fbx, fby, 2, 2, bi % 2 === 0 ? `rgba(253,214,54,${lit ? 0.85 : 0.25})` : `rgba(245,91,166,${lit ? 0.85 : 0.25})`);
                }
                break;
              }
              case 'radar_sweep': {
                const sw = 0.5 + 0.5 * Math.sin(animT * 2.8);
                const rad = Math.floor(4 + sw * 6);
                drawClipped(bx - rad, by - 1, rad * 2 + 1, 3, `rgba(253,214,54,${(0.24 * sw).toFixed(2)})`);
                drawClipped(bx - 1, by - 1, 3, 3, '#fdd636');
                break;
              }
              case 'neon_scroll': {
                const si = Math.floor(animT * 4.0) % 6;
                drawClipped(cx - 14, topY + 80 + si * 8, 5, 4, 'rgba(245,243,240,0.52)');
                drawClipped(cx + 10, topY + 104 + ((si + 3) % 6) * 6, 5, 2, 'rgba(245,243,240,0.58)');
                break;
              }
              case 'chime_pulse': {
                const cp = 0.5 + 0.5 * Math.sin(animT * 1.8);
                const rc = `rgba(253,214,54,${(0.22 * cp).toFixed(2)})`;
                drawClipped(bx - 5, by - 9, 11, 1, rc);
                drawClipped(bx - 5, by + 9, 11, 1, rc);
                drawClipped(bx - 9, by - 5, 1, 11, rc);
                drawClipped(bx + 9, by - 5, 1, 11, rc);
                for (const d of [-1, 1]) {
                  const fl = 0.5 + 0.5 * Math.sin(animT * 3.1 + d * 1.3);
                  drawClipped(cx + d * 16 - 1, topY + 130, 3, 2, '#fdd636');
                  drawClipped(cx + d * 16 - 2, topY + 132, 5, 2, `rgba(253,214,54,${(0.28 + fl * 0.16).toFixed(2)})`);
                }
                break;
              }
              case 'radio_wave': {
                const blink = 0.5 + 0.5 * Math.sin(animT * 3.4);
                drawClipped(bx - 3, by - 1, 7, 3, `rgba(214,59,61,${(0.22 + 0.26 * blink).toFixed(2)})`);
                drawClipped(bx - 1, by - 1, 3, 3, '#d63b3d');
                for (let wi = 0; wi < 2; wi++) {
                  const wf = fposmod(animT * 0.52 + wi * 0.5, 1.0);
                  const wr = Math.round(5 + wf * 22);
                  const wa = (1 - wf) * 0.5;
                  drawPixelArc(bx, by + 12, wr, wi === 0 ? `rgba(71,244,233,${wa.toFixed(2)})` : `rgba(245,91,166,${wa.toFixed(2)})`);
                }
                break;
              }
              case 'signal_steam': {
                const sp = Math.floor(animT * 0.9) % 3;
                const sxs = [cx - 8, cx - 1, cx + 5];
                const scol = sp === 0 ? 'rgba(174,251,243,0.48)' : (sp === 1 ? 'rgba(253,214,54,0.48)' : 'rgba(214,59,61,0.48)');
                drawClipped(sxs[sp], topY + 47, 5, 5, scol);
                for (let si = 0; si < 4; si++) {
                  const sf = fposmod(animT * 0.35 + si * 0.25, 1.0);
                  const sx = cx - 5 + (si % 3) * 4 + Math.sin(animT * 1.4 + si) * 2;
                  const sy = topY + 172 - sf * 26;
                  drawClipped(sx, sy, 3, 2, `rgba(185,184,198,${((1 - sf) * 0.38).toFixed(2)})`);
                }
                break;
              }
              case 'bio_spore': {
                const gp = 0.5 + 0.5 * Math.sin(animT * 2.0);
                drawClipped(bx - 4, by - 3, 9, 6, `rgba(245,243,240,${(0.16 + 0.22 * gp).toFixed(2)})`);
                for (let sp = 0; sp < 4; sp++) {
                  const pf = fposmod(animT * 0.28 + sp * 0.25, 1.0);
                  const spx = bx + Math.sin(animT * 1.7 + sp * 2.1) * 14;
                  const spy = by + 16 - pf * 54;
                  drawClipped(spx, spy, 2, 2, sp % 2 === 1 ? `rgba(245,91,166,${((1 - pf) * 0.78).toFixed(2)})` : `rgba(174,251,243,${((1 - pf) * 0.78).toFixed(2)})`);
                }
                break;
              }
              default:
                break;
            }
          }

          // 구획 하단 연석 미니 구역 푯말
          const zname = zoneMap.get(bay.zoneId)?.name || bay.zoneId;
          ctx.font = 'bold 8px "Malgun Gothic", sans-serif';
          const tw = ctx.measureText(zname).width;
          const px = Math.floor(bay.left + 8);
          const py = Math.floor(gTop + 5);
          const pw = clamp(Math.ceil(tw) + 16, 42, bay.width - 16);
          if (px + pw > 2 && px < w - 2) {
            ctx.fillStyle = 'rgba(13,12,39,0.92)';
            ctx.fillRect(px, py, pw, 14);
            ctx.strokeStyle = 'rgba(78,62,114,0.82)';
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, 13);
            if (!blackout) {
              ctx.fillStyle = '#cdacfa';
              ctx.fillRect(px + 4, py + 5, 3, 3);
            }
            ctx.fillStyle = 'rgba(245,243,240,0.90)';
            ctx.fillText(zname, px + 10, py + 10);
          }

          const wiresR = [
            { x: cx + row.wireX1, y: topY + row.wireY1 },
            { x: cx + row.wireX2, y: topY + row.wireY2 },
            { x: cx + row.wireX3, y: topY + row.wireY3 },
          ];
          const wiresL = [
            { x: cx - row.wireX1, y: topY + row.wireY1 },
            { x: cx - row.wireX2, y: topY + row.wireY2 },
            { x: cx - row.wireX3, y: topY + row.wireY3 },
          ];
          if (prevUnlocked) pushSpan(prevWires, wiresR, true, bay.zoneId);
          prevWires = wiresL;
        }
        prevUnlocked = true;
      } else {
        // 미해금 평탄화 + 7단 딤드 베일 + 종단 전주 + 자물쇠 COMING SOON 표지
        const clipL = Math.max(0, bay.left);
        const clipR = Math.min(w, bay.right);
        if (clipR > clipL) {
          const veilH = 98;
          const fadeW = 24;
          const solidR = Math.min(clipR, bay.right - fadeW);
          const steps = 7;
          const bandH = Math.ceil(veilH / steps);
          for (let si = 0; si < steps; si++) {
            const frac = (si + 1) / steps;
            const a = frac * frac * 0.36;
            const by = Math.floor(gTop - veilH + si * bandH);
            const bh = Math.min(bandH, gTop - by);
            if (bh <= 0) continue;
            if (solidR > clipL) {
              ctx.fillStyle = `rgba(13,12,39,${a.toFixed(3)})`;
              ctx.fillRect(clipL, by, solidR - clipL, bh);
            }
            const fx0 = Math.max(clipL, bay.right - fadeW);
            if (clipR > fx0) {
              for (let fi = 0; fi < 4; fi++) {
                const fl = fx0 + fi * (fadeW * 0.25);
                const fr = Math.min(clipR, fl + fadeW * 0.25);
                if (fr > fl) {
                  const fa = a * (1 - (fi + 1) / 4.5);
                  ctx.fillStyle = `rgba(13,12,39,${fa.toFixed(3)})`;
                  ctx.fillRect(fl, by, fr - fl, bh);
                }
              }
            }
          }
        }

        const btex = imgs.frontierBeacon;
        const bW = btex ? btex.width : 52;
        const bH = btex ? btex.height : 298;
        const bLeft = Math.floor(bay.left + 2);
        const bCx = bLeft + 30;
        const bTop = Math.floor(gTop - bH - towerVShift);
        if (btex && bLeft + bW > 0 && bLeft < w) {
          const visH = Math.min(bH, gTop - bTop);
          if (visH > 1) ctx.drawImage(btex, 0, 0, bW, visH, bLeft, bTop, bW, visH);
          if (!blackout) {
            const blink = 0.5 + 0.5 * Math.sin(animT * 2.2);
            drawClipped(bCx - 2, bTop + 7, 5, 5, `rgba(192,136,72,${(0.26 * blink).toFixed(2)})`);
            drawClipped(bCx, bTop + 9, 1, 1, blink > 0.45 ? '#fdd636' : '#c08848');
          }
        }

        // 잠금 COMING SOON 표지판 (온전히 화면 안에 있을 때만)
        const isNext = bay.kind === 'locked_next' && Boolean(bay.zoneId);
        const bw = 114;
        const bh = isNext ? 46 : 34;
        let rx = Math.floor(bay.left + 58);
        if (panorama.scrollX <= 0.5 && rx < 4 && bay.right >= bw + 10) rx = 4;
        const ry = Math.floor(gTop - (isNext ? 68 : 56));
        if (rx >= 4 && rx + bw <= w - 4) {
          ctx.fillStyle = 'rgba(13,12,39,0.90)';
          ctx.fillRect(rx - 1, ry - 1, bw + 2, bh + 2);
          ctx.fillStyle = 'rgba(28,27,55,0.86)';
          ctx.fillRect(rx, ry, bw, bh);
          ctx.strokeStyle = 'rgba(185,184,198,0.54)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, bw - 1, bh - 1);

          // 7x10 픽셀 자물쇠
          const lx = rx + 8;
          const ly = Math.floor(ry + (bh - 10) * 0.5);
          ctx.fillStyle = '#0d0c27';
          ctx.fillRect(lx - 1, ly + 3, 9, 8);
          ctx.fillRect(lx, ly - 1, 7, 5);
          ctx.fillStyle = '#b9b8c6';
          ctx.fillRect(lx + 1, ly, 5, 1);
          ctx.fillRect(lx + 1, ly + 1, 1, 3);
          ctx.fillRect(lx + 5, ly + 1, 1, 3);
          ctx.fillRect(lx, ly + 4, 7, 6);
          ctx.fillStyle = '#0d0c27';
          ctx.fillRect(lx + 3, ly + 6, 1, 2);

          ctx.font = 'bold 8px "Malgun Gothic", sans-serif';
          ctx.fillStyle = 'rgba(205,172,250,0.88)';
          ctx.fillText('COMING SOON', rx + 21, ry + 13);
          if (isNext) {
            const nz = zoneMap.get(bay.zoneId);
            ctx.fillStyle = 'rgba(185,184,198,0.92)';
            ctx.fillText(`다음: ${nz?.name || bay.zoneId}`, rx + 21, ry + 26);
            ctx.fillStyle = 'rgba(192,136,72,0.90)';
            ctx.fillText('미해금 구역', rx + 21, ry + 39);
          } else {
            ctx.fillStyle = 'rgba(185,184,198,0.86)';
            ctx.fillText('새 구역 준비 중', rx + 21, ry + 26);
          }
        }

        if (prevUnlocked) {
          const fy = stageCfg.panorama?.frontierWireY ?? [18, 18, 34];
          const bWires = [
            { x: bCx + 11, y: bTop + fy[0] },
            { x: bCx + 6, y: bTop + fy[1] },
            { x: bCx + 9, y: bTop + fy[2] },
          ];
          pushSpan(prevWires, bWires, false, '');
        }
        prevUnlocked = false;
        break;
      }
    }

    // 좌측 화면 밖으로 이어지는 개방 전력선 연장
    if (prevUnlocked && panorama.bays.length <= panorama.openedTotal) {
      const offTo = prevWires.map((wp) => ({ x: Math.min(-24, wp.x - 48), y: wp.y + 8 }));
      pushSpan(prevWires, offTo, true, '');
    }

    // 3가닥 포물선 현수선(catenary) 전력망 + 데이터 패킷 + 파벌 미니 까마귀
    const drawPixelPolyline = (pts, col, dy = 0) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let pi = 0; pi < pts.length; pi++) {
        const px = pts[pi].x + 0.5;
        const py = pts[pi].y + dy + 0.5;
        if (pi === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    };

    const fullDecor = params.decorTier === 'full';
    let synDrawn = 0;
    const synQuota = fullDecor ? 8 : 0;

    wireSpans.forEach((span, spanIdx) => {
      const wcol = span.powered ? '#0d0c27' : 'rgba(36,34,81,0.88)';
      span.strands.forEach((st, wi) => {
        if (st.pts.length >= 2) {
          drawPixelPolyline(st.pts, wcol, 0);
          if (span.powered && wi === 0 && !blackout) {
            drawPixelPolyline(st.pts, 'rgba(78,62,114,0.34)', -1);
          }
        }
        if (span.powered && fullDecor && !blackout && wi === 1) {
          for (let pi = 0; pi < 2; pi++) {
            const ptT = fposmod(animT * 0.34 + spanIdx * 0.27 + pi * 0.5, 1.0);
            const ppos = sampleCatenary(st.a.x, st.a.y, st.b.x, st.b.y, st.strandSag, ptT);
            if (ppos.x >= 0 && ppos.x < w && ppos.y < gTop) {
              ctx.fillStyle = (spanIdx + pi) % 2 === 0 ? '#47f4e9' : '#f55ba6';
              ctx.fillRect(Math.floor(ppos.x - 1), Math.floor(ppos.y), 3, 2);
            }
          }
        }
        if (span.powered && wi === 0 && st.gentle && synDrawn < synQuota) {
          for (const perchT of [0.34, 0.68]) {
            if (synDrawn >= synQuota) break;
            const cpos = sampleCatenary(st.a.x, st.a.y, st.b.x, st.b.y, st.strandSag, perchT);
            if (cpos.x >= 10 && cpos.x <= w - 10 && cpos.y >= 16 && cpos.y < gTop) {
              const faceR = (synDrawn % 2) === 0;
              const dir = faceR ? 1 : -1;
              const fx = Math.floor(cpos.x);
              const fy = Math.floor(cpos.y);
              ctx.fillStyle = '#0d0c27'; ctx.fillRect(fx - 3, fy - 5, 6, 4);
              ctx.fillStyle = '#3a3874'; ctx.fillRect(fx - 2, fy - 4, 4, 2);
              ctx.fillStyle = '#4d4b94'; ctx.fillRect(fx - 1, fy - 4, 2, 1);
              const hx = fx + (faceR ? 1 : -4);
              ctx.fillStyle = '#3a3874'; ctx.fillRect(hx, fy - 8, 3, 3);
              ctx.fillStyle = '#b9b8c6'; ctx.fillRect(fx + dir * 3, fy - 7, 2, 1);
              if (fposmod(animT * 0.85 + synDrawn * 1.9, 4.2) < 3.8) {
                ctx.fillStyle = '#fdd636'; ctx.fillRect(hx + (faceR ? 1 : 0), fy - 7, 1, 1);
              }
              ctx.fillStyle = '#0d0c27'; ctx.fillRect(fx - dir * 4, fy - 3, 2, 2);
              ctx.fillStyle = '#87869a'; ctx.fillRect(fx - 1, fy - 1, 1, 1); ctx.fillRect(fx + 1, fy - 1, 1, 1);
              synDrawn++;
            }
          }
        }
      });
    });
  }

  _drawForeground(ctx, stageCfg, layout, skyMeta, params, imgs, panorama = null) {
    const vp = stageCfg.viewport;
    const isWide = Boolean(panorama && !panorama.isCompact);
    // 1. 땅 (ground.png 우측 홈 위상 고정 좌우 반복 + 파노라마 구역 연석/외곽 자갈길)
    ctx.fillStyle = vp.groundColor || '#16171d';
    ctx.fillRect(0, layout.groundTop, layout.viewW, layout.groundH);
    if (imgs.ground) {
      const gw = imgs.ground.width;
      let startX = isWide ? Math.floor(layout.homeLeft) : Math.floor((layout.viewW - gw) * 0.5);
      while (startX > 0) startX -= gw;
      for (let x = startX; x < layout.viewW; x += gw) {
        ctx.drawImage(imgs.ground, x, layout.groundTop);
      }
    }
    if (isWide) {
      this._drawPanoramaGroundDetails(ctx, layout, panorama, skyMeta.blackout > 0.5, params.weather === 'neon_snow');
    }

    // 1.5 와이드 파노라마 중경 인프라·전송탑·현수선 전력망·COMING SOON (WorldInfraLayer 1:1)
    if (isWide && params.layers.worldInfra !== false) {
      this._drawWorldInfra(ctx, stageCfg, layout, panorama, skyMeta, params, imgs);
    }

    // 2. 우측 홈 전봇대 (pole_piece 세로 반복 + pole_base + pole_top + 연장 전선)
    const homeVisible = !isWide || (layout.homeLeft < layout.viewW + 40 && layout.homeRight > -40);
    if (!homeVisible) return;

    const pr = layout.poleRect;
    const midX = pr.x + pr.w * 0.5;
    if (imgs.polePiece) {
      const pw = imgs.polePiece.width;
      const ph = imgs.polePiece.height;
      const left = Math.floor(midX - pw * 0.5);
      let bottom = pr.y + pr.h;
      while (bottom > pr.y && ph > 0) {
        const rows = Math.min(ph, bottom - pr.y);
        ctx.drawImage(imgs.polePiece, 0, ph - rows, pw, rows, left, bottom - rows, pw, rows);
        bottom -= rows;
      }
      if (imgs.poleBase) {
        ctx.drawImage(imgs.poleBase, Math.floor(midX - imgs.poleBase.width * 0.5), pr.y + pr.h - imgs.poleBase.height);
      }
      if (imgs.poleTop) {
        const topLeft = Math.floor(midX - imgs.poleTop.width * 0.5);
        const topY = pr.y - (vp.poleTopRise ?? 28);
        ctx.fillStyle = '#17182f';
        if (!isWide && topLeft > 0) {
          for (const wy of [25, 19, 32]) ctx.fillRect(0, topY + wy, topLeft, 1);
        }
        if (topLeft + imgs.poleTop.width < layout.viewW) {
          const rx = topLeft + imgs.poleTop.width;
          for (const wy of [18, 26, 33]) ctx.fillRect(rx, topY + wy, layout.viewW - rx, 1);
        }
        ctx.drawImage(imgs.poleTop, topLeft, topY);
      }
    } else {
      ctx.fillStyle = '#5b5148';
      ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
    }

    // 3. 투자 데코 (invest_decor.gd 12종)
    if (params.decorTier && params.decorTier !== 'none') {
      this._drawInvestDecor(ctx, layout, params.decorTier, params.animTime);
    }

    // 4. 둥지 (nest.png)
    if (imgs.nest) {
      const nx = Math.floor(layout.nestPos.x - imgs.nest.width * 0.5);
      const ny = Math.floor(layout.nestPos.y + layout.nestH * 0.5 - imgs.nest.height);
      ctx.drawImage(imgs.nest, nx, ny);
    }

    // 5. 둥지 위 까마귀
    if (imgs.crow) {
      const bob = Math.round(Math.sin(params.animTime * 2.4) * 1);
      const cw = imgs.crow.width;
      const ch = imgs.crow.height;
      const cx = Math.floor(layout.nestPos.x - cw * 0.5);
      const cy = Math.floor(layout.nestPos.y - layout.nestH * 0.5 - ch + 8 + bob);
      ctx.drawImage(imgs.crow, cx, cy);
    }

    // 6. 바닥 상인 고양이 (side 32×32)
    if (imgs.catSide) {
      const cr = layout.catRect;
      const cx = Math.floor(cr.x + cr.w * 0.5 - imgs.catSide.width * 0.5);
      const cy = Math.floor(cr.y + cr.h - imgs.catSide.height);
      ctx.drawImage(imgs.catSide, cx, cy);
    }

    // 7. 고양이 조수
    if (imgs.helper) {
      const hp = layout.helperPos;
      const hx = Math.floor(hp.x - imgs.helper.width * 0.5);
      const hy = Math.floor(hp.y + layout.helperSize * 0.5 - imgs.helper.height);
      ctx.drawImage(imgs.helper, hx, hy);
    }
  }

  _drawInvestDecor(ctx, layout, tier, animT) {
    const pr = layout.poleRect;
    const cx = Math.floor(pr.x + pr.w * 0.5);
    const poleTop = pr.y;
    const gTop = layout.groundTop;
    const nest = layout.nestPos;
    const full = tier === 'full';
    const outline = '#0d0c27';
    const steelHi = '#8a90a8';
    const steelMid = '#4d5370';
    const steelDk = '#242742';
    const cyan = '#47f4e9';
    const pink = '#f55ba6';
    const gold = '#fdd636';
    const amber = '#f3a70c';
    const redWarn = '#ff4b5c';

    // 비밀 금고
    const vx = pr.x - 16;
    const vy = gTop - 14;
    ctx.fillStyle = outline; ctx.fillRect(vx, vy, 14, 14);
    ctx.fillStyle = steelMid; ctx.fillRect(vx + 1, vy + 1, 12, 12);
    ctx.fillStyle = steelHi; ctx.fillRect(vx + 1, vy + 1, 12, 2);
    ctx.fillStyle = steelDk; ctx.fillRect(vx + 3, vy + 4, 8, 7);
    ctx.fillStyle = full ? gold : amber; ctx.fillRect(vx + 6, vy + 6, 3, 3);
    if (full) { ctx.fillStyle = gold; ctx.fillRect(vx + 1, vy + 12, 12, 1); }

    // 장물 네트워크 등불
    const lx = pr.x + pr.w + 10;
    const ly = poleTop + 66;
    ctx.fillStyle = steelMid; ctx.fillRect(pr.x + pr.w, ly, 14, 1);
    ctx.fillStyle = outline; ctx.fillRect(lx + 1, ly + 1, 6, 8);
    ctx.fillStyle = amber; ctx.fillRect(lx + 2, ly + 2, 4, 6);
    ctx.fillStyle = gold; ctx.fillRect(lx + 3, ly + 3, 2, 3);
    ctx.fillStyle = 'rgba(253,214,54,0.18)'; ctx.fillRect(lx - 2, ly - 1, 12, 12);

    // 순풍 리본
    const mx = nest.x - 24;
    const wy = nest.y - 16;
    ctx.fillStyle = outline; ctx.fillRect(mx - 1, wy, 3, nest.y + 2 - wy);
    ctx.fillStyle = steelHi; ctx.fillRect(mx, wy, 1, nest.y + 2 - wy);
    for (let seg = 0; seg < 6; seg++) {
      const wave = Math.round(Math.sin(animT * 6.5 - seg * 0.8) * 1.5);
      ctx.fillStyle = seg % 2 === 0 ? cyan : pink;
      ctx.fillRect(mx - 2 - seg * 2, wy + wave, 2, 2);
    }

    // 야시 고글
    const gx = pr.x + pr.w + 2;
    const gy = poleTop + 32;
    ctx.fillStyle = outline; ctx.fillRect(gx, gy, 9, 5);
    ctx.fillStyle = amber; ctx.fillRect(gx + 1, gy + 1, 3, 3); ctx.fillRect(gx + 5, gy + 1, 3, 3);
    const lensP = 0.55 + 0.45 * Math.sin(animT * 3.1);
    ctx.fillStyle = `rgba(71,244,233,${lensP.toFixed(2)})`;
    ctx.fillRect(gx + 2, gy + 2, 1, 1); ctx.fillRect(gx + 6, gy + 2, 1, 1);

    if (!full) return;

    // 암시장 데이터 케이블 + 패킷
    const bx = pr.x - 2;
    const botY = gTop - 8;
    const topY = poleTop + 48;
    ctx.fillStyle = outline; ctx.fillRect(bx - 1, topY, 2, botY - topY);
    ctx.fillStyle = '#9f3b6c'; ctx.fillRect(bx, topY, 1, botY - topY);
    for (let i = 0; i < 4; i++) {
      const t = fposmod(animT * 0.45 + i / 4, 1);
      const py = Math.floor(lerp(botY, topY, t));
      ctx.fillStyle = i % 2 === 0 ? cyan : pink;
      ctx.fillRect(bx - 1, py, 2, 4);
    }

    // 반짝임 레이더
    const rx = pr.x + pr.w + 1;
    const ry = poleTop + 96;
    ctx.fillStyle = steelMid; ctx.fillRect(rx - 2, ry + 3, 4, 2);
    ctx.fillStyle = outline; ctx.fillRect(rx + 2, ry, 5, 8);
    ctx.fillStyle = steelHi; ctx.fillRect(rx + 3, ry + 1, 3, 6);
    ctx.fillStyle = steelMid; ctx.fillRect(rx + 6, ry + 3, 3, 1);
    const rp = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(animT * 4.5));
    ctx.fillStyle = `rgba(71,244,233,${rp.toFixed(2)})`;
    ctx.fillRect(rx + 8, ry + 2, 2, 2);

    // 전뇌 중계기
    const nx = pr.x - 10;
    const ny = poleTop + 52;
    ctx.fillStyle = outline; ctx.fillRect(nx, ny, 9, 12);
    ctx.fillStyle = steelDk; ctx.fillRect(nx + 1, ny + 1, 7, 10);
    ctx.fillStyle = steelHi; ctx.fillRect(nx + 1, ny + 1, 7, 1);
    ctx.fillRect(nx + 2, ny - 6, 1, 6);
    ctx.fillRect(nx + 6, ny - 9, 1, 9);
    const p1 = 0.5 + 0.5 * Math.sin(animT * 5);
    ctx.fillStyle = `rgba(71,244,233,${(0.5 + 0.5 * p1).toFixed(2)})`; ctx.fillRect(nx + 2, ny + 3, 5, 2);
    ctx.fillRect(nx + 5, ny - 10, 2, 2);
    ctx.fillStyle = `rgba(245,91,166,${(0.4 + 0.6 * (1 - p1)).toFixed(2)})`; ctx.fillRect(nx + 2, ny + 7, 2, 2);

    // 천공 신호등
    const sx = nest.x + 26;
    const syTop = nest.y - 26;
    ctx.fillStyle = outline; ctx.fillRect(sx - 1, syTop, 3, nest.y + 4 - syTop);
    ctx.fillStyle = steelHi; ctx.fillRect(sx, syTop, 1, nest.y + 4 - syTop);
    const blink = 0.5 + 0.5 * Math.sin(animT * 3.8);
    const hr = Math.floor(4 + 3 * blink);
    ctx.fillStyle = `rgba(255,75,92,${(0.11 + 0.14 * blink).toFixed(2)})`;
    ctx.fillRect(sx - hr - 1, syTop - hr + 1, (hr + 1) * 2, (hr - 1) * 2);
    ctx.fillRect(sx - hr + 1, syTop - hr - 1, (hr - 1) * 2, (hr + 1) * 2);
    ctx.fillStyle = outline; ctx.fillRect(sx - 2, syTop - 2, 4, 4);
    ctx.fillStyle = rgbCss(rgb01Lerp(hexToRgb01(redWarn), hexToRgb01(gold), blink * 0.55));
    ctx.fillRect(sx - 1, syTop - 1, 2, 2);

    // 전깃줄 까마귀 파벌 4마리
    const perches = [
      [cx - 58, poleTop - 4, true],
      [cx + 56, poleTop - 6, false],
      [cx - 72, poleTop - 1, true],
      [cx + 72, poleTop - 2, false],
    ];
    perches.forEach(([fx, fy, faceR], idx) => {
      const dir = faceR ? 1 : -1;
      ctx.fillStyle = outline; ctx.fillRect(fx - 3, fy - 5, 6, 4);
      ctx.fillStyle = '#232245'; ctx.fillRect(fx - 2, fy - 4, 4, 2);
      ctx.fillStyle = '#3a3874'; ctx.fillRect(fx - 1, fy - 4, 2, 1);
      const hx = fx + (faceR ? 1 : -4);
      ctx.fillStyle = '#232245'; ctx.fillRect(hx, fy - 8, 3, 3);
      ctx.fillStyle = '#87869a'; ctx.fillRect(fx + dir * 3, fy - 7, 2, 1);
      if (fposmod(animT * 0.9 + idx * 1.7, 4) < 3.6) {
        ctx.fillStyle = gold; ctx.fillRect(hx + (faceR ? 1 : 0), fy - 7, 1, 1);
      }
      ctx.fillStyle = outline; ctx.fillRect(fx - dir * 4, fy - 3, 2, 2);
      ctx.fillStyle = '#87869a'; ctx.fillRect(fx - 1, fy - 1, 1, 1); ctx.fillRect(fx + 1, fy - 1, 1, 1);
    });

    // 황동 천칭 저울 & 진홍 교섭 깃발
    const scX = pr.x + pr.w + 8;
    const scY = Math.max(poleTop + 92, gTop - 108);
    ctx.fillStyle = steelHi; ctx.fillRect(pr.x + pr.w, scY, 12, 1);
    ctx.fillStyle = gold; ctx.fillRect(scX + 4, scY, 1, 3); ctx.fillRect(scX, scY + 3, 9, 1);
    ctx.fillStyle = amber; ctx.fillRect(scX - 1, scY + 5, 3, 2); ctx.fillRect(scX + 6, scY + 5, 3, 2);

    const flX = pr.x - 16;
    const flY = Math.max(poleTop + 84, gTop - 118);
    const sway = Math.round(Math.sin(animT * 3.6));
    ctx.fillStyle = gold; ctx.fillRect(flX, flY, pr.x - flX, 1);
    ctx.fillStyle = outline; ctx.fillRect(flX + 1, flY + 1, 7, 9);
    ctx.fillStyle = '#a8244f'; ctx.fillRect(flX + 2, flY + 2, 5, 7);
    ctx.fillStyle = gold; ctx.fillRect(flX + 3, flY + 4, 3, 2); ctx.fillRect(flX + 2 + sway, flY + 9, 5, 2);
  }

  _drawWeatherAndMotes(ctx, stageCfg, zone, layout, skyMeta, params) {
    const w = layout.viewW;
    const cover = layout.coverY;
    const animT = params.animTime;
    const starsRate = skyMeta.mixed.stars;
    const cols = Math.max(1, Math.round(w / 180));

    // Far & Mid 공기 입자
    const moteDens = stageCfg.sky.moteDensity ?? 1.0;
    if (starsRate >= 0.15 && moteDens > 0.001) {
      const bot = layout.horizonY > cover + 24 ? layout.horizonY : layout.viewH;
      const spanY = bot - cover;
      if (spanY > 16) {
        const farN = clamp(Math.round(12 * cols * moteDens), 0, 32);
        const midN = clamp(Math.round(10 * cols * moteDens), 0, 28);
        const farShiftX = Math.round(params.parallax.x * MOTE_FAR_PARALLAX);
        const midShiftX = Math.round(params.parallax.x * MOTE_MID_PARALLAX);
        for (let i = 0; i < farN; i++) {
          const bx = gameHash(i + 307, 0) % w;
          const by = gameHash(i + 307, 1) % Math.max(1, Math.floor(spanY));
          const spd = 3.5 + (gameHash(i + 307, 4) % 4);
          const y = cover + fposmod(by - animT * spd, spanY);
          const x = fposmod(bx + Math.sin(animT * 0.55 + i * 1.4) * 3 + farShiftX, w);
          const a = (0.16 + 0.14 * (0.5 + 0.5 * Math.sin(animT * 1.5 + i))) * starsRate;
          ctx.fillStyle = i % 2 === 0 ? `rgba(205,172,250,${a.toFixed(3)})` : `rgba(185,184,198,${a.toFixed(3)})`;
          ctx.fillRect(Math.floor(x), Math.floor(y), 1, 1);
        }
        for (let j = 0; j < midN; j++) {
          const bx = gameHash(j + 419, 0) % w;
          const by = gameHash(j + 419, 1) % Math.max(1, Math.floor(spanY));
          const spd = 9.5 + (gameHash(j + 419, 4) % 6);
          const y = cover + fposmod(by - animT * spd, spanY);
          const x = fposmod(bx + Math.sin(animT * 0.9 + j * 2.1) * 4 + midShiftX, w);
          const a = (0.3 + 0.22 * (0.5 + 0.5 * Math.sin(animT * 2.2 + j * 1.3))) * starsRate;
          ctx.fillStyle = j % 3 === 0 ? `rgba(71,244,233,${a.toFixed(3)})` : (j % 3 === 1 ? `rgba(205,172,250,${a.toFixed(3)})` : `rgba(249,215,169,${a.toFixed(3)})`);
          ctx.fillRect(Math.floor(x), Math.floor(y), 1, j % 4 === 0 ? 2 : 1);
        }
      }
    }

    // 네온 비 + 물보라
    if (params.weather === 'neon_rain') {
      const span = Math.max(20, layout.groundTop - cover);
      const total = Math.max(8, 28 * cols);
      for (let i = 0; i < total; i++) {
        const sx = gameHash(i + 77, 0) % w;
        const sy0 = gameHash(i + 77, 1) % Math.max(1, Math.floor(span));
        const y = cover + fposmod(sy0 + animT * 145, span);
        const x = fposmod(sx + (y - cover) * -0.22, w);
        ctx.fillStyle = i % 5 === 0 ? 'rgba(245,115,184,0.32)' : 'rgba(115,235,242,0.42)';
        ctx.fillRect(Math.round(x), Math.round(y), 1, 5);
      }
      for (let j = 0; j < 8 * cols; j++) {
        const phase = fposmod(animT * 3.4 + j * 0.37, 1);
        const rx = gameHash(j + 131 + Math.floor(animT * 3.4), 0) % w;
        const ry = j % 2 === 0 ? layout.groundTop - 1 : Math.max(cover + 12, layout.horizonY);
        const spA = (1 - phase) * 0.45;
        const spread = Math.round(1 + phase * 2);
        ctx.fillStyle = `rgba(115,235,242,${spA.toFixed(3)})`;
        ctx.fillRect(rx - spread, ry - 1, 1, 1);
        ctx.fillRect(rx + spread, ry - 1, 1, 1);
      }
    }

    // 네온 첫눈 + 지붕 결정
    if (params.weather === 'neon_snow') {
      const span = Math.max(20, layout.groundTop - cover);
      const total = Math.max(8, 24 * cols);
      for (let i = 0; i < total; i++) {
        const sx = gameHash(i + 313, 0) % w;
        const sy0 = gameHash(i + 313, 1) % Math.max(1, Math.floor(span));
        const spd = 26 * (0.72 + (i % 5) * 0.14);
        const y = cover + fposmod(sy0 + animT * spd, span);
        const x = fposmod(sx + Math.sin(animT * 1.6 + i * 0.9) * (3.5 + (i % 3) * 1.5), w);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(245,243,240,0.85)' : (i % 3 === 1 ? 'rgba(174,251,243,0.72)' : 'rgba(205,172,250,0.58)');
        const sz = i % 6 === 0 ? 2 : 1;
        ctx.fillRect(Math.round(x), Math.round(y), sz, sz);
      }
      for (let k = 0; k < 10 * cols; k++) {
        const cx = gameHash(k + 521, 0) % w;
        const tw = 0.45 + 0.4 * Math.sin(animT * 2.2 + k * 1.3);
        ctx.fillStyle = `rgba(245,243,240,${tw.toFixed(3)})`;
        ctx.fillRect(cx, Math.round(layout.horizonY), 2, 1);
      }
    }

    // 폴백 오로라 (셰이더 꺼졌을 때)
    if (params.weather === 'aurora' && !params.layers.skyShader) {
      const top = cover + 6;
      const span = Math.min(90, Math.max(24, layout.clearTop - top - 14));
      const colW = Math.max(2, Math.ceil(w / 36));
      for (let i = 0; i < 36; i++) {
        const x = i * colW;
        if (x >= w) break;
        const phase = i * 0.35 + animT * 1.1;
        const wy = top + (Math.sin(phase) * 0.5 + 0.5) * span * 0.45;
        const h = span * (0.35 + (Math.cos(phase * 0.7) * 0.5 + 0.5) * 0.45);
        ctx.fillStyle = 'rgba(71,244,233,0.16)';
        ctx.fillRect(Math.round(x), Math.round(wy), colW, Math.round(h));
        ctx.fillStyle = 'rgba(245,91,166,0.12)';
        ctx.fillRect(Math.round(x), Math.round(wy + h * 0.4), colW, Math.round(h * 0.45));
      }
    }

    // 유성 / 유성우
    const meteorCount = params.weather === 'meteor_shower' || params.skyEvent === 'meteor_shower' ? 4 : (starsRate > 0.3 ? 1 : 0);
    for (let m = 0; m < meteorCount; m++) {
      const period = meteorCount > 1 ? 3.2 : 8.5;
      const t = fposmod(animT + m * 1.15, period);
      const dur = 1.45;
      if (t > dur) continue;
      const frac = t / dur;
      const sx = w * (0.35 + ((m * 0.27 + 0.45) % 0.6));
      const sy = cover + 8 + (m % 3) * 24;
      const dist = frac * 115;
      const hx = sx - 0.82 * dist;
      const hy = sy + 0.57 * dist;
      if (hy > layout.horizonY - 12) continue;
      const fade = Math.sin(frac * Math.PI);
      for (let s = 0; s < 18; s++) {
        const u = s / 18;
        const tx = Math.round(hx + 0.82 * u * 26);
        const ty = Math.round(hy - 0.57 * u * 26);
        const a = (1 - u) * (1 - u) * fade * 0.85;
        ctx.fillStyle = s < 3 ? `rgba(253,214,54,${a.toFixed(3)})` : `rgba(71,244,233,${(a * 0.8).toFixed(3)})`;
        ctx.fillRect(tx, ty, s === 0 ? 2 : 1, s === 0 ? 2 : 1);
      }
    }

    // 근경 빠른 빛입자 (StageLightLayer Near Motes)
    if (params.layers.stageLight && starsRate >= 0.15 && moteDens > 0.001) {
      const nearN = clamp(Math.round(8 * cols * moteDens), 0, 24);
      const spanY = Math.max(40, layout.groundTop - 24);
      const nearShiftX = Math.round(params.parallax.x * MOTE_NEAR_PARALLAX);
      const nearShiftY = Math.round(params.parallax.y * MOTE_NEAR_PARALLAX * 0.35);
      const neonA = hexToRgb01(zone.neons?.[0] || '#f55ba6');
      const neonB = hexToRgb01(zone.neons?.[1] || '#47f4e9');
      const warm = hexToRgb01('#fdd636');
      for (let i = 0; i < nearN; i++) {
        const h1 = gameHash(i + 503, 1);
        const h2 = gameHash(i + 503, 2);
        const spd = 21 + (h1 % 12);
        const bx = h1 % w;
        const by = h2 % Math.max(1, Math.floor(spanY));
        const sway = Math.sin(animT * (1.2 + (h2 % 5) * 0.25) + i * 1.9) * 5;
        const y = 20 + fposmod(by - animT * spd, spanY) + nearShiftY;
        const x = fposmod(bx + sway + nearShiftX, w);
        if (y < 16 || y >= layout.groundTop) continue;
        const pulse = 0.55 + 0.45 * Math.sin(animT * 3.1 + i * 2.3);
        const a = (0.48 + 0.28 * pulse) * starsRate;
        const col = i % 3 === 0 ? warm : (i % 3 === 1 ? neonA : neonB);
        ctx.fillStyle = rgbCss(col, a);
        ctx.fillRect(Math.floor(x), Math.floor(y), 2, 2);
        ctx.fillStyle = rgbCss(col, a * 0.45);
        ctx.fillRect(Math.floor(x), Math.floor(y) + 2, 1, 1);
      }
    }
  }

  _drawStageLightOverlay(ctx, stageCfg, zone, layout, skyMeta, params) {
    const strength = stageCfg.sky.stageLightStrength ?? 0.78;
    const nf = skyMeta.mixed.stars;
    const rainInt = skyMeta.rainDim;
    if (strength <= 0.001 || (nf <= 0.05 && rainInt <= 0.01)) return;

    const { viewW, viewH, nestPos, catCenter, poleRect, horizonY, groundTop, moonBase, homeCenterX } = layout;
    const lightCanvas = this._ensureCanvas('_lightCanvas', viewW, viewH);
    const ditherStr = params.ditherStrength ?? stageCfg.sky.ditherStrength ?? 0.9;
    const animHz = viewW > 540 ? 2 : 6;
    const animStep = Math.floor(params.animTime * animHz) / animHz;
    const blackout = skyMeta.blackout > 0.5;
    const hasDecor = params.decorTier && params.decorTier !== 'none';

    const key = [
      viewW, viewH, Math.round(homeCenterX), zone.id, Math.round(nf * 100), rainInt, blackout ? 1 : 0,
      hasDecor ? 1 : 0, Math.round(skyMeta.moonIllum * 100), skyMeta.moonVis,
      Math.round(ditherStr * 100), animStep.toFixed(2),
    ].join('|');

    if (this._lightKey !== key) {
      this._lightKey = key;
      const lctx = lightCanvas.getContext('2d');
      const img = lctx.createImageData(viewW, viewH);
      const d = img.data;

      const nestGlow = clamp(0.84 * nf, 0, 1.35);
      const catGlow = blackout ? 0 : 0.58 * nf;
      const decorGlow = !blackout && hasDecor && nf > 0.1 ? 0.85 * nf : 0;
      const decorX = poleRect.x + poleRect.w + 14;
      const decorY = poleRect.y + 70;
      const moonWash = skyMeta.moonVis > 0.5 && nf > 0.15 ? nf * lerp(0.24, 0.92, skyMeta.moonIllum) : 0;
      const rainRef = blackout ? 0 : rainInt * (0.45 + 0.55 * nf);
      const neonA = hexToRgb01(zone.neons?.[0] || '#f55ba6');
      const neonB = hexToRgb01(zone.neons?.[1] || '#47f4e9');

      const breatheN = 0.9 + 0.1 * Math.sin(animStep * 1.9);
      const breatheC = 0.92 + 0.08 * Math.sin(animStep * 1.5 + 1.4);
      const pulseD = 0.86 + 0.14 * Math.sin(animStep * 2.7 + 0.7);
      const mDirX = moonBase.x - nestPos.x;
      const mDirY = moonBase.y - nestPos.y;
      const mLen = Math.hypot(mDirX, mDirY) || 1;
      const rimSpotX = nestPos.x + (mDirX / mLen) * 14;
      const rimSpotY = nestPos.y + (mDirY / mLen) * 14;

      const pointLight = (px, py, cx, cy, rad, tight) => {
        const dx = (px - cx) / rad;
        const dy = (py - cy) / rad;
        const r2 = dx * dx + dy * dy;
        if (r2 >= 1) return 0;
        const edge = 1 - smoothstep(0.75, 1.0, Math.sqrt(r2));
        return Math.exp(-r2 * tight) * edge;
      };

      const ptMinX = Math.max(0, Math.floor(Math.min(nestPos.x - 56, catCenter.x - 40, decorX - 36, rimSpotX - 58)));
      const ptMaxX = Math.min(viewW, Math.ceil(Math.max(nestPos.x + 56, catCenter.x + 40, decorX + 36, rimSpotX + 58)));

      for (let py = 0; py < viewH; py++) {
        const ridgeBand = moonWash > 0.001 ? Math.exp(-Math.pow((py - horizonY) / 14, 2)) : 0;
        const inRainFloor = rainRef > 0.01 && py >= groundTop && py <= groundTop + 22;
        const hasFullRow = inRainFloor || ridgeBand > 0.01;
        const x0 = hasFullRow ? 0 : ptMinX;
        const x1 = hasFullRow ? viewW : ptMaxX;
        if (x1 <= x0) continue;
        const depth = inRainFloor ? (py - groundTop) / 22 : 0;

        for (let px = x0; px < x1; px++) {
          let ar = 0, ag = 0, ab = 0;
          if (nestGlow > 0.001) {
            const nRaw = pointLight(px, py, nestPos.x, nestPos.y + 2, 54, 2.3) * nestGlow * breatheN;
            if (nRaw > 0.004) {
              const q = ditherQuant(clamp(nRaw, 0, 1), 5, px, py, ditherStr);
              ar += lerp(0.953, 0.992, q) * q * 0.34;
              ag += lerp(0.48, 0.875, q) * q * 0.34;
              ab += lerp(0.16, 0.45, q) * q * 0.34;
            }
          }
          if (catGlow > 0.001) {
            const cRaw = pointLight(px, py, catCenter.x, catCenter.y, 38, 2.6) * catGlow * breatheC;
            if (cRaw > 0.004) {
              const q = ditherQuant(clamp(cRaw, 0, 1), 4, px, py, ditherStr);
              ar += 0.96 * q * 0.24;
              ag += 0.72 * q * 0.24;
              ab += 0.34 * q * 0.24;
            }
          }
          if (decorGlow > 0.001) {
            const dRaw = pointLight(px, py, decorX, decorY, 34, 2.8) * decorGlow * pulseD;
            if (dRaw > 0.004) {
              const q = ditherQuant(clamp(dRaw, 0, 1), 4, px, py, ditherStr);
              ar += 1.0 * q * 0.3;
              ag += 0.682 * q * 0.3;
              ab += 0.322 * q * 0.3;
            }
          }
          if (moonWash > 0.001) {
            const mNest = pointLight(px, py, rimSpotX, rimSpotY, 56, 2.4) * moonWash * 0.62;
            const mRidge = ridgeBand * smoothstep(0, viewW, px * 0.85 + viewW * 0.25) * moonWash * 0.34;
            const mRaw = clamp(mNest + mRidge, 0, 1);
            if (mRaw > 0.005) {
              const q = ditherQuant(mRaw, 4, px, py, ditherStr);
              ar += 0.682 * q * 0.22;
              ag += 0.86 * q * 0.22;
              ab += 0.99 * q * 0.22;
            }
          }
          if (inRainFloor) {
            const ripple = Math.sin(py * 1.6 - animStep * 4.8 + px * 0.14) * 0.5 + 0.5;
            const streak = fract(Math.sin(py * 19.7 + Math.floor(px * 0.25) * 41.3) * 43758.5453) >= 0.32 ? 1.0 : 0.65;
            const colA = Math.exp(-Math.pow((px - viewW * 0.34) / 22, 2));
            const colB = Math.exp(-Math.pow((px - viewW * 0.6) / 22, 2));
            const fadeV = (1 - depth * 0.82) * (0.48 + 0.52 * ripple) * streak * rainRef;
            const qa = ditherQuant(clamp(colA * fadeV, 0, 1), 4, px, py, ditherStr);
            const qb = ditherQuant(clamp(colB * fadeV, 0, 1), 4, px, py, ditherStr);
            ar += (neonA[0] * qa + neonB[0] * qb) * 0.56;
            ag += (neonA[1] * qa + neonB[1] * qb) * 0.56;
            ab += (neonA[2] * qa + neonB[2] * qb) * 0.56;
          }

          if (ar > 0.002 || ag > 0.002 || ab > 0.002) {
            const idx = (py * viewW + px) * 4;
            d[idx] = clamp(Math.round(ar * strength * 255), 0, 255);
            d[idx + 1] = clamp(Math.round(ag * strength * 255), 0, 255);
            d[idx + 2] = clamp(Math.round(ab * strength * 255), 0, 255);
            d[idx + 3] = 255;
          }
        }
      }
      lctx.putImageData(img, 0, 0);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(lightCanvas, 0, 0);
    ctx.restore();
  }

  render(targetCanvas, stageCfg, params, imgs) {
    const zone = stageCfg.zones.find((z) => z.id === params.zoneId) ?? stageCfg.zones[0];
    if (!zone) return null;

    const viewW = params.viewW || stageCfg.viewport.width || 180;
    const viewH = params.viewH || stageCfg.viewport.baseHeight || 440;
    const scale = params.scale || 2;
    const bayW = stageCfg.panorama?.bayWidth ?? 180;
    const unlockedZones = params.unlockedZones ?? stageCfg.zones.length;
    const scrollX = params.scrollX ?? 0;
    const panorama = computePanoramaLayout(viewW, zone.id, stageCfg.zones, unlockedZones, bayW, scrollX);
    const layout = computeStageLayout(viewW, viewH, stageCfg.viewport, panorama);
    this._lastLayout = layout;

    const nat = this._ensureCanvas('_natCanvas', viewW, viewH);
    const ctx = nat.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, viewW, viewH);

    // 1. 하늘 셰이더 / 시간대 그라데이션
    const skyMeta = this._renderSkyBuffer(stageCfg, zone, layout, params, panorama);
    ctx.drawImage(skyMeta.skyCanvas, 0, 0);

    // 2. 해시 반짝임 별 & 폴백 달
    this._drawHashStars(ctx, stageCfg, layout, skyMeta.mixed.stars, params.animTime);
    if (!params.layers.skyShader) {
      this._drawFallbackMoon(ctx, layout, skyMeta.moonVis);
    }

    // 3. 실제 천구 별자리 (와이드 > 340px 시 260° 원통 파노라마 천구)
    if (params.layers.constellations) {
      this._drawConstellations(ctx, stageCfg, layout, skyMeta, params, panorama);
    } else {
      this._lastConstellations = [];
    }

    // 4. 5단 원근 스카이라인 (Layer 1 최원경 + Layer 2 중원경 + 모노레일)
    if (params.layers.skylines) {
      this._drawParallaxSkylines(ctx, stageCfg, zone, layout, skyMeta, params, panorama);
    }

    // 5. 구역 지붕 Back + RoofGlow + 지붕 간 대기 안개 + 구역 지붕 Front (다중 베이 파노라마)
    this._drawRoofsAndGlows(ctx, stageCfg, zone, layout, skyMeta, params, imgs, panorama);

    // 6. 전경 무대 (땅 · 중경 인프라/현수선 · 전봇대 · 투자 데코 · 둥지 · 까마귀 · 상인 · 조수)
    if (params.layers.foreground) {
      this._drawForeground(ctx, stageCfg, layout, skyMeta, params, imgs, panorama);
    }

    // 7. 날씨 (비/눈/유성/폴백 오로라) + 3단 공기 입자
    this._drawWeatherAndMotes(ctx, stageCfg, zone, layout, skyMeta, params);

    // 8. 선택적 2D 무대 라이팅 & 우천 젖은 노면 반사
    if (params.layers.stageLight) {
      this._drawStageLightOverlay(ctx, stageCfg, zone, layout, skyMeta, params);
    }

    // 9. 골목 정전 암전 / 상단바 가이드선 (선택)
    if (params.skyEvent === 'alley_blackout') {
      ctx.fillStyle = 'rgba(10,9,26,0.28)';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    if (params.showLayoutGuides) {
      ctx.fillStyle = 'rgba(71,244,233,0.55)';
      ctx.fillRect(0, layout.coverY, viewW, 1);
      ctx.fillStyle = 'rgba(245,91,166,0.55)';
      ctx.fillRect(0, layout.horizonY, viewW, 1);
      ctx.fillStyle = 'rgba(253,214,54,0.55)';
      ctx.fillRect(0, layout.groundTop, viewW, 1);
      const stratoY = Math.round(layout.groundTop - (stageCfg.sky.stratoHeight ?? 340));
      if (stratoY > 0 && stratoY < viewH) {
        ctx.fillStyle = 'rgba(205,172,250,0.6)';
        ctx.fillRect(0, stratoY, viewW, 1);
      }
      if (!panorama.isCompact) {
        ctx.fillStyle = 'rgba(71,244,233,0.32)';
        for (const bay of panorama.bays) {
          const bx = Math.floor(bay.left);
          if (bx > 0 && bx < viewW) ctx.fillRect(bx, layout.coverY, 1, viewH - layout.coverY);
        }
      }
    }

    // 최종 캔버스에 정수 배율 픽셀 크리습 업스케일
    const outW = viewW * scale;
    const outH = viewH * scale;
    if (targetCanvas.width !== outW || targetCanvas.height !== outH) {
      targetCanvas.width = outW;
      targetCanvas.height = outH;
    }
    const octx = targetCanvas.getContext('2d');
    octx.imageSmoothingEnabled = false;
    octx.clearRect(0, 0, outW, outH);
    octx.drawImage(nat, 0, 0, outW, outH);

    const fovDeg = isPanoramicSky(layout.constellationRect)
      ? Math.round(panoramicFovDeg(layout.constellationRect.w))
      : Math.round(layout.constellationRect.w / clamp(Math.min(layout.constellationRect.w / 84.0, layout.constellationRect.h / 80.0), 1.85, 3.4));

    return {
      zone,
      layout,
      panorama,
      fovDeg,
      starsRate: skyMeta.mixed.stars,
      moonIllum: skyMeta.moonIllum,
      moonVis: skyMeta.moonVis > 0.5,
      constellations: this._lastConstellations,
    };
  }
}
