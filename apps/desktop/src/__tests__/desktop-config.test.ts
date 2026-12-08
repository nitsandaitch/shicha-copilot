import { describe, expect, it } from 'vitest';
import {
  buildOverlayBrowserWindowConfig,
  CONTENT_SECURITY_POLICY,
  getHardenedWebPreferences,
  resolveScreenShareProtection,
  runScreenShareSelfTest
} from '../index.js';

describe('@shicha/desktop — הקשחת BrowserWindow, CSP וכנות בשיתוף מסך (AC-2, AC-5)', () => {
  it('בונה חלון שקוף, frameless, ללא thickFrame וללא גניבת פוקוס עם sandbox מלא (כלל 6)', () => {
    const prefs = getHardenedWebPreferences('/app/preload.js');
    expect(prefs.contextIsolation).toBe(true);
    expect(prefs.nodeIntegration).toBe(false);
    expect(prefs.sandbox).toBe(true);

    const winCfg = buildOverlayBrowserWindowConfig({
      platform: 'win32',
      initialState: 'S4_LIVE_EXPANDED',
      preloadPath: '/app/preload.js'
    });
    expect(winCfg.frame).toBe(false);
    expect(winCfg.transparent).toBe(true);
    expect(winCfg.thickFrame).toBe(false);
    expect(winCfg.focusable).toBe(false);
    expect(winCfg.alwaysOnTop).toBe(true);
    expect(winCfg.show).toBe(false);
    expect(winCfg.type).toBeUndefined();

    const macCfg = buildOverlayBrowserWindowConfig({
      platform: 'darwin',
      initialState: 'S1_COLLAPSED'
    });
    expect(macCfg.type).toBe('panel');
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
  });

  it('מדווח הסתרה מלאה ב-Windows 10 2004+ ומאמץ מיטבי ב-macOS 15+, ומריץ בדיקה עצמית (AC-5, כלל 10)', async () => {
    const win11 = resolveScreenShareProtection('win32', 22631, 'he');
    expect(win11.guaranteeLevel).toBe('guaranteed');
    expect(win11.flagEnabled).toBe(true);
    expect(win11.userFacingStatus).toContain('כן');

    const mac15 = resolveScreenShareProtection('darwin', 15, 'he');
    expect(mac15.guaranteeLevel).toBe('best-effort');
    expect(mac15.userFacingStatus).toContain('מאמץ מיטבי');

    const selfTestHidden = await runScreenShareSelfTest({
      platform: 'win32',
      osMajorOrBuild: 22631,
      overlayWindowTitle: 'שיחה',
      enumerateWindowSources: async () => [{ id: 'w1', name: 'Zoom Workplace' }]
    });
    expect(selfTestHidden.exposedInWindowList).toBe(false);
    expect(selfTestHidden.summaryHe).toContain('WDA_EXCLUDEFROMCAPTURE');

    const selfTestExposed = await runScreenShareSelfTest({
      platform: 'darwin',
      osMajorOrBuild: 15,
      overlayWindowTitle: 'שיחה',
      enumerateWindowSources: async () => [
        { id: 'w1', name: 'Zoom Workplace' },
        { id: 'w2', name: 'שיחה' }
      ]
    });
    expect(selfTestExposed.exposedInWindowList).toBe(true);
    expect(selfTestExposed.summaryHe).toContain('החלון זוהה');
  });
});
