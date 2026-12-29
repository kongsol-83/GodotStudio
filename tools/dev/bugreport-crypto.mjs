#!/usr/bin/env node
// 사용법: node tools/dev/bugreport-crypto.mjs <keygen|unpack|pack-test> <slug> [args...]
// Crow Hoard (까마-디) E2E 암호화 버그 리포트 키 생성 · 복호화 CLI
// - keygen <slug> [--force]              : RSA-2048 키쌍 생성 (공개키 -> game/data/feedback.csv, 개인키 -> .studio/secrets/)
// - unpack <slug> <file_or_token> [--out <dir>] : 암호화 리포트 텍스트 복호화 -> 원본 save.json, settings.json, godot.log, screenshot.png, meta.json 복원
// - pack-test <slug> <json_file>         : 공개키 암호화 셀프테스트 (디버깅용)

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

const ROOT = process.cwd();
const BEGIN_MARK = "-----BEGIN CROW REPORT V1-----";
const END_MARK = "-----END CROW REPORT V1-----";

function usage() {
  console.log(`Usage:
  node tools/dev/bugreport-crypto.mjs keygen <slug> [--force]
  node tools/dev/bugreport-crypto.mjs unpack <slug> <input_path_or_b64> [--out <dir>] [--key <priv.pem>]
  node tools/dev/bugreport-crypto.mjs digest <slug> [--all] [--write-md] [--mark-seen]
  node tools/dev/bugreport-crypto.mjs pack-test <slug> <json_path>`);
}

function projectDir(slug) {
  return path.join(ROOT, "projects", slug);
}

function defaultPrivPath(slug) {
  return path.join(projectDir(slug), ".studio", "secrets", "feedback_private.pem");
}

function defaultPubPath(slug) {
  return path.join(projectDir(slug), ".studio", "secrets", "feedback_public.pem");
}

function feedbackCsvPath(slug) {
  return path.join(projectDir(slug), "game", "data", "feedback.csv");
}

function updateFeedbackCsvPublicKey(slug, pubPem) {
  const csvPath = feedbackCsvPath(slug);
  if (!fs.existsSync(csvPath)) {
    return false;
  }
  const b64 = Buffer.from(pubPem, "utf8").toString("base64");
  const lines = fs.readFileSync(csvPath, "utf8").split(/\r?\n/);
  let updated = false;
  const out = lines.map((line) => {
    if (line.startsWith("feedback.public_key_b64,")) {
      updated = true;
      return `feedback.public_key_b64,${b64},string,,,,E2E 진단 번들 암호화용 RSA-2048 공개키(Base64 PEM). 개인키는 개발자 PC(.studio/secrets/)에만 보관`;
    }
    return line;
  });
  if (!updated) {
    out.push(`feedback.public_key_b64,${b64},string,,,,E2E 진단 번들 암호화용 RSA-2048 공개키(Base64 PEM). 개인키는 개발자 PC(.studio/secrets/)에만 보관`);
  }
  fs.writeFileSync(csvPath, out.join("\n").replace(/\n+$/, "\n"), "utf8");
  return true;
}

function cmdKeygen(slug, force) {
  const privPath = defaultPrivPath(slug);
  const pubPath = defaultPubPath(slug);
  if (fs.existsSync(privPath) && !force) {
    const existingPub = fs.existsSync(pubPath) ? fs.readFileSync(pubPath, "utf8") : "";
    if (existingPub) {
      updateFeedbackCsvPublicKey(slug, existingPub);
    }
    console.log(JSON.stringify({
      status: "exists",
      privateKey: path.relative(ROOT, privPath).replace(/\\/g, "/"),
      publicKey: path.relative(ROOT, pubPath).replace(/\\/g, "/"),
      hint: "Pass --force to rotate keys (old reports require the old private key).",
    }, null, 2));
    return;
  }
  fs.mkdirSync(path.dirname(privPath), { recursive: true });
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  fs.writeFileSync(privPath, privateKey, { encoding: "utf8", mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, "utf8");
  const csvUpdated = updateFeedbackCsvPublicKey(slug, publicKey);
  const fingerprint = crypto.createHash("sha256").update(publicKey).digest("hex").slice(0, 16);
  console.log(JSON.stringify({
    status: "created",
    fingerprint,
    privateKey: path.relative(ROOT, privPath).replace(/\\/g, "/"),
    publicKey: path.relative(ROOT, pubPath).replace(/\\/g, "/"),
    csvUpdated,
  }, null, 2));
}

export function extractEnvelopeText(raw) {
  const s = String(raw || "").trim();
  const bi = s.indexOf(BEGIN_MARK);
  const ei = s.indexOf(END_MARK);
  if (bi >= 0 && ei > bi) {
    return s.slice(bi + BEGIN_MARK.length, ei).replace(/\s+/g, "");
  }
  // Maybe JSON wrapper from GAS Drive file
  if (s.startsWith("{")) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed.bundle === "string") {
        return extractEnvelopeText(parsed.bundle);
      }
      if (typeof parsed.encrypted_bundle === "string") {
        return extractEnvelopeText(parsed.encrypted_bundle);
      }
    } catch {
      // fall through
    }
  }
  return s.replace(/\s+/g, "");
}

