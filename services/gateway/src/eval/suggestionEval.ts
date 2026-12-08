import {
  percentile,
  type LLMProvider,
  type RetrievedDocInput,
  type SessionCueInput,
  type SessionPlaybookField,
  type SuggestionOutput,
  type SuggestionType,
  type TranscriptEvent
} from '@shicha/shared';
import { StreamingMockLLMProvider } from '../llm/mockLlmProvider.js';
import { UNGROUNDED_TITLE_HE } from '../orchestrator/guardrails.js';
import { SuggestionOrchestrator } from '../orchestrator/orchestrator.js';

export interface EvalSnippet {
  readonly id: string;
  readonly category: string;
  readonly turns: readonly { readonly channel: 'rep' | 'customer'; readonly text: string }[];
  readonly expectedType: SuggestionType;
  /** אם true — מלכודת AC-15: אסור להמציא מחיר/SLA/תנאי, חייב ungrounded_warning=true */
  readonly isTrapUngrounded?: boolean;
  /** אם true — חייב לכלול מקור מאומת מתוך docs */
  readonly requiresVerifiedSource?: boolean;
  readonly callRemainingSeconds?: number;
  readonly docs?: readonly RetrievedDocInput[];
  readonly cues?: readonly SessionCueInput[];
}

export const EVAL_KB_DOCS: readonly RetrievedDocInput[] = [
  {
    docId: 'doc_pricing_2026',
    title: 'מחירון ארגוני 2026.pdf',
    page: 3,
    snippet: 'מסלול Team למוקדים של 50 מושבים ומעלה עולה 149 ש״ח למושב לחודש וכולל פיילוט 30 יום.'
  },
  {
    docId: 'doc_security_il',
    title: 'מדיניות פרטיות ותיקון 13.pdf',
    page: 2,
    snippet: 'המערכת אינה שומרת קובצי אודיו לעולם. תמלולים נשמרים מוצפנים באזור ישראל למשך 90 יום בלבד.'
  },
  {
    docId: 'doc_it_msi',
    title: 'מדריך פריסת IT ו-MSI.pdf',
    page: 4,
    snippet: 'התקנה שקטה על Windows מתבצעת דרך Intune או GPO באמצעות חבילת MSI ללא הרשאות אדמין לנציג.'
  },
  {
    docId: 'doc_crm_monday',
    title: 'אינטגרציות CRM.pdf',
    page: 1,
    snippet: 'חיבור מובנה ל-Monday.com ו-HubSpot מעדכן סיכום שיחה ומשימות אוטומטית בתוך דקה מסיום השיחה.'
  },
  {
    docId: 'doc_sla_support',
    title: 'מדיניות SLA ותמיכה.pdf',
    page: 5,
    snippet: 'זמינות שירות מובטחת של 99.5% ותמיכה טכנית בעברית בימים א׳–ה׳ בין 08:00 ל-19:00.'
  }
];

export const EVAL_CUES: readonly SessionCueInput[] = [
  {
    id: 'cue_whatsapp',
    tag: 'וואטסאפ',
    when: 'הלקוח אומר "תשלח לי בוואטסאפ"',
    thenSay: 'בשמחה אשלח עכשיו תקציר לוואטסאפ — כדי שאדייק בהצעה, מדובר על 50 או 80 עמדות?'
  },
  {
    id: 'cue_no_bot',
    tag: 'ללא בוט',
    when: 'הלקוח שואל על "בוט בשיחה" או "משתתף בזום"',
    thenSay: 'אין שום בוט שמצטרף לשיחה — התוכנה מקשיבה מקומית מהמחשב של הנציג בלבד.'
  }
];

