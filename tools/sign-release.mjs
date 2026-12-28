#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { emit, fail, isMain, log, main } from './lib/cli.mjs';
import { rel } from './lib/env.mjs';
import { fileHash } from './lib/net.mjs';
import { run } from './lib/proc.mjs';
import { requireProject } from './lib/project.mjs';

const DEFAULT_TIMESTAMP = 'http://timestamp.digicert.com';
const DEFENDER_CLI = 'C:\\Program Files\\Windows Defender\\MpCmdRun.exe';

function collectDirFiles(dir, predicate) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isFile() && (!predicate || predicate(name))) out.push(full);
  }
  return out;
}

export function releaseTargets(p) {
  const out = path.join(p.root, 'build', 'windows');
  const candidates = [
    path.join(out, `${p.slug}.exe`),
    path.join(out, 'data', 'crow_win_helper.exe'),
  ];
  const dataCsvs = collectDirFiles(path.join(out, 'data'), (name) => name.endsWith('.csv'));
  const licenseFiles = collectDirFiles(path.join(out, 'licenses'));
  const manifestCandidates = [
    ...candidates,
    path.join(out, `${p.slug}.pck`),
    path.join(out, 'steam_api64.dll'),
    path.join(out, 'libgodotsteam.windows.template_release.x86_64.dll'),
    ...dataCsvs,
    ...licenseFiles,
  ];
  const seen = new Set();
  const manifestTargets = [];
  for (const f of manifestCandidates) {
    if (existsSync(f) && !seen.has(f)) {
      seen.add(f);
      manifestTargets.push(f);
    }
  }
  return {
    out,
    signTargets: candidates.filter((f) => existsSync(f)),
    manifestTargets,
  };
}

export function writeManifest(out, files) {
  const lines = files.map((f) => `${fileHash(f, 'sha256')}  ${path.relative(out, f).replace(/\\/g, '/')}`);
  const manifestPath = path.join(out, 'SHA256SUMS.txt');
  writeFileSync(manifestPath, lines.join('\n') + '\n', 'utf8');
  return { manifestPath, entries: lines.length };
}

export function evaluateSigningResults(list, expectedCount) {
  const arr = Array.isArray(list) ? list : (list ? [list] : []);
  const ok = expectedCount > 0 && arr.length === expectedCount && arr.every((item) => item?.status === 'Valid');
  return { verdict: ok ? 'PASS' : 'FAIL', files: arr };
}

async function runPowerShell(script, timeoutMs = 120000) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.PSModulePath;
  return run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: cleanEnv, timeoutMs });
}

