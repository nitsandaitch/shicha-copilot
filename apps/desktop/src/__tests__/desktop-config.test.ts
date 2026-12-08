import { describe, expect, it } from 'vitest';
import {
  getHardenedWebPreferences,
  resolveScreenShareProtection
} from '../index.js';

describe('@shicha/desktop — הקשחת חלון וכנות בשיתוף מסך', () => {
  it('אוכף contextIsolation, sandbox ואיסור nodeIntegration (כלל 6)', () => {
    const prefs = getHardenedWebPreferences();
    expect(prefs.contextIsolation).toBe(true);
    expect(prefs.nodeIntegration).toBe(false);
    expect(prefs.sandbox).toBe(true);
  });

  it('מדווח הסתרה מלאה ב-Windows 10 2004+ ומאמץ מיטבי כנה ב-macOS 15+ (כלל 10, AC-5)', () => {
    const win11 = resolveScreenShareProtection('win32', 22631, 'he');
    expect(win11.guaranteeLevel).toBe('guaranteed');
    expect(win11.userFacingStatus).toContain('כן');

    const mac15 = resolveScreenShareProtection('darwin', 15, 'he');
    expect(mac15.guaranteeLevel).toBe('best-effort');
    expect(mac15.userFacingStatus).toContain('מאמץ מיטבי');
  });
});
