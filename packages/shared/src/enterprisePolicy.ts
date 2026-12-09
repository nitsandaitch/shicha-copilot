import { z } from 'zod';

// ============================================================================
// שלב 8 — מדיניות IT ארגונית (Registry / Managed Preferences), קונפיגורציה
// מרוחקת חתומה, ערוצי עדכון אוטומטי ו-Kill-switch (סעיפים 9.6–9.9, AC-24, AC-26)
// ============================================================================

export const UpdateChannelSchema = z.enum(['stable', 'beta', 'internal']);
export type UpdateChannel = z.infer<typeof UpdateChannelSchema>;

export const PolicyLanguageSchema = z.enum(['he', 'en', 'auto']);
export type PolicyLanguage = z.infer<typeof PolicyLanguageSchema>;

export const PolicyDataRegionSchema = z.enum(['il', 'eu', 'us']);
export type PolicyDataRegion = z.infer<typeof PolicyDataRegionSchema>;

export const TelemetryLevelSchema = z.enum(['off', 'basic', 'full']);
export type TelemetryLevel = z.infer<typeof TelemetryLevelSchema>;

export const InstallSourceSchema = z.enum(['nsis', 'msi', 'dmg', 'pkg', 'dev']);
export type InstallSource = z.infer<typeof InstallSourceSchema>;

export const PartialEnterprisePolicySchema = z.object({
  orgId: z.string().min(1).max(120).optional(),
  enrollmentToken: z.string().min(1).max(256).optional(),
  ssoRequired: z.boolean().optional(),
  defaultLanguage: PolicyLanguageSchema.optional(),
  allowHideFromScreenShare: z.boolean().optional(),
  forceConsentBanner: z.boolean().optional(),
  dataRegion: PolicyDataRegionSchema.optional(),
  autoUpdate: z.boolean().optional(),
  updateChannel: UpdateChannelSchema.optional(),
  allowedCaptureApps: z.array(z.string().min(1)).optional(),
  blockedApps: z.array(z.string().min(1)).optional(),
  disableTranscriptStorage: z.boolean().optional(),
  proxy: z.string().max(512).optional(),
  telemetryLevel: TelemetryLevelSchema.optional(),
  minRequiredVersion: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
  installSource: InstallSourceSchema.optional()
});
export type PartialEnterprisePolicy = z.infer<typeof PartialEnterprisePolicySchema>;

export const EffectiveEnterprisePolicySchema = z.object({
  orgId: z.string().optional(),
  enrollmentToken: z.string().optional(),
  ssoRequired: z.boolean(),
  defaultLanguage: PolicyLanguageSchema,
  allowHideFromScreenShare: z.boolean(),
  forceConsentBanner: z.boolean(),
  dataRegion: PolicyDataRegionSchema,
  autoUpdate: z.boolean(),
  updateChannel: UpdateChannelSchema,
  allowedCaptureApps: z.array(z.string()),
  blockedApps: z.array(z.string()),
  disableTranscriptStorage: z.boolean(),
  proxy: z.string().optional(),
  telemetryLevel: TelemetryLevelSchema,
  minRequiredVersion: z.string().optional(),
  installSource: InstallSourceSchema
});
export type EffectiveEnterprisePolicy = z.infer<typeof EffectiveEnterprisePolicySchema>;

export type PolicySourceLayer =
  | 'default'
  | 'user'
  | 'remote_org'
  | 'local_it'
  | 'msi_lock';

export interface ResolvedEnterprisePolicy {
  readonly policy: EffectiveEnterprisePolicy;
  readonly sources: Record<keyof EffectiveEnterprisePolicy, PolicySourceLayer>;
  readonly lockedByItKeys: readonly (keyof EffectiveEnterprisePolicy)[];
}

