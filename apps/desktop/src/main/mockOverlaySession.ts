import {
  BRAND_CONFIG,
  MockLLMProvider,
  redactHebrewPII,
  type PlaybookUpdate,
  type PostCallWrapUpResult,
  type SuggestionOutput,
  type TranscriptEvent
} from '@shicha/shared';
import type {
  ActiveCardSnapshot,
  AskAiEntrySnapshot,
  CueSnapshot,
  PlaybookFieldSnapshot,
  TranscriptLineSnapshot,
  WrapUpSnapshot
} from '../shared-types.js';

interface ScriptTurn {
  readonly channel: 'rep' | 'customer';
  readonly text: string;
  readonly talkRatioRepPct: number;
  readonly playbookKey?: string;
  readonly playbookVal?: string;
  readonly card?: SuggestionOutput;
}

const MOCK_TURNS: readonly ScriptTurn[] = [
  {
    channel: 'customer',
    text: 'תשמעי נועה, הפתרון נראה טוב, אבל 220 שקל למושב זה יקר לנו כרגע בתקציב של Q1.',
    talkRatioRepPct: 54,
    playbookKey: 'timing',
    playbookVal: 'לפני פתיחת רבעון Q1',
    card: {
      type: 'objection',
      title_he: 'התנגדות מחיר מול תקציב',
      text_he: 'זה מעל התקציב שהגדרתם לרבעון, או שחשוב לכם לראות קודם ROI ל-60 נציגים?',
      rationale_he: 'הפרדת מגבלת תקציב מתפיסת ערך והצגת מדרגת Team.',
      sources: [{ doc_id: 'doc_pricing_2026', title: 'מחירון ארגוני 2026.pdf', page: 3 }],
      playbook_updates: [],
      confidence: 0.93,
      ungrounded_warning: false,
      trace_id: 'tr_mock_01'
    }
  },
  {
    channel: 'customer',
    text: 'יש לנו סביב 12,000 ש״ח שהקצינו לפיילוט ראשוני, ומנהלת ה-IT רונית חייבת לאשר התקנת MSI.',
    talkRatioRepPct: 49,
    playbookKey: 'authority',
    playbookVal: 'דניאל (סמנכ״ל תפעול) + רונית (מנהלת IT)',
    card: {
      type: 'doc_answer',
      title_he: 'פריסת MSI שקטה + אפס אחסון אודיו',
      text_he: 'אין צורך בדרייבר — יש מתקין MSI שקט ל-Intune, והאודיו מוזרם לתמלול בלבד ולא נשמר לעולם.',
      rationale_he: 'מענה לחשש IT מתוך מסמך האבטחה הארגוני.',
      sources: [{ doc_id: 'doc_sec_2026', title: 'מדיניות SLA ואבטחה.pdf', page: 2 }],
      playbook_updates: [],
      confidence: 0.95,
      ungrounded_warning: false,
      trace_id: 'tr_mock_02'
    }
  },
  {
    channel: 'customer',
    text: 'האם אתם מתחייבים בחוזה לפיצוי כספי אוטומטי על SLA של 99.99%?',
    talkRatioRepPct: 48,
    card: {
      type: 'doc_answer',
      title_he: 'לא מופיע בחומר — אמת לפני התחייבות',
      text_he: 'נושא פיצוי כספי על SLA של 99.99% לא מופיע במסמכי החברה. אמור שתבדוק מול המחלקה המשפטית.',
      rationale_he: 'הגנת Guardrail מפני המצאת תנאי חוזי (AC-15).',
      sources: [],
      playbook_updates: [],
      confidence: 0.91,
      ungrounded_warning: true,
      trace_id: 'tr_mock_03'
    }
  },
  {
    channel: 'rep',
    text: 'אנחנו גם תומכים ב-Webhooks, דוחות שבועיים במייל, ניתוח מונולוגים ואינטגרציות מתקדמות...',
    talkRatioRepPct: 69,
    card: {
      type: 'listen_more',
      title_he: 'טיפ האזנה: דיברת 69% ב-2 הדקות האחרונות',
      text_he: 'עצור ושאל שאלה פתוחה: איזה יום השבוע נוח לרונית מה-IT לבדיקת MSI קצרה?',
      rationale_he: 'חציית סף איזון דיבור של 65% (AC-18).',
      sources: [],
      playbook_updates: [],
      confidence: 0.89,
      ungrounded_warning: false,
      trace_id: 'tr_mock_04'
    }
  }
];

