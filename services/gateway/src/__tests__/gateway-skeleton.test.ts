import { describe, expect, it } from 'vitest';
import { getGatewayHealth } from '../index.js';

describe('@shicha/gateway — שלד בדיקת תקינות והזרקת ספקים', () => {
  it('מחזיר סטטוס תקין עם ספקי Mock ברירת מחדל ואפס אחסון אודיו (AC-27)', () => {
    const health = getGatewayHealth();
    expect(health.status).toBe('ok');
    expect(health.sttProvider).toBe('mock-stt');
    expect(health.llmProvider).toBe('mock-llm');
    expect(health.storesAudioToDisk).toBe(false);
  });
});