export const SignedRemoteConfigEnvelopeSchema = z.object({
  version: z.literal(1),
  orgId: z.string().min(1),
  issuedAtIso: z.string().min(1),
  expiresAtIso: z.string().min(1),
  policy: PartialEnterprisePolicySchema,
  /** חתימת HMAC-SHA256 בפורמט hex על JSON קנוני של (version, orgId, issuedAtIso, expiresAtIso, policy) */
  signatureHex: z.string().regex(/^[0-9a-f]{64}$/i)
});
export type SignedRemoteConfigEnvelope = z.infer<typeof SignedRemoteConfigEnvelopeSchema>;

export const DEFAULT_ENTERPRISE_POLICY: EffectiveEnterprisePolicy = {
  ssoRequired: false,
  defaultLanguage: 'he',
  allowHideFromScreenShare: true,
  forceConsentBanner: true,
  dataRegion: 'il',
  autoUpdate: true,
  updateChannel: 'stable',
  allowedCaptureApps: [],
  blockedApps: [],
  disableTranscriptStorage: false,
  telemetryLevel: 'basic',
  installSource: 'dev'
};

const POLICY_KEYS: readonly (keyof EffectiveEnterprisePolicy)[] = [
  'orgId',
  'enrollmentToken',
  'ssoRequired',
  'defaultLanguage',
  'allowHideFromScreenShare',
  'forceConsentBanner',
  'dataRegion',
  'autoUpdate',
  'updateChannel',
  'allowedCaptureApps',
  'blockedApps',
  'disableTranscriptStorage',
  'proxy',
  'telemetryLevel',
  'minRequiredVersion',
  'installSource'
];

/**
 * מיזוג שכבות מדיניות לפי סעיף 9.9 (AC-24):
 * מדיניות IT מקומית (Registry / Managed Preferences) > קונפיגורציה מרוחקת חתומה > העדפת משתמש > ברירת מחדל.
 * בנוסף (V-05): בהתקנת MSI (`installSource === 'msi'`) נאכף `autoUpdate = false` ללא אפשרות עקיפה.
 */
export function mergeEnterprisePolicy(layers: {
  readonly userPrefs?: PartialEnterprisePolicy;
  readonly remoteConfig?: PartialEnterprisePolicy;
  readonly localItPolicy?: PartialEnterprisePolicy;
}): ResolvedEnterprisePolicy {
  const effective: Record<string, unknown> = { ...DEFAULT_ENTERPRISE_POLICY };
  const sources = {} as Record<keyof EffectiveEnterprisePolicy, PolicySourceLayer>;
  const lockedByItKeys: (keyof EffectiveEnterprisePolicy)[] = [];

  for (const key of POLICY_KEYS) {
    sources[key] = 'default';
  }

  const applyLayer = (
    layer: PartialEnterprisePolicy | undefined,
    layerName: PolicySourceLayer
  ) => {
    if (!layer) {
      return;
    }
    for (const key of POLICY_KEYS) {
      const value = layer[key];
      if (value !== undefined) {
        effective[key] = value;
        sources[key] = layerName;
        if (layerName === 'local_it' && !lockedByItKeys.includes(key)) {
          lockedByItKeys.push(key);
        }
      }
    }
  };

  applyLayer(layers.userPrefs, 'user');
  applyLayer(layers.remoteConfig, 'remote_org');
  applyLayer(layers.localItPolicy, 'local_it');

  // V-05: electron-updater אינו מעדכן התקנות MSI — אכיפת AUTOUPDATE=0 אוטומטית
  if (effective.installSource === 'msi') {
    effective.autoUpdate = false;
    sources.autoUpdate = 'msi_lock';
    if (!lockedByItKeys.includes('autoUpdate')) {
      lockedByItKeys.push('autoUpdate');
    }
  }

  return {
    policy: EffectiveEnterprisePolicySchema.parse(effective),
    sources,
    lockedByItKeys
  };
}

/**
 * השוואת גרסאות SemVer (`major.minor.patch`) עבור Auto-Update ו-Kill-Switch (סעיף 9.6).
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function isVersionBlockedByKillSwitch(
  currentVersion: string,
  minRequiredVersion?: string
): boolean {
  if (!minRequiredVersion) {
    return false;
  }
  return compareSemver(currentVersion, minRequiredVersion) < 0;
}
