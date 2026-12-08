import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DisplayPositionStore, type DisplayWorkArea } from '../index.js';

const display1: DisplayWorkArea = {
  id: 101,
  scaleFactor: 1,
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
};

const display2HiDpi: DisplayWorkArea = {
  id: 202,
  scaleFactor: 2,
  workArea: { x: 1920, y: 0, width: 2560, height: 1400 }
};

describe('DisplayPositionStore — מיקום ברירת מחדל ב-RTL, ריבוי מסכים, DPI והצמדה לקצה', () => {
  it('ממקם כברירת מחדל בפינה הימנית-עליונה ב-RTL ובשמאלית-עליונה ב-LTR (סעיף 4.3)', () => {
    const store = new DisplayPositionStore();
    const rtlPos = store.resolvePosition(display1, { width: 392, height: 580 }, 'rtl');
    expect(rtlPos.x).toBe(1920 - 392 - 20);
    expect(rtlPos.y).toBe(20);

    const ltrPos = store.resolvePosition(display1, { width: 392, height: 580 }, 'ltr');
    expect(ltrPos.x).toBe(20);
    expect(ltrPos.y).toBe(20);
  });

  it('שומר מיקום נפרד לכל מסך, מצמיד לקצה (Snap 16px) ומונע בריחה מחוץ למסך', () => {
    const tmpFile = path.join(os.tmpdir(), `shicha-pos-${Date.now()}.json`);
    const store = new DisplayPositionStore(tmpFile);

    // גרירה קרוב לקצה השמאלי (10px <= 16px) תיצמד ל-0
    const snapped1 = store.savePosition(
      display1,
      { x: 10, y: 120 },
      { width: 392, height: 580 }
    );
    expect(snapped1).toEqual({ x: 0, y: 120 });

    // שמירה במסך שני (HiDPI)
    const snapped2 = store.savePosition(
      display2HiDpi,
      { x: 2200, y: 80 },
      { width: 392, height: 580 }
    );
    expect(snapped2).toEqual({ x: 2200, y: 80 });

    // טעינה מחדש מהדיסק ווידוא הפרדה בין מסך 1 למסך 2 + clamping אם החלון גדל
    const reloaded = new DisplayPositionStore(tmpFile);
    expect(reloaded.resolvePosition(display1, { width: 392, height: 580 })).toEqual({
      x: 0,
      y: 120
    });
    expect(reloaded.resolvePosition(display2HiDpi, { width: 392, height: 580 })).toEqual({
      x: 2200,
      y: 80
    });

    const clamped = reloaded.clampAndSnap(
      display1,
      { x: 5000, y: -300 },
      { width: 392, height: 580 }
    );
    expect(clamped).toEqual({ x: 1920 - 392, y: 0 });

    fs.rmSync(tmpFile, { force: true });
  });
});
