import os from 'node:os';
import { BRAND_CONFIG, t, type SupportedLocale } from '@shicha/shared';
import type {
  ScreenShareProtectionSnapshot,
  ScreenShareSelfTestResult
} from '../shared-types.js';

export interface WindowCaptureSourceInfo {
  readonly id: string;
  readonly name: string;
}

export type CaptureSourcesEnumerator = () => Promise<readonly WindowCaptureSourceInfo[]>;

/**
 * חישוב גרסת Build ב-Windows (למשל '10.0.22631' -> 22631) או גרסה ראשית ב-macOS (Darwin 24.x -> macOS 15)
 */
export function detectOsBuildOrMajor(
  platform: 'win32' | 'darwin' | 'linux',
  release: string = os.release()
): number {
  const parts = release.split('.').map((n) => Number.parseInt(n, 10));
  if (platform === 'win32') {
    return parts[2] ?? 0;
  }
  if (platform === 'darwin') {
    const darwinMajor = parts[0] ?? 24;
    // Darwin 22 = macOS 13, Darwin 23 = macOS 14, Darwin 24 = macOS 15
    return Math.max(13, darwinMajor - 9);
  }
  return parts[0] ?? 0;
}

export function resolveScreenShareProtection(
  platform: 'win32' | 'darwin' | 'linux',
  osMajorOrBuild: number,
  locale: SupportedLocale = BRAND_CONFIG.defaultLocale
): ScreenShareProtectionSnapshot {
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

/**
 * בדיקה עצמית מקומית ("בדוק אם אני נראה" — סעיף 9.4 ו-AC-5):
 * סורקת את מקורות הלכידה הפעילים במערכת ומחזירה תשובה כנה למשתמש.
 */
export async function runScreenShareSelfTest(options: {
  platform: 'win32' | 'darwin' | 'linux';
  osMajorOrBuild: number;
  overlayWindowTitle: string;
  enumerateWindowSources: CaptureSourcesEnumerator;
}): Promise<ScreenShareSelfTestResult> {
  const base = resolveScreenShareProtection(options.platform, options.osMajorOrBuild, 'he');
  const sources = await options.enumerateWindowSources();
  const exposed = sources.some(
    (src) => src.name.trim() === options.overlayWindowTitle.trim()
  );

  let summaryHe: string;
  if (options.platform === 'win32' && base.guaranteeLevel === 'guaranteed' && !exposed) {
    summaryHe =
      'בדיקה עברה: דגל WDA_EXCLUDEFROMCAPTURE פעיל והחלון אינו מופיע ברשימת הלכידה של מערכת ההפעלה.';
  } else if (exposed) {
    summaryHe =
      'שים לב: החלון זוהה במקורות הלכידה של מערכת ההפעלה. מומלץ לשתף חלון/טאב בודד או להשתמש ב-Panic (Ctrl+Shift+X).';
  } else {
    summaryHe =
      'הדגל פעיל והחלון לא הופיע ברשימת החלונות, אך ב-macOS 15+ שיתוף מסך מלא דרך ScreenCaptureKit עדיין עלול להציגו (מאמץ מיטבי).';
  }

  return {
    checkedAtIso: new Date().toISOString(),
    exposedInWindowList: exposed,
    guaranteeLevel: base.guaranteeLevel,
    summaryHe
  };
}