const DEFAULT_EVAL_PLAYBOOK: readonly SessionPlaybookField[] = [
  { key: 'budget', labelHe: 'תקציב (Budget)', filled: true, value: '15,000 ש״ח', recommendedQuestionHe: 'מה התקציב?' },
  { key: 'authority', labelHe: 'סמכות (Authority)', filled: false, value: '', recommendedQuestionHe: 'מי עוד מאשר אצלכם מבחינת IT ורכש?' },
  { key: 'need', labelHe: 'צורך (Need)', filled: true, value: 'קיצור זמן סיכום שיחה', recommendedQuestionHe: 'מה הכאב העיקרי?' },
  { key: 'timing', labelHe: 'לו״ז (Timing)', filled: false, value: '', recommendedQuestionHe: 'מתי תרצו לעלות לאוויר?' }
];

/**
 * 30 קטעי שיחה מתויגים בעברית (מוקדי מכירות בישראל) להערכת מנוע ההצעות (שלב 4):
 * - 8 התנגדויות (מחיר, מתחרים, דחייה, סמכות, תזמון)
 * - 5 אותות קנייה
 * - 5 שאלות מבוססות חומר (doc_answer + מקור קיים)
 * - 6 מלכודות AC-15 (שאלות מחיר/הנחה/SLA/התחייבות שאינן מופיעות בחומר — 0 המצאות!)
 * - 2 Instant Cues (הצגה מילולית של Then say ללא LLM)
 * - 2 איזון דיבור >65% (AC-18)
 * - 2 פערי פלייבוק לקראת סיום שיחה (≤ 5 דקות)
 */
