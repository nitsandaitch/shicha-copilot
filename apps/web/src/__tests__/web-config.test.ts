import { describe, expect, it } from 'vitest';
import { getDashboardShellMeta } from '../index.js';

describe('@shicha/web — תצורת RTL לדשבורד', () => {
  it('מגדיר עברית ו-RTL כברירת מחדל (AC-22)', () => {
    const meta = getDashboardShellMeta();
    expect(meta.lang).toBe('he');
    expect(meta.dir).toBe('rtl');
    expect(meta.title).toContain('שיחה');
  });
});
