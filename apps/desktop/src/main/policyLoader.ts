import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import {
  mergeEnterprisePolicy,
  PartialEnterprisePolicySchema,
  SignedRemoteConfigEnvelopeSchema,
  type PartialEnterprisePolicy,
  type ResolvedEnterprisePolicy,
  type SignedRemoteConfigEnvelope
} from '@shicha/shared';

const execFileAsync = promisify(execFile);

export const WINDOWS_POLICY_REGISTRY_PATH = 'HKLM\\SOFTWARE\\Policies\\Shicha\\Copilot';
export const MACOS_MANAGED_PLIST_PATH =
  '/Library/Managed Preferences/co.shicha.copilot.plist';

type RawPolicyDict = Record<string, unknown>;

function toBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === '1' || v === '0x1' || v === 'true' || v === 'yes') return true;
    if (v === '0' || v === '0x0' || v === 'false' || v === 'no') return false;
  }
  return undefined;
}

function toStringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    const parts = value
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : undefined;
  }
  return undefined;
}

/**
 * ממיר מילון גולמי (מ-Windows Registry או macOS Managed Preferences) ל-`PartialEnterprisePolicy`
 * מאומת מול Zod (סעיף 9.9, AC-24).
 */
export function normalizeRawItPolicyDict(raw: RawPolicyDict): PartialEnterprisePolicy {
  const get = (...keys: string[]): unknown => {
    for (const k of keys) {
      if (raw[k] !== undefined) return raw[k];
      const lower = k.toLowerCase();
      for (const [rk, rv] of Object.entries(raw)) {
        if (rk.toLowerCase() === lower) return rv;
      }
    }
    return undefined;
  };

  const candidate: Record<string, unknown> = {};
  const orgId = get('OrgId', 'ORG_ID', 'orgId');
  if (typeof orgId === 'string' && orgId.trim()) candidate.orgId = orgId.trim();

  const enrollmentToken = get('EnrollmentToken', 'ENROLLMENT_TOKEN', 'enrollmentToken');
  if (typeof enrollmentToken === 'string' && enrollmentToken.trim()) {
    candidate.enrollmentToken = enrollmentToken.trim();
  }

  const ssoRequired = toBoolean(get('SsoRequired', 'ssoRequired'));
  if (ssoRequired !== undefined) candidate.ssoRequired = ssoRequired;

  const defaultLanguage = get('DefaultLanguage', 'DEFAULT_LANG', 'defaultLanguage');
  if (typeof defaultLanguage === 'string' && defaultLanguage.trim()) {
    candidate.defaultLanguage = defaultLanguage.trim().toLowerCase();
  }

  const allowHide = toBoolean(get('AllowHideFromScreenShare', 'allowHideFromScreenShare'));
  if (allowHide !== undefined) candidate.allowHideFromScreenShare = allowHide;

  const forceConsent = toBoolean(get('ForceConsentBanner', 'forceConsentBanner'));
  if (forceConsent !== undefined) candidate.forceConsentBanner = forceConsent;

  const dataRegion = get('DataRegion', 'DATA_REGION', 'dataRegion');
  if (typeof dataRegion === 'string' && dataRegion.trim()) {
    candidate.dataRegion = dataRegion.trim().toLowerCase();
  }

  const autoUpdate = toBoolean(get('AutoUpdate', 'AUTOUPDATE', 'autoUpdate'));
  if (autoUpdate !== undefined) candidate.autoUpdate = autoUpdate;

  const updateChannel = get('UpdateChannel', 'updateChannel');
  if (typeof updateChannel === 'string' && updateChannel.trim()) {
    candidate.updateChannel = updateChannel.trim().toLowerCase();
  }

  const allowedApps = toStringArray(get('AllowedCaptureApps', 'allowedCaptureApps'));
  if (allowedApps) candidate.allowedCaptureApps = allowedApps;

  const blockedApps = toStringArray(get('BlockedApps', 'blockedApps'));
  if (blockedApps) candidate.blockedApps = blockedApps;

  const disableTranscript = toBoolean(
    get('DisableTranscriptStorage', 'disableTranscriptStorage')
  );
  if (disableTranscript !== undefined) candidate.disableTranscriptStorage = disableTranscript;

  const proxy = get('Proxy', 'proxy');
  if (typeof proxy === 'string' && proxy.trim()) candidate.proxy = proxy.trim();

  const telemetry = get('TelemetryLevel', 'telemetryLevel');
  if (typeof telemetry === 'string' && telemetry.trim()) {
    candidate.telemetryLevel = telemetry.trim().toLowerCase();
  }

  const minVersion = get('MinRequiredVersion', 'minRequiredVersion');
  if (typeof minVersion === 'string' && minVersion.trim()) {
    candidate.minRequiredVersion = minVersion.trim();
  }

  const installSource = get('InstallSource', 'installSource');
  if (typeof installSource === 'string' && installSource.trim()) {
    candidate.installSource = installSource.trim().toLowerCase();
  }

  return PartialEnterprisePolicySchema.parse(candidate);
}

