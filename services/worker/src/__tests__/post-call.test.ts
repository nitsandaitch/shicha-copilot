import { describe, expect, it } from 'vitest';
import type { TranscriptEvent } from '@shicha/shared';
import {
  generatePostCallWrapUp,
  MIN_SEGMENTS_FOR_FEEDBACK,
  PostCallJobQueue
} from '../index.js';

function makeConversation(turns: readonly [channel: 'rep' | 'customer', text: string][]): TranscriptEvent[] {
  const base = 1_700_000_000_000;
  return turns.map(([channel, text], idx) => ({
    channel,
    speakerIndex: 0,
    text,
    isFinal: true,
    timestampMs: base + idx * 12_000,
    traceId: `tr_${idx}`,
    segmentId: `seg_${idx}`
  }));
}

describe('Post-Call Wrap-Up & Feedback Engine (AC-19, AC-20)', () => {
  it('AC-19 + AC-20: מייצר סיכום, key points, משימות, משוב 5 קטגוריות (0-10) וטיוטות מייל/WhatsApp ב-3 סגנונות תוך << 60 שנ׳', async () => {
    const transcript = makeConversation([
      ['rep', 'שלום דניאל, מדברת נועה משיחה, מה האתגר המרכזי במוקד שלכם היום?'],
      ['customer', 'יש לנו שישים נציגים ולוקח לנו שלוש דקות סיכום ידני אחרי כל שיחה.'],
      ['rep', 'ומה מסגרת התקציב שהגדרתם לפתרון ברבעון הקרוב?'],
      ['customer', 'המחיר למושב קצת יקר לנו, יש לנו בערך 15,000 ש״ח לפיילוט הראשוני.'],
      ['rep', 'זה מעל התקציב שהגדרתם לרבעון או מעל הערך שאתם רואים?'],
      ['customer', 'הערך ברור, אבל אני צריך לאשר את זה גם עם רונית ממחלקת ה-IT.'],
      ['rep', 'אפשר להתקין חבילת MSI שקטה דרך Intune בלי הרשאות אדמין לנציג.'],
      ['customer', 'מצוין, ומה לגבי תיקון 13 ושמירת הקלטות אודיו?'],
      ['rep', 'אנחנו לא שומרים אודיו לעולם — רק תמלול מוצפן בישראל. תעודת הזהות 123456782 תוסר אוטומטית.'],
      ['customer', 'מעולה, תשלחי לי תקציר בוואטסאפ ונתחיל פיילוט של 10 נציגים בשבוע הבא!'],
      ['rep', 'סיכמנו — אשלח עכשיו תקציר הצעה ואקבע ליום ג׳ שיחת IT קצרה עם רונית.']
    ]);

    expect(transcript.length).toBeGreaterThanOrEqual(MIN_SEGMENTS_FOR_FEEDBACK);

    const wrapUp = await generatePostCallWrapUp({
      callId: 'call_ac19_20',
      tenantId: 'tenant_acme',
      repName: 'נועה מזרחי',
      customerName: 'דניאל',
      transcript,
      playbookSummary: [
        { key: 'budget', labelHe: 'תקציב (Budget)', filled: true, value: '15,000 ש״ח' },
        { key: 'authority', labelHe: 'סמכות (Authority)', filled: true, value: 'רונית (IT)' },
        { key: 'need', labelHe: 'צורך (Need)', filled: true, value: 'קיצור סיכום ידני' },
        { key: 'timing', labelHe: 'לו״ז (Timing)', filled: true, value: 'שבוע הבא' }
      ]
    });

    // AC-19: יצירה מהירה (<< 60s), סיכום, key points, משימות, 3 טיוטות מייל ו-3 טיוטות WhatsApp
    expect(wrapUp.generationLatencyMs).toBeLessThanOrEqual(60_000);
    expect(wrapUp.summaryBulletsHe.length).toBeGreaterThanOrEqual(3);
    expect(wrapUp.keyPoints.topicsHe.length).toBeGreaterThanOrEqual(2);
    expect(wrapUp.keyPoints.decisionsHe.length).toBeGreaterThanOrEqual(1);
    expect(wrapUp.keyPoints.datesHe.length).toBeGreaterThanOrEqual(1);
    expect(wrapUp.actionItems.length).toBeGreaterThanOrEqual(2);
    expect(wrapUp.actionItems.every((a) => a.owner.length > 0 && ['high', 'medium', 'low'].includes(a.priority))).toBe(true);

    // 3 סגנונות מייל + 3 סגנונות WhatsApp עם wa.me ידני
    expect(wrapUp.followUpDrafts.email.map((d) => d.tone)).toEqual([
      'professional',
      'friendly',
      'concise'
    ]);
    expect(wrapUp.followUpDrafts.whatsapp.map((d) => d.tone)).toEqual([
      'professional',
      'friendly',
      'concise'
    ]);
    expect(
      wrapUp.followUpDrafts.whatsapp.every((d) => d.waMeUrl.startsWith('https://wa.me/?text='))
    ).toBe(true);

    // AC-20: משוב 0–10 ב-5 קטגוריות עם ציטוט + חלופה + Cue מוצע
    expect(wrapUp.feedback.eligible).toBe(true);
    expect(wrapUp.feedback.overallScore).not.toBeNull();
    expect(wrapUp.feedback.overallScore!).toBeGreaterThanOrEqual(0);
    expect(wrapUp.feedback.overallScore!).toBeLessThanOrEqual(10);
    expect(wrapUp.feedback.categories).toHaveLength(5);
    expect(wrapUp.feedback.categories.map((c) => c.key)).toEqual([
      'clarity',
      'listening',
      'time_management',
      'collaboration',
      'decision_making'
    ]);
    expect(wrapUp.feedback.coachingMoment).not.toBeNull();
    expect(wrapUp.feedback.coachingMoment?.quoteHe.length).toBeGreaterThan(5);
    expect(wrapUp.feedback.coachingMoment?.betterAlternativeHe.length).toBeGreaterThan(5);
    expect(wrapUp.feedback.coachingMoment?.suggestedCue.thenSay.length).toBeGreaterThan(5);

    // וידוא סינון PII מלא
    expect(JSON.stringify(wrapUp)).not.toContain('123456782');
  });

  it('AC-20: משהה משוב מנוקד כאשר בשיחה יש פחות מ-10 קטעי תמלול', async () => {
    const shortTranscript = makeConversation([
      ['rep', 'שלום, יש לך דקה?'],
      ['customer', 'עסוק כרגע, תחזרי מחר בבוקר.'],
      ['rep', 'בשמחה, אחזור מחר.']
    ]);

    const wrapUp = await generatePostCallWrapUp({
      callId: 'call_short',
      tenantId: 'tenant_acme',
      transcript: shortTranscript
    });

    expect(wrapUp.feedback.eligible).toBe(false);
    expect(wrapUp.feedback.overallScore).toBeNull();
    expect(wrapUp.feedback.categories).toHaveLength(0);
    expect(wrapUp.feedback.ineligibleReasonHe).toContain('10');
  });

  it('PostCallJobQueue מבודד תוצרי Wrap-up בין דיירים', async () => {
    const queue = new PostCallJobQueue();
    const transcript = makeConversation([
      ['customer', 'אנחנו צריכים פיילוט בחודש הבא.'],
      ['rep', 'מצוין, אשלח הצעה היום.']
    ]);

    await queue.enqueueAndRun({
      callId: 'call_shared_id',
      tenantId: 'tenant_alpha',
      transcript
    });

    expect(queue.getWrapUpForTenant('tenant_alpha', 'call_shared_id')).not.toBeNull();
    expect(queue.getWrapUpForTenant('tenant_beta', 'call_shared_id')).toBeNull();
  });
});
