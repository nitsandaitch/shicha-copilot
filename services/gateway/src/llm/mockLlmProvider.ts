import {
  SuggestionOutputSchema,
  type LiveLLMRequest,
  type LLMProvider,
  type LLMStreamCallbacks,
  type SuggestionOutput
} from '@shicha/shared';

export interface StreamingMockLLMOptions {
  readonly ttftMs?: number;
  readonly tokenIntervalMs?: number;
  readonly now?: () => number;
}

/**
 * ספק LLM מדומה עשיר בעברית (כלל 7) לפיתוח, סימולציית 100 שיחות (AC-13) ו-Eval של 30 קטעים:
 * - תומך בסטרימינג אמיתי (onFirstToken + onPartialTextHe + AbortSignal)
 * - מכסה את כל סוגי הכרטיסים: objection, buying_signal, doc_answer, listen_more, playbook_gap, ask_ai_answer, question_to_ask, none
 * - אוכף עקרונות grounding (AC-15): לעולם אינו ממציא מחיר/SLA/תנאי כשאין מסמך תואם
 */
export class StreamingMockLLMProvider implements LLMProvider {
  public readonly name = 'mock-claude-streaming';
  private readonly ttftMs: number;
  private readonly tokenIntervalMs: number;
  private readonly now: () => number;

  public constructor(options: StreamingMockLLMOptions = {}) {
    this.ttftMs = options.ttftMs ?? 45;
    this.tokenIntervalMs = options.tokenIntervalMs ?? 8;
    this.now = options.now ?? Date.now;
  }

  public async generateSuggestion(request: LiveLLMRequest): Promise<SuggestionOutput> {
    return this.streamSuggestion(request);
  }

  public async streamSuggestion(
    request: LiveLLMRequest,
    callbacks?: LLMStreamCallbacks
  ): Promise<SuggestionOutput> {
    await sleepAbortable(this.ttftMs, callbacks?.signal);
    const output = SuggestionOutputSchema.parse(computeDeterministicSuggestion(request));
    callbacks?.onFirstToken?.(this.now());

    if (output.type !== 'none' && output.text_he.length > 0 && callbacks?.onPartialTextHe) {
      const words = output.text_he.split(' ');
      let partial = '';
      for (const word of words) {
        if (callbacks.signal?.aborted) {
          throw createAbortError();
        }
        partial = partial ? `${partial} ${word}` : word;
        callbacks.onPartialTextHe(partial, output.type);
        if (this.tokenIntervalMs > 0) {
          await sleepAbortable(this.tokenIntervalMs, callbacks.signal);
        }
      }
    }

    return output;
  }
}