export function decryptReportEnvelope(rawInput, privateKeyPem) {
  const innerB64 = extractEnvelopeText(rawInput);
  const envBuf = Buffer.from(innerB64, "base64");
  const env = JSON.parse(envBuf.toString("utf8"));
  if (!env || env.v !== 1 || env.alg !== "RSA-PKCS1+AES-256-CBC+HMAC-SHA256") {
    throw new Error(`Unsupported report envelope version/alg: ${JSON.stringify({ v: env?.v, alg: env?.alg })}`);
  }
  const ek = Buffer.from(env.ek, "base64");
  const iv = Buffer.from(env.iv, "base64");
  const ct = Buffer.from(env.ct, "base64");
  const mac = Buffer.from(env.mac, "base64");

  // Decrypt 64-byte ephemeral key block: [32B AES-256 key | 32B HMAC-SHA256 key]
  let keyMaterial;
  try {
    keyMaterial = crypto.privateDecrypt(
      { key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
      ek
    );
  } catch (err) {
    // Fallback to OAEP if ever produced externally
    keyMaterial = crypto.privateDecrypt(
      { key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      ek
    );
  }
  if (keyMaterial.length !== 64) {
    throw new Error(`Invalid decrypted key material length: ${keyMaterial.length} (expected 64)`);
  }
  const aesKey = keyMaterial.subarray(0, 32);
  const hmacKey = keyMaterial.subarray(32, 64);

  // Verify Encrypt-then-MAC (HMAC-SHA256 over iv || ct)
  const expectedMac = crypto.createHmac("sha256", hmacKey).update(iv).update(ct).digest();
  if (mac.length !== expectedMac.length || !crypto.timingSafeEqual(mac, expectedMac)) {
    throw new Error("HMAC verification failed: bundle corrupted or wrong key.");
  }

  // AES-256-CBC decrypt (Node automatically strips standard PKCS#7 padding)
  const decipher = crypto.createDecipheriv("aes-256-cbc", aesKey, iv);
  const gzBuf = Buffer.concat([decipher.update(ct), decipher.final()]);
  const jsonBuf = zlib.gunzipSync(gzBuf);
  return JSON.parse(jsonBuf.toString("utf8"));
}

export function encryptReportPayload(payloadObj, publicKeyPem) {
  const jsonBuf = Buffer.from(JSON.stringify(payloadObj), "utf8");
  const gzBuf = zlib.gzipSync(jsonBuf);
  const aesKey = crypto.randomBytes(32);
  const hmacKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", aesKey, iv);
  const ct = Buffer.concat([cipher.update(gzBuf), cipher.final()]);
  const mac = crypto.createHmac("sha256", hmacKey).update(iv).update(ct).digest();
  const keyMaterial = Buffer.concat([aesKey, hmacKey]);
  const ek = crypto.publicEncrypt(
    { key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
    keyMaterial
  );
  const env = {
    v: 1,
    alg: "RSA-PKCS1+AES-256-CBC+HMAC-SHA256",
    ek: ek.toString("base64"),
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    mac: mac.toString("base64"),
  };
  const b64 = Buffer.from(JSON.stringify(env), "utf8").toString("base64");
  const wrapped = b64.match(/.{1,76}/g)?.join("\n") ?? b64;
  return `${BEGIN_MARK}\n${wrapped}\n${END_MARK}\n`;
}

function cmdUnpack(slug, inputArg, outDirArg, keyArg) {
  const privPath = keyArg ? path.resolve(keyArg) : defaultPrivPath(slug);
  if (!fs.existsSync(privPath)) {
    console.error(`Private key not found: ${privPath}`);
    process.exit(1);
  }
  const privPem = fs.readFileSync(privPath, "utf8");
  const raw = fs.existsSync(inputArg) ? fs.readFileSync(inputArg, "utf8") : inputArg;
  const payload = decryptReportEnvelope(raw, privPem);

  const reportId = String(payload.report_id || `report_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "_");
  const outDir = outDirArg
    ? path.resolve(outDirArg)
    : path.join(projectDir(slug), ".studio", "reports-unpacked", reportId);
  fs.mkdirSync(outDir, { recursive: true });

  const written = [];

  // 1) Human-readable summary
  const summaryLines = [
    `Report ID : ${payload.report_id || ""}`,
    `Created   : ${payload.created_utc || ""}`,
    `Category  : ${payload.category || ""}`,
    `Title     : ${payload.title || ""}`,
    `App       : ${payload.env?.app_version || ""} (Godot ${payload.env?.godot_version || ""})`,
    `OS/Screen : ${payload.env?.os || ""} | ${payload.env?.screen || ""} | scale=${payload.env?.pixel_scale || ""} | locale=${payload.env?.locale || ""}`,
    `GameState : zone=${payload.state?.zone || ""} | form=${payload.state?.form || ""} | mbti=${payload.state?.mbti || ""} | money=${payload.state?.money ?? ""}`,
    `Attachments: save=${Boolean(payload.save_json)} | settings=${Boolean(payload.settings)} | log=${Boolean(payload.log_tail)} | screenshot=${Boolean(payload.screenshot_png_b64)}`,
    "",
    "--- Description ---",
    String(payload.description || ""),
    "",
  ];
  fs.writeFileSync(path.join(outDir, "report_summary.txt"), summaryLines.join("\n"), "utf8");
  written.push("report_summary.txt");

  // 2) Metadata & game state
  const metaObj = {
    schema: payload.schema,
    report_id: payload.report_id,
    created_utc: payload.created_utc,
    category: payload.category,
    title: payload.title,
    description: payload.description,
    env: payload.env || {},
    state: payload.state || {},
  };
  fs.writeFileSync(path.join(outDir, "meta.json"), JSON.stringify(metaObj, null, 2), "utf8");
  written.push("meta.json");

  // 3) Original save.json
  if (payload.save_json !== undefined && payload.save_json !== null) {
    const saveContent = typeof payload.save_json === "string"
      ? payload.save_json
      : JSON.stringify(payload.save_json, null, 2);
    fs.writeFileSync(path.join(outDir, "save.json"), saveContent, "utf8");
    written.push("save.json");
  }

  // 4) Original settings.json
  if (payload.settings !== undefined && payload.settings !== null) {
    fs.writeFileSync(path.join(outDir, "settings.json"), JSON.stringify(payload.settings, null, 2), "utf8");
    written.push("settings.json");
  }

  // 5) Original godot.log tail
  if (typeof payload.log_tail === "string" && payload.log_tail.length > 0) {
    fs.writeFileSync(path.join(outDir, "godot.log"), payload.log_tail, "utf8");
    written.push("godot.log");
  }

  // 6) Original screenshot.png
  if (typeof payload.screenshot_png_b64 === "string" && payload.screenshot_png_b64.length > 0) {
    const pngBuf = Buffer.from(payload.screenshot_png_b64, "base64");
    fs.writeFileSync(path.join(outDir, "screenshot.png"), pngBuf);
    written.push("screenshot.png");
  }

  // 7) Crash diagnostics (previous session state, realtime error backtraces, event timeline)
  if (payload.crash_info && typeof payload.crash_info === "object" && Object.keys(payload.crash_info).length > 0) {
    fs.writeFileSync(path.join(outDir, "crash_report.json"), JSON.stringify(payload.crash_info, null, 2), "utf8");
    written.push("crash_report.json");
  }

  console.log(JSON.stringify({
    status: "ok",
    report_id: payload.report_id,
    outDir: path.relative(ROOT, outDir).replace(/\\/g, "/"),
    files: written,
  }, null, 2));
}

function cmdPackTest(slug, jsonPath) {
  const pubPath = defaultPubPath(slug);
  const pubPem = fs.readFileSync(pubPath, "utf8");
  const payload = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  process.stdout.write(encryptReportPayload(payload, pubPem));
}

function cmdDigest(slug, includeAll, writeMd, markSeen) {
  const studioDir = path.join(projectDir(slug), ".studio");
  const unpackedRoot = path.join(studioDir, "reports-unpacked");
  const statePath = path.join(studioDir, "bug-triage-state.json");
  let state = { seen_ids: [], last_digest_utc: "" };
  if (fs.existsSync(statePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (parsed && Array.isArray(parsed.seen_ids)) state = parsed;
    } catch {
      // ignore corrupted state
    }
  }
  const seenSet = new Set(state.seen_ids);
  const items = [];
  if (fs.existsSync(unpackedRoot)) {
    for (const entry of fs.readdirSync(unpackedRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(unpackedRoot, entry.name);
      const metaPath = path.join(dir, "meta.json");
      if (!fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        const rid = String(meta.report_id || entry.name);
        if (!includeAll && seenSet.has(rid)) continue;
        const hasCrash = fs.existsSync(path.join(dir, "crash_report.json"));
        const hasSave = fs.existsSync(path.join(dir, "save.json"));
        const hasLog = fs.existsSync(path.join(dir, "godot.log"));
        const hasShot = fs.existsSync(path.join(dir, "screenshot.png"));
        items.push({
          report_id: rid,
          created_utc: String(meta.created_utc || ""),
          category: hasCrash ? "crash" : String(meta.category || "bug"),
          title: String(meta.title || ""),
          description: String(meta.description || ""),
          zone: String(meta.state?.zone || ""),
          form: String(meta.state?.form || ""),
          app_version: String(meta.env?.app_version || ""),
          locale: String(meta.env?.locale || ""),
          has_crash: hasCrash,
          has_save: hasSave,
          has_log: hasLog,
          has_shot: hasShot,
          dir: path.relative(ROOT, dir).replace(/\\/g, "/"),
        });
      } catch {
        // skip unreadable entry
      }
    }
  }
  items.sort((a, b) => String(b.created_utc).localeCompare(String(a.created_utc)));

  const counts = { crash: 0, bug: 0, l10n: 0, suggestion: 0, other: 0 };
  for (const it of items) {
    if (it.category in counts) counts[it.category] += 1;
    else counts.other += 1;
  }

  let mdOutPath = "";
  if (writeMd) {
    const kstNow = new Date(Date.now() + 9 * 3600 * 1000);
    const dateStr = kstNow.toISOString().slice(0, 10);
    const reportsDir = path.join(projectDir(slug), "docs", "reports");
    fs.mkdirSync(reportsDir, { recursive: true });
    mdOutPath = path.join(reportsDir, `weekly-bugs-${dateStr}.md`);
    const lines = [
      `# ${slug} 주간 버그·피드백 합산 리포트 (${dateStr} KST)`,
      "",
      `- **신규 집계 건수**: 총 **${items.length}건** (크래시 ${counts.crash} · 버그 ${counts.bug} · 번역 ${counts.l10n} · 건의 ${counts.suggestion})`,
      `- **직전 집계 시각**: ${state.last_digest_utc || "최초 집계"}`,
      "",
    ];
    if (items.length === 0) {
      lines.push("이번 주 새롭게 접수된 미처리 리포트가 없습니다.");
    } else {
      lines.push("| ID | 유형 | 제목 | 구역/진화 | 첨부 | 복호화 경로 |", "| --- | --- | --- | --- | --- | --- |");
      for (const it of items) {
        const att = [it.has_crash ? "크래시" : "", it.has_save ? "세이브" : "", it.has_log ? "로그" : "", it.has_shot ? "스샷" : ""].filter(Boolean).join("/");
        lines.push(`| \`${it.report_id}\` | \`${it.category}\` | ${it.title.replace(/\|/g, "\\|")} | ${it.zone}/${it.form} | ${att || "-"} | \`${it.dir}\` |`);
      }
      lines.push("", "## 상세 요약");
      for (const it of items) {
        lines.push("", `### [${it.category.toUpperCase()}] ${it.title} (\`${it.report_id}\`)`, `- 시각: \`${it.created_utc}\` · 버전: \`${it.app_version}\` · 언어: \`${it.locale}\` · 상태: \`${it.zone}\` / \`${it.form}\``, `- 내용: ${it.description || "(없음)"}`);
      }
    }
    fs.writeFileSync(mdOutPath, lines.join("\n") + "\n", "utf8");
  }

  if (markSeen) {
    for (const it of items) seenSet.add(it.report_id);
    state.seen_ids = [...seenSet];
    state.last_digest_utc = new Date().toISOString();
    fs.mkdirSync(studioDir, { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");
  }

  console.log(JSON.stringify({
    status: "ok",
    total_new: items.length,
    counts,
    markdown: mdOutPath ? path.relative(ROOT, mdOutPath).replace(/\\/g, "/") : "",
    marked_seen: markSeen,
    items,
  }, null, 2));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const slug = args[1];
  if (!cmd || !slug) {
    usage();
    process.exit(1);
  }
  const flagVal = (name) => {
    const idx = args.indexOf(name);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
  };
  if (cmd === "keygen") {
    cmdKeygen(slug, args.includes("--force"));
  } else if (cmd === "unpack") {
    const inputArg = args[2];
    if (!inputArg) {
      usage();
      process.exit(1);
    }
    cmdUnpack(slug, inputArg, flagVal("--out"), flagVal("--key"));
  } else if (cmd === "digest") {
    cmdDigest(slug, args.includes("--all"), args.includes("--write-md"), args.includes("--mark-seen"));
  } else if (cmd === "pack-test") {
    const jsonPath = args[2];
    if (!jsonPath) {
      usage();
      process.exit(1);
    }
    cmdPackTest(slug, jsonPath);
  } else {
    usage();
    process.exit(1);
  }
}
