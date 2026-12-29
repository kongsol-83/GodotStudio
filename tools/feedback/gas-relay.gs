/**
 * 까마-디 (Crow Hoard) 버그 리포트 · 피드백 Google Apps Script (GAS) 중계 웹 앱
 *
 * 역할:
 * 1) 게임 클라이언트(ESC -> 버그 리포트/피드백)의 POST JSON 수신 (클라에 GitHub PAT 0% 노출)
 * 2) 암호화된 E2E 진단 번들(.crowdiag.txt)과 동의된 스크린샷(.png)을 본인 Google Drive 전용 폴더에 안전 보관
 * 3) GitHub repository_dispatch("game_bug_report") 발사 -> GitHub Actions + Gemini 자동 트리아지 실행
 *
 * 나중에 GitHub 저장소를 옮기고 싶을 때:
 *   게임 재빌드 없이 이 GAS의 스크립트 속성 'GITHUB_REPO' 한 줄만 바꾸면 즉시 새 저장소로 수신됩니다!
 *
 * 필수 스크립트 속성 (프로젝트 설정 -> 스크립트 속성):
 *   - GITHUB_PAT     : Fine-grained PAT (대상 저장소의 Contents: Read & Write 또는 Actions/Issues 권한)
 *   - GITHUB_REPO    : 예) kongsol-83/GodotStudio  (언제든 변경 가능)
 *   - CLIENT_TOKEN   : feedback.csv의 feedback.client_token 과 일치 (기본값: crow-hoard-v1)
 *   - DRIVE_FOLDER   : (선택) Google Drive 아카이브 폴더명 (기본값: CrowHoard_BugReports)
 */

var MAX_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2MB 상한
var MAX_INLINE_BUNDLE = 45000;           // GitHub dispatch 65KB 페이로드 제한 방어
var RATE_LIMIT_PER_MIN = 15;             // 전역 분당 스팸 방어 상한

function doGet() {
  return jsonOut({ ok: true, service: "crow-hoard-feedback-relay", status: "ready" });
}

function doPost(e) {
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "";
    if (!raw || raw.length > MAX_PAYLOAD_BYTES) {
      return jsonOut({ ok: false, error: "invalid_payload_size" });
    }

    var body = JSON.parse(raw);
    var expectedToken = props.getProperty("CLIENT_TOKEN") || "crow-hoard-v1";
    if (expectedToken && String(body.client_token || "") !== expectedToken) {
      return jsonOut({ ok: false, error: "unauthorized_client" });
    }

    // 경량 전역 레이트리밋 (스팸 폭주 방지)
    var cache = CacheService.getScriptCache();
    var minuteKey = "rl_" + Math.floor(Date.now() / 60000);
    var hits = Number(cache.get(minuteKey) || "0");
    if (hits >= RATE_LIMIT_PER_MIN) {
      return jsonOut({ ok: false, error: "rate_limited" });
    }
    cache.put(minuteKey, String(hits + 1), 90);

    var reportId = sanitizeId(body.report_id || ("CR-" + Date.now()));
    var folderName = props.getProperty("DRIVE_FOLDER") || "CrowHoard_BugReports";
    var folder = getOrCreateFolder(folderName);

    var driveBundleUrl = "";
    var driveShotUrl = "";

    // 1) E2E 암호화 번들(.crowdiag.txt) Google Drive 비공개 아카이브
    var encBundle = String(body.encrypted_bundle || "");
    if (encBundle) {
      var bundleFile = folder.createFile(reportId + ".crowdiag.txt", encBundle, MimeType.PLAIN_TEXT);
      driveBundleUrl = bundleFile.getUrl();
    }

    // 2) 동의된 스크린샷(.png) Google Drive 비공개 아카이브
    var shotB64 = String(body.triage_screenshot_b64 || "");
    if (shotB64) {
      var shotBytes = Utilities.base64Decode(shotB64);
      var shotBlob = Utilities.newBlob(shotBytes, "image/png", reportId + ".png");
      var shotFile = folder.createFile(shotBlob);
      driveShotUrl = shotFile.getUrl();
    }

    // 3) GitHub Actions repository_dispatch 트리거
    var ghRepo = props.getProperty("GITHUB_REPO") || "";
    var ghPat = props.getProperty("GITHUB_PAT") || "";
    if (!ghRepo || !ghPat) {
      return jsonOut({
        ok: true,
        report_id: reportId,
        drive_url: driveBundleUrl,
        warning: "github_not_configured",
      });
    }

    // GitHub repository_dispatch 의 client_payload 는 최상위 속성 최대 10개 제한이 있어 3개 객체로 묶어 전송한다
    var dispatchPayload = {
      event_type: "game_bug_report",
      client_payload: {
        meta: {
          report_id: reportId,
          created_utc: String(body.created_utc || new Date().toISOString()),
          category: String(body.category || "bug"),
          is_crash: Boolean(body.is_crash),
          title: String(body.title || "").slice(0, 120),
          description: String(body.description || "").slice(0, 2000),
          has_save: Boolean(body.has_save),
          has_log: Boolean(body.has_log),
          has_screenshot: Boolean(body.has_screenshot),
        },
        context: {
          env: body.env || {},
          state: body.state || {},
          crash_summary: body.crash_summary || null,
        },
        attachments: {
          drive_bundle_url: driveBundleUrl,
          drive_shot_url: driveShotUrl,
          triage_log_tail: String(body.triage_log_tail || "").slice(-8000),
          inline_bundle: (encBundle.length > 0 && encBundle.length <= MAX_INLINE_BUNDLE) ? encBundle : "",
        },
      },
    };

    var ghUrl = "https://api.github.com/repos/" + ghRepo + "/dispatches";
    var res = UrlFetchApp.fetch(ghUrl, {
      method: "post",
      contentType: "application/json",
      headers: {
        Authorization: "Bearer " + ghPat,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "crow-hoard-gas-relay",
      },
      payload: JSON.stringify(dispatchPayload),
      muteHttpExceptions: true,
    });

    var code = res.getResponseCode();
    if (code < 200 || code >= 300) {
      return jsonOut({
        ok: false,
        error: "github_dispatch_failed",
        code: code,
        detail: res.getContentText().slice(0, 300),
        report_id: reportId,
        drive_url: driveBundleUrl,
      });
    }

    return jsonOut({
      ok: true,
      report_id: reportId,
      drive_url: driveBundleUrl,
      shot_url: driveShotUrl,
    });
  } catch (err) {
    return jsonOut({ ok: false, error: "exception", detail: String(err) });
  }
}

function getOrCreateFolder(name) {
  var it = DriveApp.getFoldersByName(name);
  if (it.hasNext()) {
    return it.next();
  }
  return DriveApp.createFolder(name);
}

function sanitizeId(raw) {
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 최초 1회 실행용 설정 헬퍼 (에디터에서 값 입력 후 1회 실행하고 값은 지우세요).
 */
function setupPropertiesOnce() {
  var props = PropertiesService.getScriptProperties();
  props.setProperties({
    GITHUB_REPO: "kongsol-83/GodotStudio", // 나중에 새 저장소로 변경 가능!
    GITHUB_PAT: "PASTE_YOUR_FINE_GRAINED_GITHUB_PAT_HERE",
    CLIENT_TOKEN: "crow-hoard-v1",
    DRIVE_FOLDER: "CrowHoard_BugReports",
  });
  Logger.log("Saved properties for " + props.getProperty("GITHUB_REPO"));
}