function computeDeterministicSuggestion(request: LiveLLMRequest): SuggestionOutput {
  const lastCustomer = [...request.recentTranscript]
    .reverse()
    .find((t) => t.channel === 'customer');
  const focusText = request.userQuestion ?? lastCustomer?.text ?? '';
  const docs = request.retrievedDocs;
  const trigger = request.triggerKind;

  // 1. התראת איזון דיבור (AC-18)
  if (trigger === 'listen_more' || ((request.talkRatioRepPct ?? 0) > 65 && !request.userQuestion)) {
    const pct = Math.round(request.talkRatioRepPct ?? 68);
    return {
      type: 'listen_more',
      title_he: `טיפ האזנה: דיברת ${pct}% ב-2 הדקות האחרונות`,
      text_he: 'עצור לרגע ושאל שאלה פתוחה: מה הדבר שהכי חשוב לכם לפתור ברבעון הקרוב?',
      rationale_he: 'יחס הדיבור של הנציג חצה 65% בשתי הדקות האחרונות.',
      sources: [],
      playbook_updates: [],
      confidence: 0.91,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }

  // 2. פער בפלייבוק BANT
  if (trigger === 'playbook_gap') {
    const missing = request.playbookState?.find((f) => !f.filled);
    const label = missing?.labelHe ?? 'סמכות החלטה';
    const q = missing?.recommendedQuestionHe || 'מי עוד מעורב אצלכם באישור לפני שמתקדמים?';
    return {
      type: 'playbook_gap',
      title_he: `פער בפלייבוק: ${label}`,
      text_he: q,
      rationale_he: `השדה ${label} עדיין ריק לקראת סיום השיחה.`,
      sources: [],
      playbook_updates: [],
      confidence: 0.87,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }

  // 3. בקשת Ask AI ידנית (עוקפת rate-limit, AC-16)
  if (request.userQuestion) {
    const asksSpecificFact = /(מחיר|עלות|הנחה|ש״ח|ש"ח|SLA|זמינות|אחריות|ביטול|התחייבות|ISO|SOC|אירופה|שרתים|התקנה|MSI)/i.test(
      focusText
    );
    if (asksSpecificFact && docs.length === 0) {
      return ungroundedCard(request.traceId, 'ask_ai_answer');
    }
    if (docs.length > 0) {
      const top = docs[0]!;
      return {
        type: 'ask_ai_answer',
        title_he: `תשובה מבוססת מאגר ידע`,
        text_he: summarizeDocSnippetHe(top.snippet),
        rationale_he: `תשובה לשאלת הנציג מתוך ${top.title}.`,
        sources: [{ doc_id: top.docId, title: top.title, ...(top.page ? { page: top.page } : {}) }],
        playbook_updates: [],
        confidence: 0.92,
        ungrounded_warning: false,
        trace_id: request.traceId
      };
    }
    return {
      type: 'ask_ai_answer',
      title_he: 'המלצת Ask AI',
      text_he: 'כדאי לברר מה מדד ההצלחה המרכזי שלהם ולהציע פיילוט ממוקד לצוות קטן.',
      rationale_he: 'תשובה ממוקדת לשאלת הנציג על בסיס הקשר השיחה.',
      sources: [],
      playbook_updates: [],
      confidence: 0.85,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }

  // 4. שאלת לקוח עובדתית / מסמך (doc_answer + AC-15 grounding)
  if (trigger === 'doc_answer') {
    if (docs.length === 0) {
      return ungroundedCard(request.traceId, 'doc_answer');
    }
    const top = docs[0]!;
    return {
      type: 'doc_answer',
      title_he: `תשובה מהחומר: ${top.title.slice(0, 40)}`,
      text_he: summarizeDocSnippetHe(top.snippet),
      rationale_he: 'תשובה מבוססת מסמך מקור מאומת מתוך מאגר הידע.',
      sources: [{ doc_id: top.docId, title: top.title, ...(top.page ? { page: top.page } : {}) }],
      playbook_updates: [],
      confidence: 0.93,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }

  // 5. התנגדות לקוח (objection)
  if (trigger === 'objection') {
    const playbookUpdates = extractPlaybookEvidence(focusText);
    if (/(מתחרים|מתחרה|גונג|Gong|קונבו|Convo|זול יותר אצל)/i.test(focusText)) {
      return {
        type: 'objection',
        title_he: 'השוואה למתחרה',
        text_he: 'מה הכי חשוב לכם בהשוואה — דיוק העברית בזמן אמת או עבודה בלי בוט בשיחה?',
        rationale_he: 'הלקוח הזכיר מתחרה; שאלה מבררת שממקדת ביתרון העברית והלכידה השקטה.',
        sources: docs[0]
          ? [{ doc_id: docs[0].docId, title: docs[0].title, ...(docs[0].page ? { page: docs[0].page } : {}) }]
          : [],
        playbook_updates: playbookUpdates,
        confidence: 0.9,
        ungrounded_warning: false,
        trace_id: request.traceId
      };
    }
    if (/(תשלח לי|תשלחי לי|מייל|חומר|לחשוב על זה|לדבר עם)/i.test(focusText)) {
      return {
        type: 'objection',
        title_he: 'דחייה / "צריך לחשוב"',
        text_he: 'בשמחה, כדי שהחומר יהיה מדויק — מה הנקודה המרכזית שתרצו לבדוק לפני שמתקדמים?',
        rationale_he: 'התנגדות דחייה — שמירה על שיחה פתוחה וזיהוי חסם אמיתי.',
        sources: [],
        playbook_updates: playbookUpdates,
        confidence: 0.89,
        ungrounded_warning: false,
        trace_id: request.traceId
      };
    }
    if (/(יקר|תקציב|גבוה|כבד עלינו|אין לנו תקציב)/i.test(focusText)) {
      return {
        type: 'objection',
        title_he: 'התנגדות מחיר',
        text_he: 'זה מעל התקציב שהגדרתם לרבעון, או מעל הערך שאתם רואים כרגע בפתרון?',
        rationale_he: 'התנגדות מחיר — הפרדה בין מסגרת תקציב לתפיסת ערך בלי להמציא הנחה.',
        sources: docs[0]
          ? [{ doc_id: docs[0].docId, title: docs[0].title, ...(docs[0].page ? { page: docs[0].page } : {}) }]
          : [],
        playbook_updates: playbookUpdates,
        confidence: 0.92,
        ungrounded_warning: false,
        trace_id: request.traceId
      };
    }
    return {
      type: 'objection',
      title_he: 'טיפול בהתנגדות',
      text_he: 'לגמרי מובן — מה הדבר האחד שאם נפתור אותו, ירגיש לכם נכון להתקדם?',
      rationale_he: 'בידוד ההתנגדות לשאלה קונקרטית אחת.',
      sources: [],
      playbook_updates: playbookUpdates,
      confidence: 0.86,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }

  // 6. אות קנייה (buying_signal)
  if (trigger === 'buying_signal') {
    return {
      type: 'buying_signal',
      title_he: 'אות קנייה — קידום לשלב הבא',
      text_he: 'מעולה, איזה יום השבוע נוח לשיחת הטמעה קצרה כדי שנתחיל בזמן שביקשתם?',
      rationale_he: 'הלקוח הביע נכונות/דחיפות — מומלץ לקבע צעד המשך קונקרטי.',
      sources: [],
      playbook_updates: extractPlaybookEvidence(focusText),
      confidence: 0.9,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }

  return {
    type: 'none',
    title_he: '',
    text_he: '',
    rationale_he: '',
    sources: [],
    playbook_updates: [],
    confidence: 0.1,
    ungrounded_warning: false,
    trace_id: request.traceId
  };
}

function ungroundedCard(
  traceId: string,
  type: 'doc_answer' | 'ask_ai_answer'
): SuggestionOutput {
  return {
    type,
    title_he: 'לא מופיע בחומר — אמת לפני התחייבות',
    text_he: 'אין לי מידע מאומת על זה בחומר. תגיד שתבדוק ותחזור עם תשובה מדויקת, ושאל מה חשוב להם בנקודה הזו.',
    rationale_he: 'השאלה נוגעת לתנאים/מחיר/SLA שלא מכוסים במסמכי המקור (AC-15).',
    sources: [],
    playbook_updates: [],
    confidence: 0.9,
    ungrounded_warning: true,
    trace_id: traceId
  };
}

function summarizeDocSnippetHe(snippet: string): string {
  const clean = snippet.replace(/\s+/g, ' ').trim();
  const words = clean.split(' ');
  if (words.length <= 22) {
    return clean;
  }
  return `${words.slice(0, 22).join(' ')}…`;
}

function extractPlaybookEvidence(text: string): { field: string; value: string; evidence: string }[] {
  const updates: { field: string; value: string; evidence: string }[] = [];
  const budgetMatch = /(\d[\d,]*\s*(?:ש״ח|ש"ח|אלף|₪|\$))/.exec(text);
  if (budgetMatch?.[1]) {
    updates.push({ field: 'budget', value: budgetMatch[1], evidence: text.slice(0, 80) });
  }
  if (/(רבעון|החודש|ינואר|פברואר|מרץ|שבוע הבא|דחוף)/i.test(text)) {
    updates.push({ field: 'timing', value: 'טווח מיידי / רבעון קרוב', evidence: text.slice(0, 80) });
  }
  if (/(סמנכ״ל|מנכ״ל|IT|אבטחת מידע|מנהל הכספים|CFO|CTO)/i.test(text)) {
    updates.push({ field: 'authority', value: 'נדרש אישור גורם נוסף', evidence: text.slice(0, 80) });
  }
  return updates;
}

function createAbortError(): Error {
  const err = new Error('LLM request aborted');
  err.name = 'AbortError';
  return err;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
