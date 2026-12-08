import fs from 'node:fs';
import path from 'node:path';

export interface DisplayWorkArea {
  readonly id: number;
  readonly scaleFactor: number;
  readonly workArea: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface SavedWindowPoint {
  readonly x: number;
  readonly y: number;
  readonly scaleFactor: number;
  readonly updatedAtIso: string;
}

const SNAP_THRESHOLD_PX = 16;
const DEFAULT_MARGIN_PX = 20;

/**
 * שמירת מיקום החלון הצף לפי מזהה מסך (multi-monitor, DPI שונה 100-200%),
 * הצמדה (Snap) לקצוות המסך, ומיקום ברירת מחדל בקצה הימני-עליון ב-RTL (סעיף 4.3 ו-9.3).
 */
export class DisplayPositionStore {
  private readonly positions = new Map<string, SavedWindowPoint>();
  private readonly filePath: string | null;

  public constructor(storageFilePath?: string) {
    this.filePath = storageFilePath ?? null;
    this.loadFromDisk();
  }

  public getDefaultPosition(
    display: DisplayWorkArea,
    windowSize: { width: number; height: number },
    dir: 'rtl' | 'ltr' = 'rtl'
  ): { x: number; y: number } {
    const { workArea } = display;
    const x =
      dir === 'rtl'
        ? workArea.x + workArea.width - windowSize.width - DEFAULT_MARGIN_PX
        : workArea.x + DEFAULT_MARGIN_PX;
    const y = workArea.y + DEFAULT_MARGIN_PX;

    return this.clampAndSnap(display, { x, y }, windowSize);
  }

  public resolvePosition(
    display: DisplayWorkArea,
    windowSize: { width: number; height: number },
    dir: 'rtl' | 'ltr' = 'rtl'
  ): { x: number; y: number } {
    const saved = this.positions.get(String(display.id));
    if (!saved) {
      return this.getDefaultPosition(display, windowSize, dir);
    }
    return this.clampAndSnap(display, { x: saved.x, y: saved.y }, windowSize);
  }

  public savePosition(
    display: DisplayWorkArea,
    rawPoint: { x: number; y: number },
    windowSize: { width: number; height: number }
  ): { x: number; y: number } {
    const snapped = this.clampAndSnap(display, rawPoint, windowSize);
    this.positions.set(String(display.id), {
      x: snapped.x,
      y: snapped.y,
      scaleFactor: display.scaleFactor,
      updatedAtIso: new Date().toISOString()
    });
    this.persistToDisk();
    return snapped;
  }

  public clampAndSnap(
    display: DisplayWorkArea,
    point: { x: number; y: number },
    windowSize: { width: number; height: number }
  ): { x: number; y: number } {
    const { workArea } = display;
    const minX = workArea.x;
    const maxX = Math.max(workArea.x, workArea.x + workArea.width - windowSize.width);
    const minY = workArea.y;
    const maxY = Math.max(workArea.y, workArea.y + workArea.height - windowSize.height);

    let x = Math.min(Math.max(point.x, minX), maxX);
    let y = Math.min(Math.max(point.y, minY), maxY);

    if (Math.abs(x - minX) <= SNAP_THRESHOLD_PX) {
      x = minX;
    } else if (Math.abs(maxX - x) <= SNAP_THRESHOLD_PX) {
      x = maxX;
    }

    if (Math.abs(y - minY) <= SNAP_THRESHOLD_PX) {
      y = minY;
    } else if (Math.abs(maxY - y) <= SNAP_THRESHOLD_PX) {
      y = maxY;
    }

    return { x, y };
  }

  private loadFromDisk(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      return;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Record<
        string,
        SavedWindowPoint
      >;
      for (const [key, val] of Object.entries(raw)) {
        if (typeof val?.x === 'number' && typeof val?.y === 'number') {
          this.positions.set(key, val);
        }
      }
    } catch {
      // קובץ מיקומים פגום לא יפיל את עליית החלון הצף
    }
  }

  private persistToDisk(): void {
    if (!this.filePath) {
      return;
    }
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const serializable = Object.fromEntries(this.positions.entries());
      fs.writeFileSync(this.filePath, JSON.stringify(serializable, null, 2), 'utf8');
    } catch {
      // התעלמות משגיאת כתיבה בסביבת קריאה-בלבד
    }
  }
}
