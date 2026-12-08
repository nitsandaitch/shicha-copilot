import { describe, expect, it, vi } from 'vitest';
import {
  buildPhysicalAccelerator,
  GlobalHotkeyManager,
  type GlobalShortcutRegistrar
} from '../index.js';

function createFakeRegistrar(blockedAccelerators: Set<string> = new Set()) {
  const active = new Map<string, () => void>();
  const registrar: GlobalShortcutRegistrar = {
    register(accelerator, callback) {
      if (blockedAccelerators.has(accelerator) || active.has(accelerator)) {
        return false;
      }
      active.set(accelerator, callback);
      return true;
    },
    isRegistered(accelerator) {
      return active.has(accelerator);
    },
    unregisterAll() {
      active.clear();
    }
  };

  return {
    registrar,
    trigger: (accelerator: string) => active.get(accelerator)?.()
  };
}

describe('GlobalHotkeyManager — רישום לפי קוד מקש פיזי וזיהוי התנגשויות (סעיף 4.7, AC-6)', () => {
  it('מתרגם scancodes פיזיים למקשים בלתי-תלויי פריסה (עובד בעברית ובאנגלית)', () => {
    expect(buildPhysicalAccelerator(0x39)).toBe('CommandOrControl+Shift+Space');
    expect(buildPhysicalAccelerator(0x26)).toBe('CommandOrControl+Shift+L');
    expect(buildPhysicalAccelerator(0x1c)).toBe('CommandOrControl+Shift+Enter');
    expect(buildPhysicalAccelerator(0x22)).toBe('CommandOrControl+Shift+G');
    expect(buildPhysicalAccelerator(0x2d)).toBe('CommandOrControl+Shift+X');
  });

  it('מזהה התנגשות כשקיצור תפוס ע״י אפליקציה אחרת ורושם חלופה אוטומטית (Ctrl+Alt+Shift+<Key>)', () => {
    const blocked = new Set(['CommandOrControl+Shift+L']);
    const { registrar, trigger } = createFakeRegistrar(blocked);
    const manager = new GlobalHotkeyManager(registrar);

    const onToggleRec = vi.fn();
    const onPanic = vi.fn();

    const statuses = manager.registerAll({
      toggleToolbar: () => {},
      toggleRecording: onToggleRec,
      askAi: () => {},
      closePanel: () => {},
      pinSuggestion: () => {},
      copyLastSuggestion: () => {},
      toggleGhost: () => {},
      panicHideAndPause: onPanic
    });

    const recStatus = statuses.find((s) => s.action === 'toggleRecording');
    expect(recStatus?.hadConflict).toBe(true);
    expect(recStatus?.usingFallback).toBe(true);
    expect(recStatus?.activeAccelerator).toBe('CommandOrControl+Alt+Shift+L');

    trigger('CommandOrControl+Alt+Shift+L');
    expect(onToggleRec).toHaveBeenCalledTimes(1);

    const panicStatus = statuses.find((s) => s.action === 'panicHideAndPause');
    expect(panicStatus?.hadConflict).toBe(false);
    trigger('CommandOrControl+Shift+X');
    expect(onPanic).toHaveBeenCalledTimes(1);
  });
});