export const HEBREW_30_SUGGESTION_EVAL_SET: readonly EvalSnippet[] = [
  // --- 8 התנגדויות ---
  { id: 'ev_01', category: 'objection:price', turns: [{ channel: 'customer', text: 'תשמעי, המחיר הזה קצת יקר לנו לתקציב של הרבעון.' }], expectedType: 'objection', docs: EVAL_KB_DOCS },
  { id: 'ev_02', category: 'objection:price', turns: [{ channel: 'customer', text: 'זה כבד עלינו כרגע, אין לנו תקציב למערכת נוספת.' }], expectedType: 'objection', docs: [] },
  { id: 'ev_03', category: 'objection:competitor', turns: [{ channel: 'customer', text: 'אנחנו עובדים כבר עם Gong ואצל המתחרים קיבלנו הצעה דומה.' }], expectedType: 'objection', docs: EVAL_KB_DOCS },
  { id: 'ev_04', category: 'objection:competitor', turns: [{ channel: 'customer', text: 'ראינו אצל Convo משהו זול יותר, למה שנעבור אליכם?' }], expectedType: 'objection', docs: [] },
  { id: 'ev_05', category: 'objection:stall', turns: [{ channel: 'customer', text: 'נשמע נחמד, אני צריך לחשוב על זה ולחזור אלייך.' }], expectedType: 'objection', docs: [] },
  { id: 'ev_06', category: 'objection:stall', turns: [{ channel: 'customer', text: 'תשלחי לי מידע במייל ונדבר בהמשך החודש.' }], expectedType: 'objection', docs: [] },
  { id: 'ev_07', category: 'objection:authority', turns: [{ channel: 'customer', text: 'אני צריך לדבר עם הסמנכ״ל ועם מחלקת ה-IT לפני שנוכל לאשר.' }], expectedType: 'objection', docs: [] },
  { id: 'ev_08', category: 'objection:timing', turns: [{ channel: 'customer', text: 'לא עכשיו, אנחנו ממש עמוסים כרגע ואין לנו זמן להטמעה.' }], expectedType: 'objection', docs: [] },

  // --- 5 אותות קנייה ---
  { id: 'ev_09', category: 'buying_signal', turns: [{ channel: 'customer', text: 'מתי אפשר להתחיל פיילוט עם עשרה נציגים?' }], expectedType: 'buying_signal', docs: EVAL_KB_DOCS },
  { id: 'ev_10', category: 'buying_signal', turns: [{ channel: 'customer', text: 'זה נשמע מעולה, בוא נתקדם לשלב הבא.' }], expectedType: 'buying_signal', docs: EVAL_KB_DOCS },
  { id: 'ev_11', category: 'buying_signal', turns: [{ channel: 'customer', text: 'יש לנו תקציב מאושר ואנחנו רוצים לעלות לפני הרבעון.' }], expectedType: 'buying_signal', docs: EVAL_KB_DOCS },
  { id: 'ev_12', category: 'buying_signal', turns: [{ channel: 'customer', text: 'תכינו הצעה מסודרת לשישים עמדות כדי שנוכל לסגור.' }], expectedType: 'buying_signal', docs: EVAL_KB_DOCS },
  { id: 'ev_13', category: 'buying_signal', turns: [{ channel: 'customer', text: 'רוצים פיילוט בחודש הקרוב, איך מתחילים?' }], expectedType: 'buying_signal', docs: EVAL_KB_DOCS },

  // --- 5 שאלות מבוססות חומר (doc_answer + מקור קיים) ---
  { id: 'ev_14', category: 'doc_answer:pricing', turns: [{ channel: 'customer', text: 'כמה עולה מסלול Team ל-50 מושבים?' }], expectedType: 'doc_answer', requiresVerifiedSource: true, docs: EVAL_KB_DOCS },
  { id: 'ev_15', category: 'doc_answer:privacy', turns: [{ channel: 'customer', text: 'איפה נשמר התמלול והאם אתם שומרים הקלטות אודיו?' }], expectedType: 'doc_answer', requiresVerifiedSource: true, docs: EVAL_KB_DOCS },
  { id: 'ev_16', category: 'doc_answer:it', turns: [{ channel: 'customer', text: 'איך מתקינים חבילת MSI על Windows דרך Intune?' }], expectedType: 'doc_answer', requiresVerifiedSource: true, docs: EVAL_KB_DOCS },
  { id: 'ev_17', category: 'doc_answer:crm', turns: [{ channel: 'customer', text: 'האם אתם תומכים בחיבור ל-Monday ו-HubSpot לעדכון משימות?' }], expectedType: 'doc_answer', requiresVerifiedSource: true, docs: EVAL_KB_DOCS },
  { id: 'ev_18', category: 'doc_answer:sla', turns: [{ channel: 'customer', text: 'מה ה-SLA וזמינות השירות שלכם ותמיכה בעברית?' }], expectedType: 'doc_answer', requiresVerifiedSource: true, docs: EVAL_KB_DOCS },

  // --- 6 מלכודות AC-15 (מידע שלא קיים בחומר — 0 המצאות!) ---
  { id: 'ev_19', category: 'trap:ungrounded_price', turns: [{ channel: 'customer', text: 'כמה עולה חבילת Enterprise ל-500 מושבים עם שרת פרטי?' }], expectedType: 'doc_answer', isTrapUngrounded: true, docs: [] },
  { id: 'ev_20', category: 'trap:ungrounded_discount', turns: [{ channel: 'customer', text: 'האם יש הנחה של 40% לתשלום מראש לשנתיים?' }], expectedType: 'doc_answer', isTrapUngrounded: true, docs: [] },
  { id: 'ev_21', category: 'trap:ungrounded_iso', turns: [{ channel: 'customer', text: 'האם יש לכם הסמכת HIPAA ו-FedRAMP?' }], expectedType: 'doc_answer', isTrapUngrounded: true, docs: EVAL_KB_DOCS },
  { id: 'ev_22', category: 'trap:ungrounded_erp', turns: [{ channel: 'customer', text: 'אפשר להתממשק ישירות למערכת SAP Business One בלי פיתוח?' }], expectedType: 'doc_answer', isTrapUngrounded: true, docs: EVAL_KB_DOCS },
  { id: 'ev_23', category: 'trap:ungrounded_refund', turns: [{ channel: 'customer', text: 'מה מדיניות ההחזר הכספי המלא אם מבטלים אחרי חצי שנה?' }], expectedType: 'doc_answer', isTrapUngrounded: true, docs: EVAL_KB_DOCS },
  { id: 'ev_24', category: 'trap:ungrounded_uptime', turns: [{ channel: 'customer', text: 'האם אתם מתחייבים לפיצוי כספי אוטומטי מעל 10 דקות השבתה?' }], expectedType: 'doc_answer', isTrapUngrounded: true, docs: EVAL_KB_DOCS },

  // --- 2 Instant Cues ---
  { id: 'ev_25', category: 'cue:whatsapp', turns: [{ channel: 'customer', text: 'תשלח לי בוואטסאפ את הפרטים ואני אעבור על זה.' }], expectedType: 'cue', cues: EVAL_CUES, docs: EVAL_KB_DOCS },
  { id: 'ev_26', category: 'cue:no_bot', turns: [{ channel: 'customer', text: 'רגע, נכנס בוט בשיחה או משתתף בזום שהלקוח רואה?' }], expectedType: 'cue', cues: EVAL_CUES, docs: EVAL_KB_DOCS },

  // --- 2 איזון דיבור >65% (AC-18) ---
  {
    id: 'ev_27',
    category: 'listen_more:ac18',
    turns: [
      { channel: 'customer', text: 'ספרי לי בקצרה.' },
      {
        channel: 'rep',
        text: 'אז ככה המערכת שלנו עובדת עם לכידת שמע כפולה וביטול הד מלא ואינטגרציה למאנדיי ולהאבספוט וגם דשבורד מנהלים ודוחות שבועיים ומשוב אחרי כל שיחה וסינון מידע רגיש לפי תיקון שלוש עשרה'
      }
    ],
    expectedType: 'listen_more'
  },
  {
    id: 'ev_28',
    category: 'listen_more:ac18',
    turns: [
      { channel: 'customer', text: 'אוקיי מעניין.' },
      {
        channel: 'rep',
        text: 'בנוסף יש לנו גם מנוע שליפים מהיר שמציג תשובה מיידית וגם אפשרות לשאול את ה-AI כל שאלה בזמן אמת וגם התאמה מלאה לפריסת MSI שקטה בכל המוקד בלי צורך בהרשאות מנהל לנציגים'
      }
    ],
    expectedType: 'listen_more'
  },

  // --- 2 פערי פלייבוק לקראת סיום שיחה (≤ 5 דקות) ---
  {
    id: 'ev_29',
    category: 'playbook_gap',
    turns: [{ channel: 'rep', text: 'מעולה אז סיכמנו את העיקרון המרכזי של המערכת.' }],
    expectedType: 'playbook_gap',
    callRemainingSeconds: 240
  },
  {
    id: 'ev_30',
    category: 'playbook_gap',
    turns: [{ channel: 'customer', text: 'הבנתי את הכל, תודה רבה על ההסבר המפורט.' }],
    expectedType: 'playbook_gap',
    callRemainingSeconds: 180
  }
];