function formatSeconds(sec: number): string {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export class MockOverlaySession {
  private readonly llm = new MockLLMProvider();
  private turnCursor = 0;

  public callElapsedSeconds = 194;
  public talkRatioRepPct = 56;

  public activeCard: ActiveCardSnapshot | null = {
    output: MOCK_TURNS[0]!.card!,
    remainingSeconds: BRAND_CONFIG.cardLifetimeSeconds,
    pinned: false,
    hoverFrozen: false,
    userVote: null
  };

  public playbook: PlaybookFieldSnapshot[] = [
    {
      key: 'budget',
      labelHe: 'תקציב (Budget)',
      labelEn: 'Budget',
      filled: true,
      value: '~12,000 ₪ לפיילוט',
      recommendedQuestionHe: 'מה מסגרת התקציב שהגדרתם לפתרון?'
    },
    {
      key: 'timing',
      labelHe: 'לו״ז (Timing)',
      labelEn: 'Timing',
      filled: true,
      value: 'לפני מחזור גיוס Q1',
      recommendedQuestionHe: 'מתי תרצו שהנציגים יתחילו לעבוד עם הכלי?'
    },
    {
      key: 'authority',
      labelHe: 'סמכות (Authority)',
      labelEn: 'Authority',
      filled: false,
      value: '',
      recommendedQuestionHe: 'מי עוד מלבדך מאשר מבחינת IT ואבטחת מידע?'
    },
    {
      key: 'need',
      labelHe: 'צורך (Need)',
      labelEn: 'Need',
      filled: false,
      value: '',
      recommendedQuestionHe: 'כמה זמן לוקח היום לנציג חדש להגיע ליעד סגירה?'
    }
  ];

  public transcript: TranscriptLineSnapshot[] = [
    {
      id: 't_1',
      channel: 'rep',
      timeFormatted: '02:48',
      text: 'במוקדים של 60 נציגים הסיכום האוטומטי ל-Monday חוסך כ-3 דקות אחרי כל שיחה.',
      isFinal: true
    },
    {
      id: 't_2',
      channel: 'customer',
      timeFormatted: '03:12',
      text: 'זה נשמע טוב, אבל המחיר למושב קצת גבוה לנו כרגע בתקציב הרבעוני.',
      isFinal: true
    }
  ];

  public cues: CueSnapshot[] = [
    {
      id: 'cue_price',
      tag: 'מחיר',
      scope: 'צוותי',
      when: 'הלקוח אומר "יקר לי" במוקד של 50+ נציגים',
      thenSay: 'במסלול Team ל-50+ מושבים העלות יורדת ל-149 ₪ למושב, ויש פיילוט 30 יום ללא התחייבות.'
    },
    {
      id: 'cue_whatsapp',
      tag: 'וואטסאפ',
      scope: 'אישי',
      when: 'הלקוח אומר "תשלח לי פרטים בוואטסאפ"',
      thenSay: 'בשמחה אשלח עכשיו תקציר לוואטסאפ — כדי שאדייק בהצעה, מדובר על 50 או 80 עמדות בשלב הראשון?'
    },
    {
      id: 'cue_privacy',
      tag: 'אבטחה ותיקון 13',
      scope: 'צוותי',
      when: 'שאלה על שמירת הקלטות או פרטיות',
      thenSay: 'המערכת לא שומרת קובצי אודיו לעולם — רק תמלול מוצפן באזור ישראל עם מחיקה אוטומטית.'
    }
  ];

  public askAiHistory: AskAiEntrySnapshot[] = [
    {
      id: 'ask_1',
      question: 'איך מתקינים על 60 עמדות Windows בלי הרשאות אדמין לנציג?',
      answerHe:
        'ה-IT מריץ התקנת MSI שקטה דרך Intune או GPO (`msiexec /i Shicha.msi /qn`), ללא צורך בדרייבר שמע.',
      sourceTitle: 'מדיניות SLA ואבטחה.pdf · עמ׳ 4',
      latencyMs: 410
    }
  ];

  public wrapUp: WrapUpSnapshot = {
    summaryBulletsHe: [
      'דניאל מעוניין בפיילוט 30 יום ל-10 נציגים מתוך מוקד של 60 עמדות לפני ינואר.',
      'הוצגה מדרגת Team שפתרה את התנגדות המחיר הראשונית.',
      'נקבע לתאם שיחת IT קצרה עם רונית לאישור חבילת ה-MSI ונוסח DPA.'
    ],
    actionItems: [
      {
        id: 'act_1',
        titleHe: 'שליחת תקציר הצעה בוואטסאפ לדניאל',
        owner: 'נועה מזרחי',
        done: true
      },
      {
        id: 'act_2',
        titleHe: 'תיאום בדיקת MSI שקטה עם רונית (IT) ליום ג׳',
        owner: 'נועה מזרחי',
        done: false
      }
    ],
    matchedCrmAccount: 'Monday.com ✓ אקמי פתרונות בע״מ',
    crmSynced: false,
    scoreOutOf10: 8.4
  };

  public tickSecond(isRecording: boolean): boolean {
    if (!isRecording) {
      return false;
    }
    this.callElapsedSeconds += 1;

    if (
      this.activeCard &&
      !this.activeCard.pinned &&
      !this.activeCard.hoverFrozen &&
      this.activeCard.remainingSeconds > 0
    ) {
      this.activeCard = {
        ...this.activeCard,
        remainingSeconds: this.activeCard.remainingSeconds - 1
      };
    }
    return true;
  }

  public advanceMockTurn(): void {
    this.turnCursor = (this.turnCursor + 1) % MOCK_TURNS.length;
    const turn = MOCK_TURNS[this.turnCursor]!;

    this.transcript = [
      ...this.transcript.slice(-15),
      {
        id: `t_${Date.now()}`,
        channel: turn.channel,
        timeFormatted: formatSeconds(this.callElapsedSeconds),
        text: redactHebrewPII(turn.text),
        isFinal: true
      }
    ];
    this.talkRatioRepPct = turn.talkRatioRepPct;

    if (turn.playbookKey && turn.playbookVal) {
      this.playbook = this.playbook.map((item) =>
        item.key === turn.playbookKey
          ? { ...item, filled: true, value: turn.playbookVal! }
          : item
      );
    }

    if (turn.card) {
      this.activeCard = {
        output: turn.card,
        remainingSeconds: BRAND_CONFIG.cardLifetimeSeconds,
        pinned: false,
        hoverFrozen: false,
        userVote: null
      };
    }
  }

  public async askAi(question: string): Promise<void> {
    const cleanQuestion = redactHebrewPII(question);
    const suggestion = await this.llm.generateSuggestion({
      traceId: `ask_${Date.now()}`,
      recentTranscript: [],
      retrievedDocs: cleanQuestion.includes('SLA')
        ? []
        : [{ docId: 'doc_1', title: 'מחירון ארגוני 2026.pdf', page: 3, snippet: 'Team 149 ILS' }],
      userQuestion: cleanQuestion
    });

    const answerHe =
      suggestion.type !== 'none'
        ? suggestion.text_he
        : 'מומלץ לשאול שאלה מבררת קצרה ולהציע פיילוט מדיד של 30 יום ל-10 נציגים.';
    const sourceTitle = suggestion.ungrounded_warning
      ? 'לא מופיע בחומר — אמת לפני התחייבות'
      : (suggestion.sources[0]?.title ?? 'פלייבוק מכירות מוקד');

    this.askAiHistory = [
      {
        id: `ask_${Date.now()}`,
        question: cleanQuestion,
        answerHe,
        sourceTitle,
        latencyMs: 420
      },
      ...this.askAiHistory
    ];
  }

  private repWordCount = 0;
  private customerWordCount = 0;

  public resetForLiveCall(): void {
    this.callElapsedSeconds = 0;
    this.repWordCount = 0;
    this.customerWordCount = 0;
    this.talkRatioRepPct = 50;
    this.transcript = [];
  }

  /**
   * קולט אירוע תמלול חי (partial או final) מה-Gateway:
   * - מחליף שורה קיימת באותו segmentId במקום לשכפל
   * - מתייג ערוץ rep ("אני") מול customer ("לקוח")
   * - מחשב יחס דיבור חי ממילים סופיות
   */
  public upsertLiveTranscriptEvent(event: TranscriptEvent): void {
    const cleanText = redactHebrewPII(event.text);
    const segmentId = event.segmentId ?? `${event.channel}-${event.traceId}`;
    const timeFormatted = formatSeconds(this.callElapsedSeconds);
    const existingIdx = this.transcript.findIndex((line) => line.segmentId === segmentId);

    const updatedLine: TranscriptLineSnapshot = {
      id: existingIdx >= 0 ? this.transcript[existingIdx]!.id : `live_${segmentId}`,
      segmentId,
      channel: event.channel,
      timeFormatted:
        existingIdx >= 0 ? this.transcript[existingIdx]!.timeFormatted : timeFormatted,
      text: cleanText,
      isFinal: event.isFinal,
      traceId: event.traceId
    };

    if (existingIdx >= 0) {
      const next = [...this.transcript];
      next[existingIdx] = updatedLine;
      this.transcript = next;
    } else {
      this.transcript = [...this.transcript.slice(-49), updatedLine];
    }

    if (event.isFinal) {
      const words = cleanText.split(/\s+/).filter(Boolean).length;
      if (event.channel === 'rep') {
        this.repWordCount += words;
      } else {
        this.customerWordCount += words;
      }
      const total = this.repWordCount + this.customerWordCount;
      if (total > 0) {
        this.talkRatioRepPct = Math.round((this.repWordCount / total) * 100);
      }
    }
  }

  /** הזרמת טקסט חלקי של הצעה חיה ל-Overlay תוך כיבוד Pin ו-Hover Freeze (AC-17) */
  public applyStreamingSuggestionDelta(delta: {
    readonly traceId: string;
    readonly suggestionType: SuggestionOutput['type'];
    readonly partialTextHe: string;
    readonly isAskAi: boolean;
  }): void {
    if (delta.isAskAi) {
      return;
    }
    if (this.activeCard && (this.activeCard.pinned || this.activeCard.hoverFrozen)) {
      return;
    }
    this.activeCard = {
      output: {
        type: delta.suggestionType,
        title_he: 'הצעה חיה...',
        text_he: delta.partialTextHe,
        rationale_he: '',
        sources: [],
        playbook_updates: [],
        confidence: 0.5,
        ungrounded_warning: false,
        trace_id: delta.traceId
      },
      remainingSeconds: BRAND_CONFIG.cardLifetimeSeconds,
      pinned: false,
      hoverFrozen: false,
      userVote: null
    };
  }

  /** החלת כרטיס הצעה מלא מה-Gateway + עדכון אוטומטי של שדות פלייבוק (AC-17) */
  public applyLiveSuggestion(card: SuggestionOutput): void {
    if (card.playbook_updates.length > 0) {
      this.playbook = this.playbook.map((field) => {
        const match = card.playbook_updates.find((u) => u.field === field.key);
        return match ? { ...field, filled: true, value: match.value } : field;
      });
    }

    if (this.activeCard && (this.activeCard.pinned || this.activeCard.hoverFrozen)) {
      return;
    }

    this.activeCard = {
      output: card,
      remainingSeconds: BRAND_CONFIG.cardLifetimeSeconds,
      pinned: false,
      hoverFrozen: false,
      userVote: null
    };
  }

  public recordAskAiResponse(
    question: string,
    card: SuggestionOutput,
    latencyMs: number
  ): void {
    const sourceTitle = card.ungrounded_warning
      ? 'לא מופיע בחומר — אמת לפני התחייבות'
      : (card.sources[0]?.title ?? 'הקשר השיחה החיה');
    this.askAiHistory = [
      {
        id: card.trace_id ?? `ask_${Date.now()}`,
        question: redactHebrewPII(question),
        answerHe: card.text_he,
        sourceTitle,
        latencyMs
      },
      ...this.askAiHistory
    ];
  }

  public applyPlaybookUpdates(updates: readonly PlaybookUpdate[]): void {
    if (updates.length === 0) {
      return;
    }
    this.playbook = this.playbook.map((field) => {
      const match = updates.find((u) => u.field === field.key);
      return match ? { ...field, filled: true, value: match.value } : field;
    });
  }

  public applyPostCallWrapUp(result: PostCallWrapUpResult): void {
    this.wrapUp = {
      summaryBulletsHe: result.summaryBulletsHe,
      actionItems: result.actionItems.map((a) => ({
        id: a.id,
        titleHe: a.titleHe,
        owner: a.owner,
        done: false,
        priority: a.priority
      })),
      matchedCrmAccount: this.wrapUp.matchedCrmAccount,
      crmSynced: false,
      scoreOutOf10: result.feedback.overallScore ?? this.wrapUp.scoreOutOf10,
      postCall: result
    };
  }
}
