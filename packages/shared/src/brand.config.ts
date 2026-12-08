/**
 * קובץ מיתוג מרכזי (כלל 9 בסעיף 17 של ה-PRD).
 * השם «שיחה» (Shicha) משמש כ-placeholder בלבד וניתן להחלפה בנקודה אחת לפני השקה מסחרית.
 */
export interface HotkeyBinding {
  readonly action:
    | 'toggleToolbar'
    | 'toggleRecording'
    | 'askAi'
    | 'closePanel'
    | 'pinSuggestion'
    | 'copyLastSuggestion'
    | 'toggleGhost'
    | 'panicHideAndPause';
  readonly winAccelerator: string;
  readonly macAccelerator: string;
  /** קוד מקש פיזי (PS/2 Set 1 Scan Code) כדי שהקיצור יעבוד גם בפריסת מקלדת עברית (AC-6) */
  readonly physicalScanCode: number;
  readonly virtualKeyHex: number;
}

export const BRAND_CONFIG = {
  productNameHe: 'שיחה',
  productNameEn: 'Shicha',
  taglineHe: 'עוזר מכירות AI בזמן אמת',
  taglineEn: 'Real-Time AI Sales Copilot',
  vendorId: 'Shicha',
  appId: 'co.shicha.copilot',
  windowsRegistryPolicyPath: 'HKLM\\SOFTWARE\\Policies\\Shicha\\Copilot',
  macosPreferenceDomain: 'co.shicha.copilot',
  defaultLocale: 'he' as const,
  supportedLocales: ['he', 'en'] as const,
  cardLifetimeSeconds: 10,
  minAutoCardIntervalSeconds: 8,
  talkBalanceWarningThreshold: 0.65,
  silenceAutoStopMinutes: 10
} as const;

export const DEFAULT_HOTKEYS: readonly HotkeyBinding[] = [
  {
    action: 'toggleToolbar',
    winAccelerator: 'CommandOrControl+Shift+Space',
    macAccelerator: 'CommandOrControl+Shift+Space',
    physicalScanCode: 0x39,
    virtualKeyHex: 0x20 // VK_SPACE
  },
  {
    action: 'toggleRecording',
    winAccelerator: 'CommandOrControl+Shift+L',
    macAccelerator: 'CommandOrControl+Shift+L',
    physicalScanCode: 0x26,
    virtualKeyHex: 0x4c // 'L'
  },
  {
    action: 'askAi',
    winAccelerator: 'CommandOrControl+Shift+Enter',
    macAccelerator: 'CommandOrControl+Shift+Enter',
    physicalScanCode: 0x1c,
    virtualKeyHex: 0x0d // VK_RETURN
  },
  {
    action: 'closePanel',
    winAccelerator: 'CommandOrControl+Shift+W',
    macAccelerator: 'CommandOrControl+Shift+W',
    physicalScanCode: 0x11,
    virtualKeyHex: 0x57 // 'W'
  },
  {
    action: 'pinSuggestion',
    winAccelerator: 'CommandOrControl+Shift+P',
    macAccelerator: 'CommandOrControl+Shift+P',
    physicalScanCode: 0x19,
    virtualKeyHex: 0x50 // 'P'
  },
  {
    action: 'copyLastSuggestion',
    winAccelerator: 'CommandOrControl+Shift+C',
    macAccelerator: 'CommandOrControl+Shift+C',
    physicalScanCode: 0x2e,
    virtualKeyHex: 0x43 // 'C'
  },
  {
    action: 'toggleGhost',
    winAccelerator: 'CommandOrControl+Shift+G',
    macAccelerator: 'CommandOrControl+Shift+G',
    physicalScanCode: 0x22,
    virtualKeyHex: 0x47 // 'G'
  },
  {
    action: 'panicHideAndPause',
    winAccelerator: 'CommandOrControl+Shift+X',
    macAccelerator: 'CommandOrControl+Shift+X',
    physicalScanCode: 0x2d,
    virtualKeyHex: 0x58 // 'X'
  }
] as const;
