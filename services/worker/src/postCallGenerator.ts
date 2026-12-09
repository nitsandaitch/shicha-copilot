import crypto from 'node:crypto';
import {
  PostCallWrapUpResultSchema,
  redactHebrewPII,
  type CallMetrics,
  type CoachingMoment,
  type EmailDraft,
  type FeedbackCategoryScore,
  type PlaybookFilledItem,
  type PostCallActionItem,
  type PostCallFeedback,
  type PostCallWrapUpResult,
  type TranscriptEvent,
  type WhatsAppDraft
} from '@shicha/shared';
import { computeCallMetrics } from './metrics.js';

export interface PostCallGenerationInput {
  readonly callId: string;
  readonly tenantId: string;
  readonly repName?: string;
  readonly customerName?: string;
  readonly transcript: readonly TranscriptEvent[];
  readonly playbookSummary?: readonly PlaybookFilledItem[];
  readonly durationSeconds?: number;
}

export const MIN_SEGMENTS_FOR_FEEDBACK = 10;

/**
 * מייצר תוצר Wrap-up מלא אחרי שיחה (סעיף 6.5, AC-19, AC-20):
 * - סיכום בנקודות בעברית
 * - נקודות מפתח: נושאים, החלטות, תאריכים
 * - משימות עם אחראי ועדיפות
 * - משוב 0–10 ב-5 קטגוריות (מותנה ב-≥ 10 קטעי תמלול לפי AC-20!) + ציטוט + חלופה + "הפוך ל-Cue"
 * - טיוטות מייל ב-3 סגנונות (מקצועי / ידידותי / תמציתי)
 * - טיוטות WhatsApp ב-3 סגנונות עם קישור `wa.me` לשליחה ידנית בלבד
 * - סינון PII מלא על כל הפלט
 */
export async function generatePostCallWrapUp(
  input: PostCallGenerationInput
): Promise<PostCallWrapUpResult> {
  const startedAt = Date.now();
  const traceId = `wrap_${crypto.randomBytes(5).toString('hex')}`;
  const repName = input.repName?.trim() || 'הנציג';
  const customerName = input.customerName?.trim() || 'הלקוח';

  const sanitizedTranscript: TranscriptEvent[] = input.transcript.map((ev) => ({
    ...ev,
    text: redactHebrewPII(ev.text)
  }));

  const metrics = computeCallMetrics(sanitizedTranscript, input.durationSeconds);
  const playbookSummary: PlaybookFilledItem[] = (input.playbookSummary ?? []).map((p) => ({
    ...p,
    value: redactHebrewPII(p.value),
    ...(p.evidence ? { evidence: redactHebrewPII(p.evidence) } : {})
  }));
  const playbookCoveragePct =
    playbookSummary.length === 0
      ? 0
      : Math.round(
          (playbookSummary.filter((p) => p.filled).length / playbookSummary.length) * 100
        );

  const keyPoints = extractKeyPoints(sanitizedTranscript);
  const actionItems = extractActionItems(sanitizedTranscript, repName, customerName);
  const summaryBulletsHe = buildSummaryBullets(
    sanitizedTranscript,
    playbookSummary,
    keyPoints,
    actionItems,
    customerName
  );
  const feedback = buildPostCallFeedback(sanitizedTranscript, metrics, playbookCoveragePct);
  const followUpDrafts = buildFollowUpDrafts({
    repName,
    customerName,
    summaryBulletsHe,
    actionItems,
    decisionsHe: keyPoints.decisionsHe
  });

  const result: PostCallWrapUpResult = {
    callId: input.callId,
    tenantId: input.tenantId,
    generatedAtIso: new Date().toISOString(),
    generationLatencyMs: Math.max(1, Date.now() - startedAt),
    traceId,
    summaryBulletsHe,
    keyPoints,
    actionItems,
    playbookSummary,
    playbookCoveragePct,
    metrics,
    feedback,
    followUpDrafts
  };

  return PostCallWrapUpResultSchema.parse(result);
}

