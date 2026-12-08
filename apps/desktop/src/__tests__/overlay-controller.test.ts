import { describe, expect, it, vi } from 'vitest';
import {
  buildTrayMenuTemplate,
  createTrayIconRgbaBitmap,
  deriveTrayVisualStatus,
  OverlayController,
  type DisplayWorkArea,
  type OverlayWindowPort
} from '../index.js';

function createMockWindowPort() {
  let bounds = { x: 100, y: 100, width: 310, height: 58 };
  const calls = {
    showInactive: 0,
    hide: 0,
    focus: 0,
    blur: 0,
    alwaysOnTopLevels: [] as Array<string | undefined>,
    ignoreMouse: [] as Array<{ ignore: boolean; forward?: boolean }>,
    focusable: [] as boolean[],
    contentProtection: [] as boolean[],
    opacity: [] as number[],
    visibleOnAllWorkspaces: 0
  };

  const port: OverlayWindowPort = {
    showInactive() {
      calls.showInactive += 1;
    },
    hide() {
      calls.hide += 1;
    },
    focus() {
      calls.focus += 1;
    },
    blur() {
      calls.blur += 1;
    },
    setAlwaysOnTop(_flag, level) {
      calls.alwaysOnTopLevels.push(level);
    },
    setVisibleOnAllWorkspaces() {
      calls.visibleOnAllWorkspaces += 1;
    },
    setIgnoreMouseEvents(ignore, opts) {
      calls.ignoreMouse.push({ ignore, forward: opts?.forward });
    },
    setFocusable(f) {
      calls.focusable.push(f);
    },
    setContentProtection(enable) {
      calls.contentProtection.push(enable);
    },
    setOpacity(op) {
      calls.opacity.push(op);
    },
    getBounds() {
      return bounds;
    },
    setBounds(next) {
      bounds = { ...next };
    },
    getTitle() {
      return 'שיחה';
    }
  };

  return { port, calls, getBounds: () => bounds };
}

const primaryDisplay: DisplayWorkArea = {
  id: 1,
  scaleFactor: 1.25,
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
};

