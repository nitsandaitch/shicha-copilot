import type { OverlayState } from '@shicha/shared';

export interface HardenedWindowPreferences {
  readonly preload?: string;
  readonly contextIsolation: true;
  readonly nodeIntegration: false;
  readonly sandbox: true;
  readonly webSecurity: true;
  readonly allowRunningInsecureContent: false;
  readonly spellcheck: false;
}

export interface WindowDimensions {
  readonly width: number;
  readonly height: number;
}

export interface OverlayBrowserWindowConfig {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
  readonly show: false;
  readonly frame: false;
  readonly transparent: true;
  readonly backgroundColor: '#00000000';
  readonly hasShadow: false;
  readonly thickFrame: false;
  readonly resizable: boolean;
  readonly skipTaskbar: true;
  readonly focusable: false;
  readonly alwaysOnTop: true;
  readonly type?: 'panel' | 'toolbar';
  readonly webPreferences: HardenedWindowPreferences;
}

/** מידות החלון הצף לכל מצב במכונת המצבים (סעיף 4.2 ו-4.4 ב-PRD) */
export const STATE_DIMENSIONS: Readonly<Record<OverlayState, WindowDimensions>> = {
  S0_HIDDEN_TRAY: { width: 296, height: 56 },
  S1_COLLAPSED: { width: 310, height: 58 },
  S2_DETECTED: { width: 360, height: 220 },
  S3_LIVE_COMPACT: { width: 360, height: 245 },
  S4_LIVE_EXPANDED: { width: 392, height: 580 },
  S5_PAUSED: { width: 350, height: 175 },
  S6_WRAP_UP: { width: 400, height: 540 },
  S7_ERROR_DEGRADED: { width: 360, height: 215 },
  S8_ONBOARDING: { width: 392, height: 430 }
};

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' ws://localhost:* wss://*",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join('; ');

export function getHardenedWebPreferences(preloadPath?: string): HardenedWindowPreferences {
  return {
    ...(preloadPath ? { preload: preloadPath } : {}),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: false
  };
}

/**
 * בניית תצורת BrowserWindow מוקשחת ומותאמת מערכת הפעלה (Windows-first + macOS NSPanel)
 * מאומת מול תיעוד Electron הרשמי — ראו docs/VERIFICATION.md V-07.
 */
export function buildOverlayBrowserWindowConfig(options: {
  platform: 'win32' | 'darwin' | 'linux';
  initialState: OverlayState;
  preloadPath?: string;
  x?: number;
  y?: number;
}): OverlayBrowserWindowConfig {
  const dims = STATE_DIMENSIONS[options.initialState];

  return {
    width: dims.width,
    height: dims.height,
    ...(options.x !== undefined && options.y !== undefined
      ? { x: options.x, y: options.y }
      : {}),
    show: false, // מוצג דרך showInactive() בלבד כדי לא לגנוב פוקוס (AC-3)
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    thickFrame: false, // מונע ארטיפקטים של מסגרת שינוי גודל ב-Windows 10/11
    resizable: options.initialState === 'S4_LIVE_EXPANDED',
    skipTaskbar: true,
    focusable: false, // WS_EX_NOACTIVATE — מופעל זמנית רק בשדה Ask AI (AC-3)
    alwaysOnTop: true,
    ...(options.platform === 'darwin'
      ? { type: 'panel' as const } // NSWindowStyleMaskNonactivatingPanel ב-macOS
      : {}),
    webPreferences: getHardenedWebPreferences(options.preloadPath)
  };
}
