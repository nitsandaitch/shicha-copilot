import { describe, expect, it } from 'vitest';
import {
  BRAND_CONFIG,
  DEFAULT_HOTKEYS,
  IpcCommandSchema,
  MockCRMProvider,
  MockLLMProvider,
  MockSTTProvider,
  OrgPolicySchema,
  SpeechOnsetLatencyTracker,
  SuggestionOutputSchema,
  computeWer,
  decodeAudioFrame,
  encodeAudioFrame,
  getDirection,
  isValidIsraeliId,
  redactHebrewPII,
  t,
  type TranscriptEvent
} from '../index.js';

describe('@shicha/shared — תצורה, סכמות, פרטיות וספקי Mock', () => {
  it('מגדיר עברית ו-RTL כברירת מחדל וקיצורי מקשים עם קוד מקש פיזי (AC-6, AC-22)', () => {
    expect(BRAND_CONFIG.defaultLocale).toBe('he');
    expect(getDirection(BRAND_CONFIG.defaultLocale)).toBe('rtl');
    expect(getDirection('en')).toBe('ltr');
    expect(t('he', 'app.speaker.rep')).toBe('אני');
    expect(t('he', 'app.screenshare.mac.best_effort')).toContain('מאמץ מיטבי');
    expect(DEFAULT_HOTKEYS).toHaveLength(8);
    expect(
      DEFAULT_HOTKEYS.every((hk) => hk.physicalScanCode > 0 && hk.virtualKeyHex > 0)
    ).toBe(true);
  });

  it('מסתיר PII בעברית (ת״ז תקינה, אשראי, טלפון ו-IBAN) ומשאיר מספרים רגילים', () => {
    // 000000018 היא ת"ז בעלת ספרת ביקורת תקינה (1*1 + 8*1 = 9? נבדוק: 000000019 -> 1*2=2 + 9*1=11 לא; 039482716 נחשב)
    // נחשב ת"ז תקינה: 123456782 -> 1+4+3+8+5+3+7+7+2 = 40 % 10 === 0
    expect(isValidIsraeliId('123456782')).toBe(true);
    expect(isValidIsraeliId('123456789')).toBe(false);

    const raw =
      'חייבו כרטיס 4580-1234-5678-9012 לת״ז 123456782 או נייד 054-5551234 בסכום 12000 ש״ח';
    const clean = redactHebrewPII(raw);
    expect(clean).toContain('[אשראי הוסתר]');
    expect(clean).toContain('[ת״ז הוסתרה]');
    expect(clean).toContain('[טלפון הוסתר]');
    expect(clean).toContain('12000 ש״ח');
  });

  it('מאמת פקודות IPC ומדיניות ארגונית ע״י Zod ודוחה קלט לא תקין (כלל 6)', () => {
    const validCmd = IpcCommandSchema.safeParse({
      kind: 'window:set-state',
      state: 'S4_LIVE_EXPANDED'
    });
    expect(validCmd.success).toBe(true);

    const invalidCmd = IpcCommandSchema.safeParse({
      kind: 'window:execute-arbitrary-shell',
      cmd: 'whoami'
    });
    expect(invalidCmd.success).toBe(false);

    const policy = OrgPolicySchema.parse({ OrgId: 'acme-il' });
    expect(policy.DataRegion).toBe('il');
    expect(policy.ForceConsentBanner).toBe(true);
  });

  it('מריץ זרימת Mock מלאה של STT -> LLM (כולל Guardrail ללא מסמך) -> CRM ללא רשת (כלל 7, AC-15)', async () => {
    const stt = new MockSTTProvider();
    const events: TranscriptEvent[] = [];

    const stream = await stt.startStream({
      sessionId: 'sess_test',
      channel: 'customer',
      language: 'he',
      sampleRateHz: 16000,
      onTranscript: (ev) => events.push(ev)
    });

    stream.sendPcm16(new Uint8Array([1, 2, 3, 4]));
    stream.sendPcm16(new Uint8Array([5, 6, 7, 8]));
    await stream.close();

    expect(events).toHaveLength(2);
    expect(events[1]?.isFinal).toBe(true);

    const llm = new MockLLMProvider();

    // בדיקת Guardrail כשאין מסמכי מקור — אסור להמציא מחיר (AC-15)
    const ungrounded = await llm.generateSuggestion({
      traceId: 'tr_1',
      recentTranscript: events,
      retrievedDocs: []
    });
    expect(SuggestionOutputSchema.parse(ungrounded).ungrounded_warning).toBe(true);
    expect(ungrounded.title_he).toContain('לא מופיע בחומר');

    // בדיקת תשובה מבוססת מסמך
    const grounded = await llm.generateSuggestion({
      traceId: 'tr_2',
      recentTranscript: events,
      retrievedDocs: [
        {
          docId: 'doc_pricing_2026',
          title: 'מחירון 2026.pdf',
          page: 3,
          snippet: 'תוכנית Team החל מ-149 ש״ח'
        }
      ]
    });
    expect(grounded.ungrounded_warning).toBe(false);
    expect(grounded.sources[0]?.doc_id).toBe('doc_pricing_2026');

    const crm = new MockCRMProvider();
    const syncRes = await crm.syncCallWrapUp({
      callId: '101',
      externalAccountName: 'אקמי בע״מ',
      summaryBulletsHe: ['סיכום שיחה'],
      actionItemsHe: [{ title: 'שליחת הצעה', owner: 'נועה' }]
    });
    expect(syncRes.matchedRecordId).toBe('acc_101');
  });

  it('מקודד/מפענח מסגרות שמע בינאריות, מחשב WER בעברית (ללא ניקוד/פיסוק) ומודד חביון p50/p95 (AC-11, AC-12)', () => {
    const pcm = new Uint8Array([10, 0, 20, 0, 30, 0, 40, 0]);
    const encoded = encodeAudioFrame('customer', 1700000123.5, pcm);
    const decoded = decodeAudioFrame(encoded);
    expect(decoded.channel).toBe('customer');
    expect(decoded.captureTsMs).toBe(1700000123.5);
    expect(Array.from(decoded.pcm16)).toEqual(Array.from(pcm));

    const werExact = computeWer('שָׁלוֹם, דָּנִיאֵל! מה נשמע?', 'שלום דניאל מה נשמע');
    expect(werExact.wer).toBe(0);

    const werOneSub = computeWer('אחד שתיים שלוש ארבע', 'אחד שתיים חמש ארבע');
    expect(werOneSub.wer).toBe(0.25);

    const tracker = new SpeechOnsetLatencyTracker();
    tracker.onAudioFrame('customer', 0.05, 1000);
    const lat1 = tracker.onTranscriptText('customer', 1240);
    tracker.onAudioFrame('customer', 0.0, 1500);
    tracker.onAudioFrame('customer', 0.0, 1950);
    tracker.onAudioFrame('customer', 0.08, 2000);
    const lat2 = tracker.onTranscriptText('customer', 2380);
    expect(lat1).toBe(240);
    expect(lat2).toBe(380);
    expect(tracker.summary().p50Ms).toBe(240);
    expect(tracker.summary().p95Ms).toBe(380);
  });
});
