import crypto from 'node:crypto';
import {
  compareSemver,
  isVersionBlockedByKillSwitch,
  type EffectiveEnterprisePolicy,
  type UpdateChannel
} from '@shicha/shared';

export interface ReleaseArtifactManifest {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly downloadUrl: string;
  readonly sha256Hex: string;
  /** חתימת קוד מאומתת (Authenticode ב-Windows / Apple Developer ID ב-macOS) */
  readonly codeSignatureValid: boolean;
  readonly signerSubject?: string;
  /** אחוז פריסה הדרגתית (5 -> 25 -> 100) לפי סעיף 9.6 */
  readonly rolloutPercent: number;
  readonly minRequiredVersion?: string;
}

export interface UpdateFeedAdapter {
  fetchLatestManifest(channel: UpdateChannel): Promise<ReleaseArtifactManifest | null>;
  downloadArtifactBytes(url: string): Promise<Buffer>;
  verifyPlatformSignature(artifactBytes: Buffer, manifest: ReleaseArtifactManifest): Promise<boolean>;
  installArtifact(artifactBytes: Buffer, version: string): Promise<void>;
}

export type UpdateCheckOutcome =
  | { readonly status: 'disabled_by_policy'; readonly reasonHe: string }
  | { readonly status: 'kill_switch_blocked'; readonly minRequiredVersion: string; readonly reasonHe: string }
  | { readonly status: 'up_to_date'; readonly currentVersion: string }
  | { readonly status: 'deferred_by_rollout'; readonly targetVersion: string; readonly rolloutPercent: number }
  | { readonly status: 'rejected_security'; readonly reasonHe: string }
  | { readonly status: 'updated'; readonly fromVersion: string; readonly toVersion: string };

/**
 * חישוב דטרמיניסטי של אחוזון פריסה הדרגתית (0..99) לפי מזהה התקנה (סעיף 9.6: 5% -> 25% -> 100%).
 */
export function computeRolloutBucket(installId: string, targetVersion: string): number {
  const hash = crypto
    .createHash('sha256')
    .update(`${installId}:${targetVersion}`, 'utf8')
    .digest();
  return hash.readUInt16BE(0) % 100;
}

/**
 * בקר עדכון אוטומטי מאובטח (עוטף `electron-updater` — סעיף 9.6, V-05, AC-24, AC-26):
 * - אוכף `AUTOUPDATE=0` וביטול אוטומטי בהתקנת MSI.
 * - מאמת ערוץ (`stable`/`beta`/`internal`), פריסה הדרגתית ו-Kill-switch.
 * - מחייב HTTPS בלבד, אימות SHA-256 ואימות חתימת קוד (Authenticode / codesign) לפני התקנה.
 */
export class AutoUpdateController {
  private readonly currentVersion: string;
  private readonly installId: string;
  private readonly feed: UpdateFeedAdapter;

  constructor(options: {
    readonly currentVersion: string;
    readonly installId: string;
    readonly feed: UpdateFeedAdapter;
  }) {
    this.currentVersion = options.currentVersion;
    this.installId = options.installId;
    this.feed = options.feed;
  }

  public async checkAndApplyUpdate(
    policy: EffectiveEnterprisePolicy
  ): Promise<UpdateCheckOutcome> {
    if (policy.installSource === 'msi') {
      return {
        status: 'disabled_by_policy',
        reasonHe: 'עדכון אוטומטי מושבת בהתקנת MSI (AUTOUPDATE=0) — העדכון מנוהל דרך Intune/GPO (V-05).'
      };
    }

    if (!policy.autoUpdate) {
      return {
        status: 'disabled_by_policy',
        reasonHe: 'עדכון אוטומטי מושבת על פי מדיניות הארגון (AutoUpdate=0).'
      };
    }

    if (isVersionBlockedByKillSwitch(this.currentVersion, policy.minRequiredVersion)) {
      return {
        status: 'kill_switch_blocked',
        minRequiredVersion: policy.minRequiredVersion!,
        reasonHe: `גרסה ${this.currentVersion} חסומה — נדרשת לפחות גרסה ${policy.minRequiredVersion}.`
      };
    }

    const manifest = await this.feed.fetchLatestManifest(policy.updateChannel);
    if (!manifest) {
      return { status: 'up_to_date', currentVersion: this.currentVersion };
    }

    if (
      manifest.minRequiredVersion &&
      isVersionBlockedByKillSwitch(this.currentVersion, manifest.minRequiredVersion)
    ) {
      // גם בגרסה חסומה נאפשר שדרוג חתום אם העדכון זמין; אם אין גרסה חדשה נחסום
      if (compareSemver(manifest.version, this.currentVersion) <= 0) {
        return {
          status: 'kill_switch_blocked',
          minRequiredVersion: manifest.minRequiredVersion,
          reasonHe: `גרסה ${this.currentVersion} חסומה ב-Kill-Switch — יש לשדרג ל-${manifest.minRequiredVersion}.`
        };
      }
    }

    if (compareSemver(manifest.version, this.currentVersion) <= 0) {
      return { status: 'up_to_date', currentVersion: this.currentVersion };
    }

    // אכיפת HTTPS בלבד (סעיף 9.6)
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(manifest.downloadUrl);
    } catch {
      return { status: 'rejected_security', reasonHe: 'כתובת הורדת העדכון אינה תקינה.' };
    }
    if (parsedUrl.protocol !== 'https:') {
      return {
        status: 'rejected_security',
        reasonHe: 'עדכון נדחה: נדרש חיבור HTTPS מאובטח בלבד.'
      };
    }

    // פריסה הדרגתית (למעט מקרה Kill-switch שבו השדרוג חובה)
    const mandatoryUpgrade =
      manifest.minRequiredVersion !== undefined &&
      isVersionBlockedByKillSwitch(this.currentVersion, manifest.minRequiredVersion);
    if (!mandatoryUpgrade && manifest.rolloutPercent < 100) {
      const bucket = computeRolloutBucket(this.installId, manifest.version);
      if (bucket >= manifest.rolloutPercent) {
        return {
          status: 'deferred_by_rollout',
          targetVersion: manifest.version,
          rolloutPercent: manifest.rolloutPercent
        };
      }
    }

    const bytes = await this.feed.downloadArtifactBytes(manifest.downloadUrl);

    // אימות שלמות SHA-256
    const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actualSha.toLowerCase() !== manifest.sha256Hex.toLowerCase()) {
      return {
        status: 'rejected_security',
        reasonHe: 'עדכון נדחה: אימות SHA-256 נכשל (קובץ פגום או שונה בדרך).'
      };
    }

    // אימות חתימת קוד (Authenticode / Developer ID) לפני התקנה (AC-26)
    const signatureOk =
      manifest.codeSignatureValid &&
      (await this.feed.verifyPlatformSignature(bytes, manifest));
    if (!signatureOk) {
      return {
        status: 'rejected_security',
        reasonHe: 'עדכון נדחה: חבילת ההתקנה אינה חתומה בחתימת קוד מאומתת (AC-26).'
      };
    }

    await this.feed.installArtifact(bytes, manifest.version);
    return {
      status: 'updated',
      fromVersion: this.currentVersion,
      toVersion: manifest.version
    };
  }
}