function extractKeyPoints(transcript: readonly TranscriptEvent[]): {
  topicsHe: string[];
  decisionsHe: string[];
  datesHe: string[];
} {
  const fullText = transcript.map((t) => t.text).join(' ');
  const topics = new Set<string>();
  const decisions = new Set<string>();
  const dates = new Set<string>();

  const topicMap: readonly [RegExp, string][] = [
    [/(מחיר|מחירון|תקציב|עלות|149|ש״ח|ש"ח)/i, 'תמחור ומסגרת תקציב'],
    [/(פיילוט|ניסיון|30 יום|שלושים יום)/i, 'פיילוט והטמעה ראשונית'],
    [/(MSI|Intune|GPO|IT|אדמין|התקנה)/i, 'פריסת IT והתקנה שקטה'],
    [/(פרטיות|תיקון 13|אודיו|הקלטות|אבטחה|DPA)/i, 'פרטיות, אבטחת מידע ותיקון 13'],
    [/(Monday|מאנדיי|HubSpot|האבספוט|CRM|וואטסאפ|WhatsApp)/i, 'אינטגרציות CRM ו-WhatsApp']
  ];
  for (const [re, label] of topicMap) {
    if (re.test(fullText)) {
      topics.add(label);
    }
  }
  if (topics.size === 0) {
    topics.add('בירור צרכים והתאמת פתרון למוקד');
  }

  for (const ev of transcript) {
    const t = ev.text.trim();
    if (/(סיכמנו|נקבע|נתקדם|נשלח|אתאם|נתחיל פיילוט|מאושר|אשלח עכשיו|נבדוק עם)/i.test(t)) {
      decisions.add(t.slice(0, 140));
    }
    const dateMatches = t.match(
      /(יום\s+[אבגדהו][׳']?|מחר|השבוע|שבוע הבא|רבעון\s+Q?[1-4]|ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר|\d{1,2}\/\d{1,2})/gi
    );
    if (dateMatches) {
      for (const d of dateMatches) {
        dates.add(d.trim());
      }
    }
  }

  return {
    topicsHe: [...topics].slice(0, 6),
    decisionsHe: [...decisions].slice(0, 5),
    datesHe: [...dates].slice(0, 6)
  };
}

function extractActionItems(
  transcript: readonly TranscriptEvent[],
  repName: string,
  customerName: string
): PostCallActionItem[] {
  const items: PostCallActionItem[] = [];
  const seenTitles = new Set<string>();

  const addItem = (
    titleHe: string,
    owner: string,
    priority: 'high' | 'medium' | 'low',
    dueHintHe?: string
  ): void => {
    if (seenTitles.has(titleHe)) {
      return;
    }
    seenTitles.add(titleHe);
    items.push({
      id: `act_${items.length + 1}`,
      titleHe,
      owner,
      priority,
      ...(dueHintHe ? { dueHintHe } : {})
    });
  };

  for (const ev of transcript) {
    const text = ev.text;
    if (/(וואטסאפ|WhatsApp|תקציר|הצעה|פרטים|מחירון)/i.test(text) && /(שלח|תשלח|אשלח|לשלוח)/i.test(text)) {
      addItem('שליחת תקציר הצעה ומחירון מוסכם ללקוח', repName, 'high', 'היום');
    }
    if (/(IT|MSI|Intune|רונית|אבטחת מידע|DPA)/i.test(text)) {
      addItem('תיאום שיחת IT קצרה לאישור חבילת MSI ונוסח פרטיות', repName, 'high', 'השבוע');
    }
    if (/(פיילוט|ניסיון|עשרה נציגים|10 נציגים)/i.test(text)) {
      addItem('פתיחת סביבת פיילוט מוגדרת והגדרת מדדי הצלחה', repName, 'medium', 'שבוע הבא');
    }
    if (ev.channel === 'customer' && /(אבדוק עם|אדבר עם|לאשר עם|סמנכ״ל|מנכ״ל)/i.test(text)) {
      addItem('אישור פנימי מול ההנהלה וחזרה עם מועד המשך', customerName, 'medium', 'תוך 48 שעות');
    }
  }

  if (items.length === 0) {
    addItem('שליחת סיכום שיחה ותיאום פגישת המשך קצרה', repName, 'medium', 'תוך 24 שעות');
  }

  return items.slice(0, 6);
}

function buildSummaryBullets(
  transcript: readonly TranscriptEvent[],
  playbookSummary: readonly PlaybookFilledItem[],
  keyPoints: { topicsHe: string[]; decisionsHe: string[]; datesHe: string[] },
  actionItems: readonly PostCallActionItem[],
  customerName: string
): string[] {
  const bullets: string[] = [];
  bullets.push(
    `התקיימה שיחה עם ${customerName} בנושאים: ${keyPoints.topicsHe.slice(0, 3).join(', ')}.`
  );

  const filledFields = playbookSummary.filter((p) => p.filled);
  if (filledFields.length > 0) {
    const summaryPairs = filledFields.map((f) => `${f.labelHe}: ${f.value}`).join(' · ');
    bullets.push(`פרטי פלייבוק שעלו בשיחה: ${summaryPairs}.`);
  }

  if (keyPoints.decisionsHe.length > 0) {
    bullets.push(`נקודה מרכזית שסוכמה: "${keyPoints.decisionsHe[0]}".`);
  } else if (transcript.length > 0) {
    const lastCust = [...transcript].reverse().find((t) => t.channel === 'customer');
    if (lastCust) {
      bullets.push(`התייחסות אחרונה מהלקוח: "${lastCust.text.slice(0, 110)}".`);
    }
  }

  if (actionItems.length > 0) {
    bullets.push(
      `צעד המשך עיקרי (${actionItems[0]!.owner}): ${actionItems[0]!.titleHe}.`
    );
  }

  return bullets.slice(0, 5);
}

function buildPostCallFeedback(
  transcript: readonly TranscriptEvent[],
  metrics: CallMetrics,
  playbookCoveragePct: number
): PostCallFeedback {
  // AC-20: משוב 0–10 ב-5 קטגוריות מותנה בלפחות 10 קטעי תמלול
  if (metrics.totalSegments < MIN_SEGMENTS_FOR_FEEDBACK) {
    return {
      eligible: false,
      ineligibleReasonHe: `נדרשים לפחות ${MIN_SEGMENTS_FOR_FEEDBACK} קטעי תמלול ליצירת משוב מנוקד (התקבלו ${metrics.totalSegments}).`,
      overallScore: null,
      categories: [],
      coachingMoment: null,
      nextCallFocusHe: ''
    };
  }

  const repTurns = transcript.filter((t) => t.channel === 'rep');
  const repQuestions = repTurns.filter((t) => t.text.includes('?') || /(מה |איך |מתי |מי |כמה )/.test(t.text)).length;

  const clampScore = (v: number): number => Math.round(Math.min(10, Math.max(0, v)) * 10) / 10;

  // 1. הקשבה — עונש על יחס דיבור > 65% או מונולוג ארוך
  const listeningScore = clampScore(
    metrics.repTalkPct <= 55
      ? 9.2
      : metrics.repTalkPct <= 65
        ? 8.0
        : Math.max(4.0, 8.0 - (metrics.repTalkPct - 65) * 0.15)
  );
  // 2. בהירות — לפי מונולוג וקצב דיבור מאוזן
  const clarityScore = clampScore(
    metrics.longestMonologueSeconds <= 45 ? 8.8 : Math.max(5.5, 8.8 - (metrics.longestMonologueSeconds - 45) * 0.05)
  );
  // 3. ניהול זמן — לפי כיסוי פלייבוק ומשך
  const timeMgmtScore = clampScore(6.5 + (playbookCoveragePct / 100) * 3.0);
  // 4. שיתוף פעולה — לפי שאלות פתוחות ששאל הנציג
  const collabScore = clampScore(Math.min(9.5, 6.2 + repQuestions * 0.7));
  // 5. קבלת החלטות — האם נקבעו צעדי המשך ברורים
  const hasNextStep = transcript.some((t) => /(נקבע|פיילוט|נשלח|יום [אבגדהו]|שבוע הבא|נתקדם)/i.test(t.text));
  const decisionScore = clampScore(hasNextStep ? 8.6 : 6.4);

  const categories: FeedbackCategoryScore[] = [
    {
      key: 'clarity',
      labelHe: 'בהירות',
      score: clarityScore,
      noteHe:
        metrics.longestMonologueSeconds <= 45
          ? 'מסרים קצרים וברורים ללא מונולוגים ארוכים.'
          : `המונולוג הארוך ביותר נמשך ${metrics.longestMonologueSeconds} שנ׳ — מומלץ לקצר פסקאות.`
    },
    {
      key: 'listening',
      labelHe: 'הקשבה',
      score: listeningScore,
      noteHe:
        metrics.repTalkPct <= 65
          ? `יחס דיבור מאוזן (אני ${metrics.repTalkPct}% מול לקוח ${metrics.customerTalkPct}%).`
          : `יחס הדיבור הגיע ל-${metrics.repTalkPct}% — כדאי לתת ללקוח יותר מקום להסביר את הכאב.`
    },
    {
      key: 'time_management',
      labelHe: 'ניהול זמן',
      score: timeMgmtScore,
      noteHe: `כיסוי פלייבוק של ${playbookCoveragePct}% בשיחה בת ${Math.max(1, Math.round(metrics.durationSeconds / 60))} דק׳.`
    },
    {
      key: 'collaboration',
      labelHe: 'שיתוף פעולה',
      score: collabScore,
      noteHe: `נשאלו ${repQuestions} שאלות בירור ששיתפו את הלקוח בבניית הפתרון.`
    },
    {
      key: 'decision_making',
      labelHe: 'קבלת החלטות',
      score: decisionScore,
      noteHe: hasNextStep
        ? 'הוגדר צעד המשך קונקרטי לקידום העסקה.'
        : 'מומלץ לסגור כל שיחה עם תאריך ויעד ברור לצעד הבא.'
    }
  ];

  const overallScore = clampScore(
    categories.reduce((acc, c) => acc + c.score, 0) / categories.length
  );

  const coachingMoment = pickCoachingMoment(transcript);
  const lowest = [...categories].sort((a, b) => a.score - b.score)[0]!;
  const nextCallFocusHe = `מיקוד לשיחה הבאה (${lowest.labelHe}): ${lowest.noteHe}`;

  return {
    eligible: true,
    overallScore,
    categories,
    coachingMoment,
    nextCallFocusHe
  };
}

function pickCoachingMoment(transcript: readonly TranscriptEvent[]): CoachingMoment {
  const priceObj = transcript.find(
    (t) => t.channel === 'customer' && /(יקר|תקציב|גבוה|מתחרים)/i.test(t.text)
  );
  if (priceObj) {
    return {
      quoteHe: priceObj.text.slice(0, 220),
      speaker: 'customer',
      betterAlternativeHe:
        'שאל מיידית: "זה מעל התקציב שהגדרתם לרבעון, או מעל הערך שאתם רואים כרגע בפתרון?" לפני שמציעים הנחה.',
      suggestedCue: {
        tag: 'התנגדות מחיר',
        when: 'הלקוח אומר "יקר לי" או "מעל התקציב"',
        thenSay: 'זה מעל התקציב שהגדרתם לרבעון, או מעל הערך שאתם רואים כרגע בפתרון?'
      }
    };
  }

  const longestRep = [...transcript]
    .filter((t) => t.channel === 'rep')
    .sort((a, b) => b.text.length - a.text.length)[0];

  const quote = longestRep?.text.slice(0, 220) ?? transcript[0]?.text.slice(0, 220) ?? 'הסבר מפורט על המערכת';
  return {
    quoteHe: quote,
    speaker: longestRep ? 'rep' : 'customer',
    betterAlternativeHe:
      'קצר את ההסבר לשני משפטים וסיים בשאלת בדיקה: "איך זה מתחבר לתהליך העבודה של הצוות שלכם היום?"',
    suggestedCue: {
      tag: 'בדיקת חיבור',
      when: 'אחרי הסבר על יכולת מוצר',
      thenSay: 'איך זה מתחבר לתהליך העבודה של הצוות שלכם היום?'
    }
  };
}

function buildFollowUpDrafts(input: {
  readonly repName: string;
  readonly customerName: string;
  readonly summaryBulletsHe: readonly string[];
  readonly actionItems: readonly PostCallActionItem[];
  readonly decisionsHe: readonly string[];
}): { email: EmailDraft[]; whatsapp: WhatsAppDraft[] } {
  const { repName, customerName, summaryBulletsHe, actionItems } = input;
  const topBullet = summaryBulletsHe[0] ?? 'תודה על השיחה היום.';
  const topAction = actionItems[0]?.titleHe ?? 'תיאום צעד ההמשך';
  const actionsLines = actionItems.map((a) => `• ${a.titleHe} (אחראי: ${a.owner})`).join('\n');

  const email: EmailDraft[] = [
    {
      tone: 'professional',
      toneLabelHe: 'מקצועי',
      subjectHe: `סיכום שיחתנו וצעדי המשך — ${customerName}`,
      bodyHe: `שלום ${customerName},\n\nתודה רבה על הזמן בשיחתנו היום.\n\nעיקרי הדברים:\n${summaryBulletsHe.map((b) => `• ${b}`).join('\n')}\n\nצעדי המשך:\n${actionsLines}\n\nאשמח לעמוד לרשותך בכל שאלה.\nבברכה,\n${repName}`
    },
    {
      tone: 'friendly',
      toneLabelHe: 'ידידותי',
      subjectHe: `איזה כיף שדיברנו! סיכום קצר ל-${customerName}`,
      bodyHe: `היי ${customerName},\n\nהיה ממש נעים לדבר היום! ${topBullet}\n\nרשמתי לעצמי את הצעדים הבאים שלנו:\n${actionsLines}\n\nמחכה שנצא לדרך ביחד — תרגיש חופשי לענות כאן בכל שאלה.\nיום מעולה,\n${repName}`
    },
    {
      tone: 'concise',
      toneLabelHe: 'תמציתי',
      subjectHe: `סיכום קצר + צעד הבא (${customerName})`,
      bodyHe: `היי ${customerName},\n\nסיכום בנקודה אחת: ${topBullet}\nצעד הבא: ${topAction}.\n\nתודה,\n${repName}`
    }
  ];

  const makeWa = (tone: WhatsAppDraft['tone'], toneLabelHe: string, bodyHe: string): WhatsAppDraft => ({
    tone,
    toneLabelHe,
    bodyHe,
    waMeUrl: `https://wa.me/?text=${encodeURIComponent(bodyHe)}`
  });

  const whatsapp: WhatsAppDraft[] = [
    makeWa(
      'professional',
      'מקצועי',
      `שלום ${customerName}, תודה על השיחה היום. ${topBullet} צעד ההמשך שסיכמנו: ${topAction}. אשמח לאישורך כשנוח. — ${repName}`
    ),
    makeWa(
      'friendly',
      'ידידותי',
      `היי ${customerName}! היה מעולה לדבר 😊 שולח לך תקציר מהיר: ${topBullet} אני דואג ל-${topAction} ונדבר בקרוב! — ${repName}`
    ),
    makeWa(
      'concise',
      'תמציתי',
      `היי ${customerName}, תודה על השיחה! הצעד הבא שלנו: ${topAction}. מעדכן בהמשך — ${repName}`
    )
  ];

  return { email, whatsapp };
}