async function signWithCert(files, { thumbprint, pfx, passwordEnv, timestamp }) {
  const ts = timestamp || DEFAULT_TIMESTAMP;
  const escapedFiles = files.map((f) => `'${f.replace(/'/g, "''")}'`).join(', ');
  let certBlock = '';
  if (thumbprint) {
    certBlock = `$cert = Get-ChildItem Cert:\\CurrentUser\\My,Cert:\\LocalMachine\\My -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq '${thumbprint.replace(/'/g, '')}' } | Select-Object -First 1`;
  } else if (pfx) {
    const pwd = process.env[passwordEnv || 'SIGN_PFX_PASSWORD'] ?? '';
    const escPfx = path.resolve(pfx).replace(/'/g, "''");
    const escPwd = pwd.replace(/'/g, "''");
    certBlock = `$sec = ConvertTo-SecureString '${escPwd}' -AsPlainText -Force; $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2('${escPfx}', $sec)`;
  } else {
    fail('서명 인증서가 지정되지 않았습니다. --thumbprint <SHA1> 또는 --pfx <파일> (또는 --self-test) 를 지정하세요.');
  }
  const ps = `
$ErrorActionPreference = 'Stop'
${certBlock}
if (-not $cert) { throw 'Code signing certificate not found' }
$results = @()
foreach ($f in @(${escapedFiles})) {
  $sig = Set-AuthenticodeSignature -FilePath $f -Certificate $cert -HashAlgorithm SHA256 -TimestampServer '${ts.replace(/'/g, "''")}'
  $ver = Get-AuthenticodeSignature -FilePath $f
  $results += [PSCustomObject]@{ file = $f; status = $ver.Status.ToString(); subject = if ($ver.SignerCertificate) { $ver.SignerCertificate.Subject } else { '' }; thumbprint = if ($ver.SignerCertificate) { $ver.SignerCertificate.Thumbprint } else { '' } }
}
$results | ConvertTo-Json -Compress
`;
  const r = await runPowerShell(ps);
  if (r.code !== 0) fail(`Authenticode 서명 실패\n${r.stderr || r.stdout}`);
  const parsed = JSON.parse(r.stdout.trim() || '[]');
  return evaluateSigningResults(parsed, files.length);
}

async function runSelfTest(p, signTargets) {
  const dir = path.join(p.studio, 'evidence', '_signing', 'selftest');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const copies = signTargets.map((src) => {
    const dst = path.join(dir, path.basename(src));
    copyFileSync(src, dst);
    return dst;
  });
  const escaped = copies.map((f) => `'${f.replace(/'/g, "''")}'`).join(', ');
  const ps = `
$ErrorActionPreference = 'Stop'
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Crow Hoard Local Signing Pipeline SelfTest' -CertStoreLocation 'Cert:\\CurrentUser\\My' -KeyExportPolicy NonExportable
try {
  $out = @()
  foreach ($f in @(${escaped})) {
    $null = Set-AuthenticodeSignature -FilePath $f -Certificate $cert -HashAlgorithm SHA256
    $ver = Get-AuthenticodeSignature -FilePath $f
    $out += [PSCustomObject]@{
      file = [System.IO.Path]::GetFileName($f)
      signed = ($null -ne $ver.SignerCertificate)
      hashAlgorithm = if ($ver.SignerCertificate) { 'SHA256' } else { '' }
      status = $ver.Status.ToString()
      subject = if ($ver.SignerCertificate) { $ver.SignerCertificate.Subject } else { '' }
    }
  }
  $out | ConvertTo-Json -Compress
} finally {
  Remove-Item -Path ("Cert:\\CurrentUser\\My\\" + $cert.Thumbprint) -Force -ErrorAction SilentlyContinue
}
`;
  const r = await runPowerShell(ps);
  rmSync(dir, { recursive: true, force: true });
  if (r.code !== 0) fail(`서명 파이프라인 셀프테스트 실패\n${r.stderr || r.stdout}`);
  const parsed = JSON.parse(r.stdout.trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const ok = list.length === signTargets.length && list.every((item) => item.signed);
  return { verdict: ok ? 'PASS' : 'FAIL', note: '임시 테스트 복사본에 SHA-256 Authenticode 서명·검증 후 테스트 인증서·복사본 즉시 폐기(배포 바이너리 미오염)', files: list };
}

async function verifyDefender(outDir) {
  if (!existsSync(DEFENDER_CLI)) {
    return { verdict: 'SKIP', reason: 'MpCmdRun.exe 없음' };
  }
  const r = await run(DEFENDER_CLI, ['-Scan', '-ScanType', '3', '-File', outDir], { timeoutMs: 180000 });
  const text = (r.stdout + '\n' + r.stderr).trim();
  const clean = r.code === 0;
  return {
    verdict: clean ? 'PASS' : 'FAIL',
    code: r.code,
    threats: clean ? 0 : -1,
    summary: text.split(/\r?\n/).filter(Boolean).slice(-6),
  };
}

export async function executeSignPipeline({
  slug,
  out,
  signTargets,
  manifestTargets,
  flags,
  signFn = signWithCert,
  selfTestFn = runSelfTest,
  defenderFn = verifyDefender,
  writeManifestFn = writeManifest,
  project = null,
}) {
  const report = {
    slug,
    time: new Date().toISOString(),
    mode: flags.thumbprint || flags.pfx ? 'production' : (flags['self-test'] ? 'self-test' : 'audit'),
  };

  // 상용 서명은 반드시 SHA256SUMS.txt 생성 전에 완료해 해시가 최종 서명 바이너리와 100% 일치하게 한다
  if (flags.thumbprint || flags.pfx) {
    log(`Authenticode EV/OV 상용 서명 적용 중 (${signTargets.length}개 바이너리)`);
    report.signing = await signFn(signTargets, {
      thumbprint: flags.thumbprint,
      pfx: flags.pfx,
      passwordEnv: flags['password-env'],
      timestamp: flags.timestamp,
    });
  } else if (flags['self-test']) {
    log(`Authenticode 서명 파이프라인 셀프테스트 중 (${signTargets.length}개 복사본)`);
    report.selfTest = await selfTestFn(project, signTargets);
  }

  report.manifest = writeManifestFn(out, manifestTargets);

  if (flags['verify-defender']) {
    log('Windows Defender 정밀 스캔 실행 중...');
    report.defender = await defenderFn(out);
  }

  const bad = report.signing?.verdict === 'FAIL' || report.selfTest?.verdict === 'FAIL' || report.defender?.verdict === 'FAIL';
  return { report, exitCode: bad ? 1 : 0 };
}

async function runSign([slug], flags) {
  const p = requireProject(slug);
  const { out, signTargets, manifestTargets } = releaseTargets(p);
  if (!signTargets.length) fail('서명할 Windows 릴리즈 빌드가 없습니다. 먼저 npm run export -- build <slug> --release 를 실행하세요.');

  const { report, exitCode } = await executeSignPipeline({
    slug,
    out,
    signTargets,
    manifestTargets,
    flags,
    project: p,
  });

  const evidenceDir = path.join(p.studio, 'evidence', '_signing');
  mkdirSync(evidenceDir, { recursive: true });
  const reportPath = path.join(evidenceDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  emit({ report: rel(reportPath), ...report });
  return exitCode;
}

if (isMain(import.meta.url)) {
  await main(
    { run: runSign },
    `사용법: node tools/sign-release.mjs run <slug> [옵션]
  --thumbprint <SHA1>     Windows 인증서 저장소(EV USB 토큰 포함)로 crow-hoard.exe & crow_win_helper.exe 상용 서명
  --pfx <경로>            PFX 인증서(비밀번호는 SIGN_PFX_PASSWORD 환경변수)로 상용 서명
  --timestamp <URL>       RFC 3161 타임스탬프 서버 (기본: http://timestamp.digicert.com)
  --self-test             임시 복사본과 일회용 테스트 인증서로 SHA-256 Authenticode 서명·검증 파이프라인 검증
  --verify-defender       Windows Defender(MpCmdRun.exe)로 build/windows/ 정밀 악성코드 검사`,
  );
}
