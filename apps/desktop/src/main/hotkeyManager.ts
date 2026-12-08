import { DEFAULT_HOTKEYS, type HotkeyBinding } from '@shicha/shared';
import type { HotkeyRegistrationStatus } from '../shared-types.js';

export interface GlobalShortcutRegistrar {
  register(accelerator: string, callback: () => void): boolean;
  isRegistered(accelerator: string): boolean;
  unregisterAll(): void;
}

/**
 * טבלת מיפוי קוד מקש פיזי (PS/2 Set 1 Scan Code) לשם מקש פיזי תקני ב-Electron/Win32.
 * מבטיח שקיצורים גלובליים יעבדו באופן זהה גם כשפריסת המקלדת היא עברית (למשל 'ך' על מקש L, 'ע' על G, 'ס' על X)
 * ולא יתבססו על תו Unicode מוקלד (סעיף 4.7, AC-6, אימות V-04).
 */
const SCANCODE_TO_PHYSICAL_KEY: Readonly<Record<number, string>> = {
  0x39: 'Space',
  0x26: 'L',
  0x1c: 'Enter',
  0x11: 'W',
  0x19: 'P',
  0x2e: 'C',
  0x22: 'G',
  0x2d: 'X'
};

/**
 * חלופות אוטומטיות במקרה שקיצור ברירת המחדל תפוס ע"י תוכנה אחרת במחשב הנציג (זיהוי התנגשות — סעיף 4.7)
 */
const FALLBACK_MODIFIER = 'CommandOrControl+Alt+Shift';

export function buildPhysicalAccelerator(scancode: number, modifier = 'CommandOrControl+Shift'): string {
  const keyToken = SCANCODE_TO_PHYSICAL_KEY[scancode];
  if (!keyToken) {
    throw new Error(`קוד מקש פיזי לא מוכר: 0x${scancode.toString(16)}`);
  }
  return `${modifier}+${keyToken}`;
}

export class GlobalHotkeyManager {
  private statuses: HotkeyRegistrationStatus[] = [];

  public constructor(private readonly registrar: GlobalShortcutRegistrar) {}

  public registerAll(
    handlers: Readonly<Record<HotkeyBinding['action'], () => void>>,
    bindings: readonly HotkeyBinding[] = DEFAULT_HOTKEYS
  ): readonly HotkeyRegistrationStatus[] {
    this.registrar.unregisterAll();
    const results: HotkeyRegistrationStatus[] = [];

    for (const binding of bindings) {
      const primary = buildPhysicalAccelerator(binding.physicalScanCode, 'CommandOrControl+Shift');
      const fallback = buildPhysicalAccelerator(binding.physicalScanCode, FALLBACK_MODIFIER);
      const callback = handlers[binding.action];

      const primaryOk =
        this.registrar.register(primary, callback) &&
        this.registrar.isRegistered(primary);

      if (primaryOk) {
        results.push({
          action: binding.action,
          primaryAccelerator: primary,
          activeAccelerator: primary,
          physicalScanCode: binding.physicalScanCode,
          virtualKeyHex: binding.virtualKeyHex,
          registered: true,
          hadConflict: false,
          usingFallback: false
        });
        continue;
      }

      // התנגשות זוהתה! מנסים לרשום קיצור חלופי אוטומטי (Ctrl+Alt+Shift+<PhysicalKey>)
      const fallbackOk =
        this.registrar.register(fallback, callback) &&
        this.registrar.isRegistered(fallback);

      results.push({
        action: binding.action,
        primaryAccelerator: primary,
        activeAccelerator: fallbackOk ? fallback : null,
        physicalScanCode: binding.physicalScanCode,
        virtualKeyHex: binding.virtualKeyHex,
        registered: fallbackOk,
        hadConflict: true,
        usingFallback: fallbackOk
      });
    }

    this.statuses = results;
    return results;
  }

  public getStatuses(): readonly HotkeyRegistrationStatus[] {
    return this.statuses;
  }

  public dispose(): void {
    this.registrar.unregisterAll();
    this.statuses = [];
  }
}