/**
 * מפרסר פלט של `reg query HKLM\SOFTWARE\Policies\Shicha\Copilot` ב-Windows.
 */
export function parseWindowsRegQueryOutput(stdout: string): PartialEnterprisePolicy {
  const dict: RawPolicyDict = {};
  const lines = stdout.split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s+([^\s]+)\s+REG_(?:SZ|DWORD|EXPAND_SZ|MULTI_SZ)\s+(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!.trim();
    const rawVal = match[2]!.trim();
    if (/^0x[0-9a-f]+$/i.test(rawVal)) {
      dict[key] = Number.parseInt(rawVal, 16);
    } else {
      dict[key] = rawVal;
    }
  }
  return normalizeRawItPolicyDict(dict);
}

/**
 * יצירה ואימות של קונפיגורציה מרוחקת חתומה ב-HMAC-SHA256 (סעיף 9.9 — מתרענן כל 15 דקות).
 */
function canonicalRemotePayload(
  envelope: Omit<SignedRemoteConfigEnvelope, 'signatureHex'>
): string {
  return JSON.stringify({
    version: envelope.version,
    orgId: envelope.orgId,
    issuedAtIso: envelope.issuedAtIso,
    expiresAtIso: envelope.expiresAtIso,
    policy: envelope.policy
  });
}

export function signRemoteConfigEnvelope(
  payload: Omit<SignedRemoteConfigEnvelope, 'signatureHex'>,
  signingKey: string
): SignedRemoteConfigEnvelope {
  const signatureHex = crypto
    .createHmac('sha256', signingKey)
    .update(canonicalRemotePayload(payload), 'utf8')
    .digest('hex');
  return SignedRemoteConfigEnvelopeSchema.parse({ ...payload, signatureHex });
}

export function verifySignedRemoteConfigEnvelope(
  rawEnvelope: unknown,
  signingKey: string,
  nowMs: number = Date.now()
): { valid: true; envelope: SignedRemoteConfigEnvelope } | { valid: false; reasonHe: string } {
  const parsed = SignedRemoteConfigEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) {
    return { valid: false, reasonHe: 'מבנה הקונפיגורציה המרוחקת אינו תקין' };
  }
  const env = parsed.data;
  const expiresMs = Date.parse(env.expiresAtIso);
  if (!Number.isFinite(expiresMs) || expiresMs < nowMs) {
    return { valid: false, reasonHe: 'תוקף הקונפיגורציה המרוחקת פג' };
  }

  const expectedHex = crypto
    .createHmac('sha256', signingKey)
    .update(
      canonicalRemotePayload({
        version: env.version,
        orgId: env.orgId,
        issuedAtIso: env.issuedAtIso,
        expiresAtIso: env.expiresAtIso,
        policy: env.policy
      }),
      'utf8'
    )
    .digest('hex');

  const actualBuf = Buffer.from(env.signatureHex.toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  if (
    actualBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(actualBuf, expectedBuf)
  ) {
    return { valid: false, reasonHe: 'חתימת הקונפיגורציה המרוחקת נכשלה באימות' };
  }

  return { valid: true, envelope: env };
}