describe('OverlayController — מכונת מצבים, פוקוס, Click-through, Ghost ו-Tray (AC-2,3,4,7,17)', () => {
  it('מציג ב-showInactive עם screen-saver level, הגנת שיתוף מסך, focusable=false ו-click-through (AC-2,3,4)', () => {
    const { port, calls } = createMockWindowPort();
    const ctrl = new OverlayController({
      window: port,
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => primaryDisplay,
      initialState: 'S1_COLLAPSED'
    });

    ctrl.initializeWindow();

    expect(calls.showInactive).toBe(1);
    expect(calls.focus).toBe(0);
    expect(calls.alwaysOnTopLevels[0]).toBe('screen-saver');
    expect(calls.contentProtection).toEqual([true]);
    expect(calls.focusable).toEqual([false]);
    expect(calls.ignoreMouse[0]).toEqual({ ignore: true, forward: true });
  });

  it('מאפשר פוקוס מקלדת אך ורק בשדה Ask AI ומשחרר אותו מיד בסיום (AC-3)', async () => {
    const { port, calls } = createMockWindowPort();
    const ctrl = new OverlayController({
      window: port,
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => primaryDisplay
    });
    ctrl.initializeWindow();

    await ctrl.handleCommand({ kind: 'window:set-focusable', focusable: true });
    expect(ctrl.getSnapshot().focusable).toBe(true);
    expect(calls.focus).toBe(1);

    await ctrl.handleCommand({ kind: 'window:set-focusable', focusable: false });
    expect(ctrl.getSnapshot().focusable).toBe(false);
    expect(calls.blur).toBe(1);
  });

  it('תומך במצב Ghost (55% שקיפות + click-through מלא) וב-Panic (הסתרה והשהיית הקלטה) (AC-4)', async () => {
    const { port, calls } = createMockWindowPort();
    const ctrl = new OverlayController({
      window: port,
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => primaryDisplay
    });
    ctrl.initializeWindow();

    await ctrl.handleCommand({ kind: 'session:start', consentConfirmed: true });
    expect(ctrl.getSnapshot().isRecording).toBe(true);

    await ctrl.handleCommand({ kind: 'window:set-ghost', enabled: true });
    expect(ctrl.getSnapshot().ghostMode).toBe(true);
    expect(ctrl.getSnapshot().opacity).toBe(0.55);
    expect(calls.ignoreMouse[calls.ignoreMouse.length - 1]).toEqual({
      ignore: true,
      forward: false
    });

    await ctrl.handleCommand({ kind: 'window:panic' });
    expect(ctrl.getSnapshot().state).toBe('S0_HIDDEN_TRAY');
    expect(ctrl.getSnapshot().isRecording).toBe(false);
    expect(ctrl.getSnapshot().ghostMode).toBe(false);
    expect(calls.hide).toBeGreaterThanOrEqual(1);
  });

  it('מקפיא ספירה לאחור של כרטיס הצעה ב-hover ומצמיד אותו ב-Pin (AC-17)', async () => {
    const { port } = createMockWindowPort();
    const ctrl = new OverlayController({
      window: port,
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => primaryDisplay
    });
    ctrl.initializeWindow();
    await ctrl.handleCommand({ kind: 'session:start', consentConfirmed: true });

    const initialSec = ctrl.getSnapshot().activeCard?.remainingSeconds ?? 10;
    ctrl.tickSecond();
    expect(ctrl.getSnapshot().activeCard?.remainingSeconds).toBe(initialSec - 1);

    // הקפאה ב-hover
    await ctrl.handleCommand({ kind: 'card:hover', frozen: true });
    ctrl.tickSecond();
    expect(ctrl.getSnapshot().activeCard?.remainingSeconds).toBe(initialSec - 1);

    // שחרור hover והצמדה (Pin)
    await ctrl.handleCommand({ kind: 'card:hover', frozen: false });
    await ctrl.handleCommand({ kind: 'card:toggle-pin' });
    ctrl.tickSecond();
    expect(ctrl.getSnapshot().activeCard?.pinned).toBe(true);
    expect(ctrl.getSnapshot().activeCard?.remainingSeconds).toBe(initialSec - 1);
  });

  it('מבדיל בין Quit רגיל (הסתרה ל-Tray תוך המשך הקלטה!) לבין Quit Completely, ובונה תפריט ואייקון Tray (AC-7)', async () => {
    const quitCompletelySpy = vi.fn();
    const { port } = createMockWindowPort();
    const ctrl = new OverlayController({
      window: port,
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => primaryDisplay,
      onQuitCompletely: quitCompletelySpy
    });
    ctrl.initializeWindow();
    await ctrl.handleCommand({ kind: 'session:start', consentConfirmed: true });

    // Quit רגיל -> מסתיר ל-Tray אך הקלטה פעילה ממשיכה! (סעיף 4.2)
    await ctrl.handleCommand({ kind: 'app:quit-to-tray' });
    expect(ctrl.getSnapshot().state).toBe('S0_HIDDEN_TRAY');
    expect(ctrl.getSnapshot().isRecording).toBe(true);
    expect(quitCompletelySpy).not.toHaveBeenCalled();

    expect(deriveTrayVisualStatus(ctrl.getSnapshot())).toBe('listening');
    const iconBuf = createTrayIconRgbaBitmap('listening', 16);
    expect(iconBuf.byteLength).toBe(16 * 16 * 4);

    const menu = buildTrayMenuTemplate(ctrl.getSnapshot(), {
      onToggleVisibility: () => {},
      onToggleRecording: () => {},
      onToggleGhost: () => {},
      onOpenSettings: () => {},
      onSnoozeOneHour: () => {},
      onHideToTray: () => {},
      onQuitCompletely: () => {}
    });
    expect(menu.some((m) => m.id === 'quit-completely')).toBe(true);
    expect(menu.some((m) => m.id === 'hide-to-tray')).toBe(true);

    // Quit Completely -> עוצר הקלטה וסוגר לחלוטין
    await ctrl.handleCommand({ kind: 'app:quit-completely' });
    expect(ctrl.getSnapshot().isRecording).toBe(false);
    expect(quitCompletelySpy).toHaveBeenCalledTimes(1);
  });
});
