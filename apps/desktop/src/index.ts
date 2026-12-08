import { BRAND_CONFIG, t, type SupportedLocale } from '@shicha/shared';

export interface HardenedWindowPreferences {
  readonly contextIsolation: true;
  readonly nodeIntegration: false;
  readonly sandbox: true;
  readonly webSecurity: true;
}

export interface ScreenShareProtectionStatus {
  readonly flagEnabled: boolean;
  readonly guaranteeLevel: 'guaranteed' | 'best-effort' | 'legacy-black-box';
  readonly userFacingStatus: string;
}

/** הקשחת Electron מחייבת לפי סעיף 11.1 וכלל 6 (תיבנה במלואה בשלב 1) */
export function getHardenedWebPreferences(): HardenedWindowPreferences {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true
  };
}

/**
 * דיווח כן ושקוף על הסתרת החלון משיתוף מסך לפי מערכת הפעלה וגרסה
 * בהתאם לסעיף 9.4, כלל 10 ואימות V-03 ב-docs/VERIFICATION.md.
 */
export function resolveScreenShareProtection(
  platform: 'win32' | 'darwin' | 'linux',
  osMajorOrBuild: number,
  locale: SupportedLocale = BRAND_CONFIG.defaultLocale
): ScreenShareProtectionStatus {
  if (platform === 'win32') {
    if (osMajorOrBuild >= 19041) {
      return {
        flagEnabled: true,
        guaranteeLevel: 'guaranteed',
        userFacingStatus: t(locale, 'app.screenshare.win.hidden')
      };
    }
    return {
      flagEnabled: false,
      guaranteeLevel: 'legacy-black-box',
      userFacingStatus:
        'גרסת Windows ישנה מ-2004 (Build 19041): החלון עלול להופיע כריבוע שחור בשיתוף מסך'
    };
  }

  return {
    flagEnabled: true,
    guaranteeLevel: 'best-effort',
    userFacingStatus: t(locale, 'app.screenshare.mac.best_effort')
  };
}