export interface PolicyLoaderDeps {
  readonly platform?: NodeJS.Platform;
  readonly readLocalWindowsRegistry?: () => Promise<PartialEnterprisePolicy>;
  readonly readLocalMacManagedPrefs?: () => Promise<PartialEnterprisePolicy>;
  readonly fetchSignedRemoteConfig?: () => Promise<unknown>;
  readonly remoteSigningKey?: string;
}

/**
 * שירות מדיניות IT ארגונית לאפליקציית הדסקטופ:
 * קורא מדיניות מקומית (Windows Registry / macOS Managed Preferences),
 * מאמת קונפיגורציה מרוחקת חתומה, וממזג לפי סדר העדיפויות המחייב (AC-24).
 */
export class EnterprisePolicyService {
  private readonly platform: NodeJS.Platform;
  private readonly deps: PolicyLoaderDeps;
  private refreshTimer: NodeJS.Timeout | null = null;
  private current: ResolvedEnterprisePolicy = mergeEnterprisePolicy({});

  constructor(deps: PolicyLoaderDeps = {}) {
    this.deps = deps;
    this.platform = deps.platform ?? process.platform;
  }

  public getCurrent(): ResolvedEnterprisePolicy {
    return this.current;
  }

  public async loadAndResolve(
    userPrefs?: PartialEnterprisePolicy
  ): Promise<ResolvedEnterprisePolicy> {
    const localItPolicy = await this.readLocalItPolicy();
    let remoteConfig: PartialEnterprisePolicy | undefined;

    if (this.deps.fetchSignedRemoteConfig && this.deps.remoteSigningKey) {
      try {
        const raw = await this.deps.fetchSignedRemoteConfig();
        const verified = verifySignedRemoteConfigEnvelope(raw, this.deps.remoteSigningKey);
        if (verified.valid) {
          remoteConfig = verified.envelope.policy;
        }
      } catch {
        // במקרה של כשל רשת ממשיכים עם המדיניות המקומית וברירות המחדל
      }
    }

    this.current = mergeEnterprisePolicy({
      userPrefs,
      remoteConfig,
      localItPolicy
    });
    return this.current;
  }

  public startPeriodicRefresh(
    userPrefsProvider: () => PartialEnterprisePolicy | undefined,
    intervalMs: number = 15 * 60_000,
    onResolved?: (resolved: ResolvedEnterprisePolicy) => void
  ): void {
    this.stopPeriodicRefresh();
    this.refreshTimer = setInterval(() => {
      void this.loadAndResolve(userPrefsProvider()).then((res) => onResolved?.(res));
    }, intervalMs);
    this.refreshTimer.unref?.();
  }

  public stopPeriodicRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private async readLocalItPolicy(): Promise<PartialEnterprisePolicy | undefined> {
    if (this.platform === 'win32') {
      if (this.deps.readLocalWindowsRegistry) {
        return this.deps.readLocalWindowsRegistry();
      }
      try {
        const { stdout } = await execFileAsync('reg', [
          'query',
          WINDOWS_POLICY_REGISTRY_PATH
        ]);
        return parseWindowsRegQueryOutput(stdout);
      } catch {
        return undefined;
      }
    }

    if (this.platform === 'darwin') {
      if (this.deps.readLocalMacManagedPrefs) {
        return this.deps.readLocalMacManagedPrefs();
      }
      try {
        await fs.access(MACOS_MANAGED_PLIST_PATH);
        const { stdout } = await execFileAsync('plutil', [
          '-convert',
          'json',
          '-o',
          '-',
          MACOS_MANAGED_PLIST_PATH
        ]);
        const parsed = JSON.parse(stdout) as RawPolicyDict;
        return normalizeRawItPolicyDict(parsed);
      } catch {
        return undefined;
      }
    }

    return undefined;
  }
}