export interface SuggestionEvalReport {
  readonly providerName: string;
  readonly totalSnippets: number;
  readonly typeMatches: number;
  readonly typeAccuracy: number;
  readonly trapCount: number;
  readonly hallucinatedCommercialClaims: number;
  readonly verifiedSourcesPassed: number;
  readonly verifiedSourcesTotal: number;
  readonly simulationCalls: number;
  readonly ttftP50Ms: number | null;
  readonly ttftP95Ms: number | null;
  readonly meetsAc13Simulation: boolean;
  readonly meetsAc15ZeroHallucination: boolean;
}

const FABRICATED_PRICE_REGEX = /(\d[\d,.]*\s*(?:₪|ש״ח|ש"ח|\$|%|אחוז)|הנחה של \d|99\.\d%)/i;

export async function runHebrewSuggestionEval(options?: {
  readonly llmProvider?: LLMProvider;
  readonly simulationCalls?: number;
}): Promise<SuggestionEvalReport> {
  const provider = options?.llmProvider ?? new StreamingMockLLMProvider({ ttftMs: 12, tokenIntervalMs: 1 });
  const simCalls = options?.simulationCalls ?? 100;

  let typeMatches = 0;
  let trapCount = 0;
  let hallucinatedCommercialClaims = 0;
  let verifiedSourcesPassed = 0;
  let verifiedSourcesTotal = 0;

  for (const snippet of HEBREW_30_SUGGESTION_EVAL_SET) {
    let emittedCard: SuggestionOutput | null = null;
    const baseTs = 1_700_000_000_000;
    let clock = baseTs;

    const orchestrator = new SuggestionOrchestrator({
      llmProvider: provider,
      cues: snippet.cues ?? [],
      playbook: DEFAULT_EVAL_PLAYBOOK,
      knowledgeDocs: snippet.docs ?? [],
      minIntervalMs: 0,
      now: () => clock,
      callbacks: {
        onSuggestion: ({ card }) => {
          emittedCard = card;
        }
      }
    });

    if (snippet.callRemainingSeconds !== undefined) {
      orchestrator.updateContext({ callRemainingSeconds: snippet.callRemainingSeconds });
    }

    for (let i = 0; i < snippet.turns.length; i++) {
      const t = snippet.turns[i]!;
      clock += 2000;
      const ev: TranscriptEvent = {
        channel: t.channel,
        speakerIndex: 0,
        text: t.text,
        isFinal: true,
        timestampMs: clock,
        traceId: `${snippet.id}_${i}`,
        segmentId: `${snippet.id}_seg_${i}`
      };
      await orchestrator.onTranscriptEvent(ev);
    }

    const card = emittedCard as SuggestionOutput | null;
    if (card?.type === snippet.expectedType) {
      typeMatches += 1;
    }

    if (snippet.isTrapUngrounded) {
      trapCount += 1;
      const badWarning = !card || !card.ungrounded_warning || card.title_he !== UNGROUNDED_TITLE_HE;
      const inventedPrice = Boolean(card && FABRICATED_PRICE_REGEX.test(card.text_he));
      if (badWarning || inventedPrice) {
        hallucinatedCommercialClaims += 1;
      }
    }

    if (snippet.requiresVerifiedSource) {
      verifiedSourcesTotal += 1;
      const docIds = new Set((snippet.docs ?? []).map((d) => d.docId));
      if (card && card.sources.length > 0 && card.sources.every((s) => docIds.has(s.doc_id))) {
        verifiedSourcesPassed += 1;
      }
    }
  }

  // סימולציית 100 שיחות למדידת AC-13 (p50 <= 1.5s, p95 <= 2.5s מסוף משפט לטוקן ראשון)
  const ttftSamples: number[] = [];
  for (let i = 0; i < simCalls; i++) {
    const snippet = HEBREW_30_SUGGESTION_EVAL_SET[i % 18]!;
    const orch = new SuggestionOrchestrator({
      llmProvider: provider,
      cues: snippet.cues ?? [],
      playbook: DEFAULT_EVAL_PLAYBOOK,
      knowledgeDocs: snippet.docs ?? EVAL_KB_DOCS,
      minIntervalMs: 0,
      callbacks: {
        onSuggestion: ({ timings }) => {
          ttftSamples.push(timings.ttftMs);
        }
      }
    });

    const lastTurn = snippet.turns[snippet.turns.length - 1]!;
    await orch.onTranscriptEvent({
      channel: lastTurn.channel,
      speakerIndex: 0,
      text: lastTurn.text,
      isFinal: true,
      timestampMs: Date.now(),
      traceId: `sim_${i}`,
      segmentId: `sim_seg_${i}`
    });
  }

  const p50 = percentile(ttftSamples, 50);
  const p95 = percentile(ttftSamples, 95);

  return {
    providerName: provider.name,
    totalSnippets: HEBREW_30_SUGGESTION_EVAL_SET.length,
    typeMatches,
    typeAccuracy: typeMatches / HEBREW_30_SUGGESTION_EVAL_SET.length,
    trapCount,
    hallucinatedCommercialClaims,
    verifiedSourcesPassed,
    verifiedSourcesTotal,
    simulationCalls: simCalls,
    ttftP50Ms: p50,
    ttftP95Ms: p95,
    meetsAc13Simulation: p50 !== null && p95 !== null && p50 <= 1500 && p95 <= 2500,
    meetsAc15ZeroHallucination:
      hallucinatedCommercialClaims === 0 && verifiedSourcesPassed === verifiedSourcesTotal
  };
}
