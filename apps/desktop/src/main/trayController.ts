import type { OverlaySnapshot } from '../shared-types.js';

export type TrayVisualStatus = 'idle' | 'listening' | 'paused' | 'error';

export interface TrayMenuActionHandlers {
  readonly onToggleVisibility: () => void;
  readonly onToggleRecording: () => void;
  readonly onToggleGhost: () => void;
  readonly onOpenControlCenter?: () => void;
  readonly onOpenSettings: () => void;
  readonly onSnoozeOneHour: () => void;
  readonly onHideToTray: () => void;
  readonly onQuitCompletely: () => void;
}

export interface TrayMenuItemDescriptor {
  readonly id: string;
  readonly label?: string;
  readonly type?: 'normal' | 'separator' | 'checkbox';
  readonly checked?: boolean;
  readonly enabled?: boolean;
  readonly click?: () => void;
}

/** גזירת צבע מצב אייקון ה-Tray לפי סעיף 4.8 ב-PRD (אפור/ירוק/צהוב/אדום) */
export function deriveTrayVisualStatus(
  snapshot: Pick<OverlaySnapshot, 'state' | 'isRecording'>
): TrayVisualStatus {
  if (snapshot.state === 'S7_ERROR_DEGRADED') {
    return 'error';
  }
  if (snapshot.isRecording) {
    return 'listening';
  }
  if (snapshot.state === 'S5_PAUSED') {
    return 'paused';
  }
  return 'idle';
}

/** יצירת באפר RGBA 16x16 עם עיגול חיווי צבעוני ברור לכל מצב ללא תלות בקובץ חיצוני */
export function createTrayIconRgbaBitmap(status: TrayVisualStatus, size = 16): Buffer {
  const colors: Record<TrayVisualStatus, [number, number, number, number]> = {
    idle: [148, 163, 184, 255], // אפור
    listening: [34, 197, 94, 255], // ירוק
    paused: [234, 179, 8, 255], // צהוב
    error: [239, 68, 68, 255] // אדום
  };
  const [r, g, b, a] = colors[status];
  const buf = Buffer.alloc(size * size * 4, 0);
  const center = (size - 1) / 2;
  const radiusSq = (size * 0.4) ** 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distSq = (x - center) ** 2 + (y - center) ** 2;
      if (distSq <= radiusSq) {
        const offset = (y * size + x) * 4;
        // BGRA byte order on Windows/macOS nativeImage.createFromBitmap, or RGBA; symmetric circle look
        buf[offset] = b;
        buf[offset + 1] = g;
        buf[offset + 2] = r;
        buf[offset + 3] = a;
      }
    }
  }
  return buf;
}

/** בניית תפריט Tray / Menu Bar מלא בעברית בהתאם לסעיף 4.8 ו-AC-7 */
export function buildTrayMenuTemplate(
  snapshot: Pick<OverlaySnapshot, 'state' | 'isRecording' | 'ghostMode'>,
  handlers: TrayMenuActionHandlers
): TrayMenuItemDescriptor[] {
  const isVisible = snapshot.state !== 'S0_HIDDEN_TRAY';

  return [
    {
      id: 'status-header',
      label: snapshot.isRecording
        ? '● «שיחה» — מאזין לשיחה'
        : snapshot.state === 'S5_PAUSED'
          ? '⏸ «שיחה» — מושהה'
          : '○ «שיחה» — בהמתנה',
      enabled: false
    },
    { id: 'sep-1', type: 'separator' },
    {
      id: 'toggle-recording',
      label: snapshot.isRecording ? 'עצור / השהה הקלטה' : 'התחל הקלטה',
      click: handlers.onToggleRecording
    },
    {
      id: 'toggle-visibility',
      label: isVisible ? 'הסתר חלון צף' : 'הצג חלון צף',
      click: handlers.onToggleVisibility
    },
    {
      id: 'toggle-ghost',
      label: 'מצב Ghost (שקוף לעכבר 55%)',
      type: 'checkbox',
      checked: snapshot.ghostMode,
      click: handlers.onToggleGhost
    },
    ...(handlers.onOpenControlCenter
      ? [
          {
            id: 'open-control-center',
            label: 'פתח מרכז בקרה ומאגר ידע (Dashboard)...',
            click: handlers.onOpenControlCenter
          }
        ]
      : []),
    {
      id: 'open-settings',
      label: 'הגדרות ובדיקת שיתוף מסך...',
      click: handlers.onOpenSettings
    },
    {
      id: 'snooze-1h',
      label: 'השהה זיהוי אוטומטי לשעה',
      click: handlers.onSnoozeOneHour
    },
    { id: 'sep-2', type: 'separator' },
    {
      id: 'hide-to-tray',
      label: 'סגור למגש המערכת (Quit)',
      click: handlers.onHideToTray
    },
    {
      id: 'quit-completely',
      label: 'יציאה לחלוטין (Quit Completely)',
      click: handlers.onQuitCompletely
    }
  ];
}
