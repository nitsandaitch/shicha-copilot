import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
import {
  DEFAULT_ENTERPRISE_POLICY,
  isVersionBlockedByKillSwitch,
  mergeEnterprisePolicy
} from '@shicha/shared';
import {
  AutoUpdateController,
  computeRolloutBucket,
  type ReleaseArtifactManifest,
  type UpdateFeedAdapter
} from '../main/autoUpdater.js';
import {
  EnterprisePolicyService,
  normalizeRawItPolicyDict,
  parseWindowsRegQueryOutput,
  signRemoteConfigEnvelope,
  verifySignedRemoteConfigEnvelope
} from '../main/policyLoader.js';
import { ResourceBudgetMonitor } from '../main/resourceMonitor.js';

const DESKTOP_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '../..');

describe('שלב 8 — מדיניות IT מקומית/מרוחקת, עדכון אוטומטי חתום, אריזת MSI/PKG ותקציב משאבים (AC-24, AC-25, AC-26, AC-30)', () => {
  it('AC-24: מפרסר Windows Registry ו-macOS Managed Preferences ואוכף Local IT > Remote Org > User + נעילת MSI AUTOUPDATE=0', async () => {
    const regStdout = [
      '',
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Shicha\\Copilot',
      '    OrgId    REG_SZ    acme-il',
      '    InstallSource    REG_SZ    msi',
      '    ForceConsentBanner    REG_DWORD    0x1',
      '    DefaultLanguage    REG_SZ    he',
      '    AutoUpdate    REG_DWORD    0x1',
      '    DataRegion    REG_SZ    il',
      ''
    ].join('\r\n');

    const parsedWin = parseWindowsRegQueryOutput(regStdout);
    expect(parsedWin.orgId).toBe('acme-il');
    expect(parsedWin.forceConsentBanner).toBe(true);
    expect(parsedWin.defaultLanguage).toBe('he');
    expect(parsedWin.installSource).toBe('msi');

    const signingKey = 'shicha-org-remote-config-signing-key-2026!';
    const validRemote = signRemoteConfigEnvelope(
      {
        version: 1,
        orgId: 'acme-il',
        issuedAtIso: new Date(Date.now() - 1000).toISOString(),
        expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
        policy: {
          defaultLanguage: 'en',
          forceConsentBanner: false,
          autoUpdate: true,
          updateChannel: 'beta',
          disableTranscriptStorage: true
        }
      },
      signingKey
    );

    const svc = new EnterprisePolicyService({
      platform: 'win32',
      readLocalWindowsRegistry: async () => parsedWin,
      fetchSignedRemoteConfig: async () => validRemote,
      remoteSigningKey: signingKey
    });

    const resolved = await svc.loadAndResolve({
      defaultLanguage: 'en',
      forceConsentBanner: false,
      autoUpdate: true
    });

    // מדיניות IT מקומית גוברת על קונפיגורציה מרוחקת והעדפת משתמש (AC-24)
    expect(resolved.policy.defaultLanguage).toBe('he');
    expect(resolved.sources.defaultLanguage).toBe('local_it');
    expect(resolved.policy.forceConsentBanner).toBe(true);
    expect(resolved.sources.forceConsentBanner).toBe('local_it');

    // קונפיגורציה מרוחקת חתומה חלה על שדות שלא ננעלו מקומית
    expect(resolved.policy.disableTranscriptStorage).toBe(true);
    expect(resolved.sources.disableTranscriptStorage).toBe('remote_org');

    // V-05: התקנת MSI נועלת autoUpdate=false גם אם הוגדר 1 ברישום או במרוחק!
    expect(resolved.policy.autoUpdate).toBe(false);
    expect(resolved.sources.autoUpdate).toBe('msi_lock');

    // macOS Managed Preferences normalization
    const parsedMac = normalizeRawItPolicyDict({
      OrgId: 'mac-org',
      ForceConsentBanner: true,
      DefaultLanguage: 'he',
      AutoUpdate: false,
      AllowedCaptureApps: ['us.zoom.xos', 'com.microsoft.teams2']
    });
    expect(parsedMac.orgId).toBe('mac-org');
    expect(parsedMac.autoUpdate).toBe(false);
    expect(parsedMac.allowedCaptureApps).toEqual(['us.zoom.xos', 'com.microsoft.teams2']);
  });

  it('דוחה קונפיגורציה מרוחקת שעברה שינוי (Tampering) או שפג תוקפה', () => {
    const signingKey = 'remote-config-hmac-secret-key-2026!';
    const valid = signRemoteConfigEnvelope(
      {
        version: 1,
        orgId: 'acme',
        issuedAtIso: new Date(Date.now() - 5000).toISOString(),
        expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
        policy: { forceConsentBanner: true }
      },
      signingKey
    );

    expect(verifySignedRemoteConfigEnvelope(valid, signingKey).valid).toBe(true);

    // שינוי שדה לאחר חתימה -> נדחה!
    const tampered = {
      ...valid,
      policy: { forceConsentBanner: false }
    };
    expect(verifySignedRemoteConfigEnvelope(tampered, signingKey).valid).toBe(false);

    // פג תוקף -> נדחה!
    const expired = signRemoteConfigEnvelope(
      {
        version: 1,
        orgId: 'acme',
        issuedAtIso: '2025-01-01T00:00:00Z',
        expiresAtIso: '2025-01-01T00:15:00Z',
        policy: { forceConsentBanner: true }
      },
      signingKey
    );
    expect(verifySignedRemoteConfigEnvelope(expired, signingKey).valid).toBe(false);
  });

  it('AC-26: משדרג מ-1.0.0 ל-1.0.1 כשחבילת העדכון חתומה ומאומתת, דוחה חבילה לא חתומה/פגומה ואוכף AUTOUPDATE=0 ו-Kill-switch', async () => {
    const payloadBytes = Buffer.from('signed-installer-binary-v1.0.1', 'utf8');
    const validSha = crypto.createHash('sha256').update(payloadBytes).digest('hex');

    let installedVersion: string | null = null;
    let currentManifest: ReleaseArtifactManifest = {
      version: '1.0.1',
      channel: 'stable',
      downloadUrl: 'https://updates.shicha.co.il/desktop/stable/Shicha-Setup-1.0.1-x64.exe',
      sha256Hex: validSha,
      codeSignatureValid: true,
      signerSubject: 'CN=Shicha Ltd',
      rolloutPercent: 100
    };

    const feed: UpdateFeedAdapter = {
      fetchLatestManifest: async () => currentManifest,
      downloadArtifactBytes: async () => payloadBytes,
      verifyPlatformSignature: async (_bytes, manifest) => manifest.codeSignatureValid,
      installArtifact: async (_bytes, version) => {
        installedVersion = version;
      }
    };

    const updater = new AutoUpdateController({
      currentVersion: '1.0.0',
      installId: 'machine-il-01',
      feed
    });

    // 1. שדרוג חתום 1.0.0 -> 1.0.1 מצליח (AC-26)
    const okRes = await updater.checkAndApplyUpdate({
      ...DEFAULT_ENTERPRISE_POLICY,
      installSource: 'nsis',
      autoUpdate: true
    });
    expect(okRes).toEqual({ status: 'updated', fromVersion: '1.0.0', toVersion: '1.0.1' });
    expect(installedVersion).toBe('1.0.1');

    // 2. גרסה לא חתומה נדחית! (AC-26)
    installedVersion = null;
    currentManifest = { ...currentManifest, codeSignatureValid: false };
    const unsignedRes = await updater.checkAndApplyUpdate({
      ...DEFAULT_ENTERPRISE_POLICY,
      installSource: 'nsis',
      autoUpdate: true
    });
    expect(unsignedRes.status).toBe('rejected_security');
    expect(installedVersion).toBeNull();

    // 3. כתובת HTTP לא מאובטחת נדחית!
    currentManifest = {
      ...currentManifest,
      codeSignatureValid: true,
      downloadUrl: 'http://updates.shicha.co.il/insecure.exe'
    };
    const httpRes = await updater.checkAndApplyUpdate({
      ...DEFAULT_ENTERPRISE_POLICY,
      installSource: 'nsis',
      autoUpdate: true
    });
    expect(httpRes.status).toBe('rejected_security');

    // 4. התקנת MSI (V-05 / AC-24) חוסמת עדכון אוטומטי לחלוטין
    const msiPolicy = mergeEnterprisePolicy({
      localItPolicy: { installSource: 'msi' }
    }).policy;
    const msiRes = await updater.checkAndApplyUpdate(msiPolicy);
    expect(msiRes.status).toBe('disabled_by_policy');

    // 5. Kill-switch ודטרמיניסטיות פריסה הדרגתית
    expect(isVersionBlockedByKillSwitch('1.0.0', '1.0.2')).toBe(true);
    expect(isVersionBlockedByKillSwitch('1.0.2', '1.0.2')).toBe(false);
    expect(computeRolloutBucket('machine-1', '1.1.0')).toBe(
      computeRolloutBucket('machine-1', '1.1.0')
    );
  });

  it('AC-25 / תצורת אריזה וחתימה: קובצי electron-builder, WiX MSI, entitlements, ADMX, mobileconfig ו-CI release קיימים וללא סודות', async () => {
    const builderYml = await fs.readFile(path.join(DESKTOP_ROOT, 'electron-builder.yml'), 'utf8');
    expect(builderYml).toContain('target: nsis');
    expect(builderYml).toContain('target: msi');
    expect(builderYml).toContain('target: dmg');
    expect(builderYml).toContain('target: pkg');
    expect(builderYml).toContain('hardenedRuntime: true');
    expect(builderYml).toContain('rfc3161TimeStampServer');
    expect(builderYml).toContain('afterSign: build/notarize.mjs');

    const wxi = await fs.readFile(path.join(DESKTOP_ROOT, 'build/msi-policy.wxi'), 'utf8');
    expect(wxi).toContain('Name="InstallSource" Value="msi"');
    expect(wxi).toContain('Id="AUTOUPDATE" Value="0"');

    const entitlements = await fs.readFile(
      path.join(DESKTOP_ROOT, 'build/entitlements.mac.plist'),
      'utf8'
    );
    expect(entitlements).toContain('com.apple.security.device.audio-input');
    expect(entitlements).toContain('com.apple.security.cs.allow-jit');

    const admx = await fs.readFile(path.join(DESKTOP_ROOT, 'build/policies/shicha.admx'), 'utf8');
    expect(admx).toContain('SOFTWARE\\Policies\\Shicha\\Copilot');

    const mobileconfig = await fs.readFile(
      path.join(DESKTOP_ROOT, 'build/policies/co.shicha.copilot.mobileconfig'),
      'utf8'
    );
    expect(mobileconfig).toContain('co.shicha.copilot');

    const releaseYml = await fs.readFile(
      path.join(REPO_ROOT, '.github/workflows/release.yml'),
      'utf8'
    );
    expect(releaseYml).toContain('secrets.WIN_CSC_LINK');
    expect(releaseYml).toContain('secrets.APPLE_APP_SPECIFIC_PASSWORD');
    expect(releaseYml).not.toMatch(/BEGIN (RSA )?PRIVATE KEY/);

    // בדיקת מחולל SHA256SUMS על תיקיית release זמנית דרך CLI אמיתי של Node
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shicha-rel-'));
    try {
      await fs.writeFile(path.join(tmpDir, 'Shicha-1.0.0-x64.msi'), Buffer.from('msi-bytes'));
      await execFileAsync(process.execPath, [
        path.join(DESKTOP_ROOT, 'build/verify-signatures.mjs'),
        tmpDir,
        '--checksums-only'
      ]);
      const sums = await fs.readFile(path.join(tmpDir, 'SHA256SUMS.txt'), 'utf8');
      expect(sums).toContain('Shicha-1.0.0-x64.msi');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('AC-30: ResourceBudgetMonitor מעריך עמידה וחריגה מתקציב CPU <= 5% ו-RAM <= 350MB', () => {
    const okMon = new ResourceBudgetMonitor();
    okMon.recordSample({ timestampMs: 1000, cpuPercent: 2.8, rssMb: 210 });
    okMon.recordSample({ timestampMs: 2000, cpuPercent: 3.6, rssMb: 245 });
    const okReport = okMon.getReport();
    expect(okReport.withinAc30Budget).toBe(true);
    expect(okReport.avgCpuPercent).toBe(3.2);
    expect(okReport.maxRssMb).toBe(245);

    const overMon = new ResourceBudgetMonitor();
    overMon.recordSample({ timestampMs: 1000, cpuPercent: 7.4, rssMb: 410 });
    expect(overMon.getReport().withinAc30Budget).toBe(false);
  });
});
