import fs from 'node:fs';
import path from 'node:path';

export interface DesktopServerSettings {
  readonly gatewayHttpUrl: string;
  readonly dashboardUrl: string;
  readonly outputDeviceId: string;
}

export const DEFAULT_DESKTOP_SERVER_SETTINGS: DesktopServerSettings = {
  gatewayHttpUrl: 'http://127.0.0.1:4000',
  dashboardUrl: 'http://127.0.0.1:3000',
  outputDeviceId: ''
};

/**
 * ממיר כתובת HTTP/HTTPS של שרת ה-Gateway לכתובת WebSocket חיה (`/ws/live`).
 */
export function httpUrlToLiveWsUrl(httpUrl: string): string {
  const cleaned = httpUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(cleaned);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${parsed.host}/ws/live`;
}

/**
 * אחסון הגדרות חיבור שרת והתקן שמע של אפליקציית ה-Desktop (Windows + macOS),
 * כדי שהתקנת `.exe`/`.msi` עצמאית במוקד תוכל להתחבר לשרת Gateway/Dashboard בלי Terminal.
 */
export class DesktopSettingsStore {
  private readonly filePath: string | null;
  private current: DesktopServerSettings;

  public constructor(
    filePath?: string,
    defaults: Partial<DesktopServerSettings> = {}
  ) {
    this.filePath = filePath ?? null;
    this.current = {
      ...DEFAULT_DESKTOP_SERVER_SETTINGS,
      ...defaults
    };
    this.loadFromDisk();
  }

  public get(): DesktopServerSettings {
    return { ...this.current };
  }

  public update(patch: Partial<DesktopServerSettings>): DesktopServerSettings {
    const next: DesktopServerSettings = {
      gatewayHttpUrl: (patch.gatewayHttpUrl ?? this.current.gatewayHttpUrl).trim().replace(/\/+$/, ''),
      dashboardUrl: (patch.dashboardUrl ?? this.current.dashboardUrl).trim().replace(/\/+$/, ''),
      outputDeviceId: (patch.outputDeviceId ?? this.current.outputDeviceId).trim()
    };
    this.current = next;
    this.saveToDisk();
    return this.get();
  }

  private loadFromDisk(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      return;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<DesktopServerSettings>;
      if (typeof raw.gatewayHttpUrl === 'string' && /^https?:\/\//i.test(raw.gatewayHttpUrl)) {
        this.current = { ...this.current, gatewayHttpUrl: raw.gatewayHttpUrl.replace(/\/+$/, '') };
      }
      if (typeof raw.dashboardUrl === 'string' && /^https?:\/\//i.test(raw.dashboardUrl)) {
        this.current = { ...this.current, dashboardUrl: raw.dashboardUrl.replace(/\/+$/, '') };
      }
      if (typeof raw.outputDeviceId === 'string') {
        this.current = { ...this.current, outputDeviceId: raw.outputDeviceId };
      }
    } catch {
      // קובץ הגדרות פגום — נשאר עם ברירת מחדל בטוחה
    }
  }

  private saveToDisk(): void {
    if (!this.filePath) {
      return;
    }
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.current, null, 2), 'utf8');
    } catch {
      // שגיאת כתיבה לא קריטית
    }
  }
}
