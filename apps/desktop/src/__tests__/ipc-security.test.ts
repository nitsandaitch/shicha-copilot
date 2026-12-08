import { describe, expect, it } from 'vitest';
import {
  dispatchValidatedIpcCommand,
  OverlayController,
  type OverlayWindowPort
} from '../index.js';

const noopWindow: OverlayWindowPort = {
  showInactive() {},
  hide() {},
  focus() {},
  blur() {},
  setAlwaysOnTop() {},
  setVisibleOnAllWorkspaces() {},
  setIgnoreMouseEvents() {},
  setFocusable() {},
  setContentProtection() {},
  setOpacity() {},
  getBounds: () => ({ x: 0, y: 0, width: 310, height: 58 }),
  setBounds() {},
  getTitle: () => 'שיחה'
};

describe('IPC Security — אימות Zod קשיח ואכיפת מדיניות הסכמה (כלל 6)', () => {
  it('דוחה מטעני IPC זדוניים או חורגים מסכמת Zod', async () => {
    const ctrl = new OverlayController({
      window: noopWindow,
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => ({
        id: 1,
        scaleFactor: 1,
        workArea: { x: 0, y: 0, width: 1920, height: 1080 }
      })
    });

    await expect(
      dispatchValidatedIpcCommand(ctrl, {
        kind: 'shell:exec',
        command: 'calc.exe'
      })
    ).rejects.toThrow(/IPC validation failed/);

    await expect(
      dispatchValidatedIpcCommand(ctrl, {
        kind: 'window:move-by',
        deltaX: 999999,
        deltaY: 0
      })
    ).rejects.toThrow(/IPC validation failed/);
  });

  it('מונע התחלת האזנה ללא אישור הודעת הסכמה כש-ForceConsentBanner פעיל', async () => {
    const ctrl = new OverlayController({
      window: noopWindow,
      platform: 'win32',
      osMajorOrBuild: 22631,
      forceConsentBanner: true,
      getDisplayForPoint: () => ({
        id: 1,
        scaleFactor: 1,
        workArea: { x: 0, y: 0, width: 1920, height: 1080 }
      })
    });

    await expect(
      dispatchValidatedIpcCommand(ctrl, {
        kind: 'session:start',
        consentConfirmed: false
      })
    ).rejects.toThrow(/הסכמה/);

    const okSnap = await dispatchValidatedIpcCommand(ctrl, {
      kind: 'session:start',
      consentConfirmed: true
    });
    expect(okSnap.isRecording).toBe(true);
    expect(okSnap.state).toBe('S4_LIVE_EXPANDED');
  });
});
