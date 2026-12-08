import type {
  SessionCueInput,
  SessionPlaybookField,
  SuggestionType
} from '@shicha/shared';
import type { CompletedTurn } from './turnDetector.js';

export interface TriggerDecision {
  readonly kind: SuggestionType;
  readonly priority: number;
  readonly reasonHe: string;
  readonly speculative: boolean;
  readonly matchedCue?: SessionCueInput;
  readonly missingPlaybookField?: SessionPlaybookField;
  readonly topicKey: string;
}

export interface TriggerEvaluationInput {
  readonly turn: CompletedTurn;
  readonly cues: readonly SessionCueInput[];
  readonly playbook: readonly SessionPlaybookField[];
  readonly talkRatioRepPct: number;
  readonly talkRatioTotalWords: number;
  readonly callRemainingSeconds?: number;
}

// מילון מהיר לזיהוי התנגדויות בעברית (סעיף 6.4.2 ב-PRD)
const OBJECTION_PATTERNS: readonly { pattern: RegExp; topic: string }[] = [
  { pattern: /(יקר לי|יקר מדי|קצת יקר|גבוה לנו|מעל התקציב|אין לנו תקציב|אין תקציב|כבד עלינו|עלות גבוהה)/i, topic: 'price' },
  { pattern: /(צריך לחשוב|צריכה לחשוב|נחשוב על זה|תשלח לי מידע|תשלחי לי מידע|תשלח במייל|תשלחי פרטים|נדבר בהמשך)/i, topic: 'stall' },
  { pattern: /(מתחרים|מתחרה|עובדים כבר עם|יש לנו כבר|אצל גונג|Gong|קונבו|Convo|זול יותר אצל)/i, topic: 'competitor' },
  { pattern: /(לדבר עם|לאשר עם|צריך אישור|המנכ״ל|הסמנכ״ל|השותף שלי|מחלקת ה-?IT)/i, topic: 'authority' },
  { pattern: /(לא עכשיו|לא רלוונטי כרגע|אין לנו זמן|עמוסים כרגע|נדחה לרבעון)/i, topic: 'timing' }
];

// זיהוי שאלת לקוח עובדתית / מסמך (doc_answer)
const QUESTION_PATTERNS: readonly RegExp[] = [
  /\?$/,
  /(^|\s)(כמה עולה|מה המחיר|איך עובד|איך מתקינים|האם יש|האם אתם|מה ה-?SLA|איפה נשמר|איפה המאגר|מה קורה עם|אפשר להתממשק|תומך ב|יש לכם אישור|מה תנאי|מה מדיניות|תוך כמה זמן|מה קורה אם)/i
];

// זיהוי אות קנייה (buying_signal)
const BUYING_SIGNAL_PATTERNS: readonly RegExp[] = [
  /(מתי אפשר להתחיל|בוא נתקדם|בואי נתקדם|נשמע מעולה|נשמע מצוין|רוצים פיילוט|נתחיל בפיילוט|תוציאו חוזה|תכינו הצעה|יש לנו תקציב|מאושר|מתחילים בחודש|לפני הרבעון|איך מתחילים)/i
];

const HEBREW_STOPWORDS = new Set([
  'של', 'על', 'עם', 'את', 'זה', 'זו', 'אבל', 'גם', 'כי', 'או', 'אם', 'לא', 'כן',
  'לי', 'לנו', 'שלי', 'שלנו', 'הוא', 'היא', 'הם', 'אני', 'אתה', 'אתם', 'מה', 'איך',
  'הלקוח', 'אומר', 'אומרת', 'שואל', 'שואלת', 'שאלה', 'בשיחה', 'במוקד'
]);

/**
 * מנוע הטריגרים לפי סעיף 6.4.2 ב-PRD:
 * 1. Instant Cue match → עוקף LLM ומחזיר Then say בדיוק כפי שנוסח ע"י המשתמש
 * 2. איזון דיבור > 65% ב-2 דקות → `listen_more` (AC-18)
 * 3. התנגדות לקוח (גם ספקולטיבי על partial ארוך מספיק!) → `objection`
 * 4. שאלת לקוח → `doc_answer`
 * 5. אות קנייה → `buying_signal`
 * 6. פער בפלייבוק כשנותרו ≤ 5 דקות → `playbook_gap`
 */
export function evaluateLiveTrigger(input: TriggerEvaluationInput): TriggerDecision | null {
  const { turn, cues, playbook, talkRatioRepPct, talkRatioTotalWords, callRemainingSeconds } = input;
  const text = turn.text.trim();

  // 1. בדיקת איזון דיבור (AC-18: נציג דיבר > 65% ב-2 הדקות האחרונות עם לפחות 20 מילים)
  if (turn.channel === 'rep' && turn.isFinal && talkRatioTotalWords >= 20 && talkRatioRepPct > 65) {
    return {
      kind: 'listen_more',
      priority: 75,
      reasonHe: `הנציג דיבר ${talkRatioRepPct}% בשתי הדקות האחרונות (מעל 65%)`,
      speculative: false,
      topicKey: 'listen_more'
    };
  }

  // פער בפלייבוק כשנותרו ≤ 5 דקות (סעיף 6.4.2) — רלוונטי בסוף תור
  if (
    turn.isFinal &&
    callRemainingSeconds !== undefined &&
    callRemainingSeconds <= 300
  ) {
    const missing = playbook.find((f) => !f.filled);
    if (missing && turn.channel === 'rep') {
      return {
        kind: 'playbook_gap',
        priority: 45,
        reasonHe: `נותרו ${Math.ceil(callRemainingSeconds / 60)} דקות והשדה ${missing.labelHe} ריק`,
        speculative: false,
        missingPlaybookField: missing,
        topicKey: `playbook_gap:${missing.key}`
      };
    }
  }

  // יתר הטריגרים מופעלים על דברי הלקוח
  if (turn.channel !== 'customer' || text.length < 4) {
    return null;
  }

  // 2. התאמת Instant Cue (סעיף 6.4.2 — עוקף LLM, ~5–20ms!)
  if (turn.isFinal) {
    const matchedCue = matchInstantCue(text, cues);
    if (matchedCue) {
      return {
        kind: 'cue',
        priority: 100,
        reasonHe: `התאמת Instant Cue (${matchedCue.tag})`,
        speculative: false,
        matchedCue,
        topicKey: `cue:${matchedCue.id}`
      };
    }
  }

  // 3. שאלת לקוח עובדתית / מסמך (doc_answer — קודם להתנגדות אם זו שאלה מפורשת על תנאי/מחיר/SLA)
  if (turn.isFinal && QUESTION_PATTERNS.some((p) => p.test(text))) {
    // אם זו שאלת קידום ("מתי אפשר להתחיל?") — אות קנייה עדיף
    if (BUYING_SIGNAL_PATTERNS.some((p) => p.test(text))) {
      return {
        kind: 'buying_signal',
        priority: 85,
        reasonHe: 'זיהוי אות קנייה ודחיפות להתקדמות',
        speculative: false,
        topicKey: 'buying_signal'
      };
    }
    return {
      kind: 'doc_answer',
      priority: 92,
      reasonHe: 'שאלת לקוח הדורשת תשובה מבוססת חומר ומקור',
      speculative: false,
      topicKey: `doc_answer:${normalizeTopicKey(text)}`
    };
  }

  // 4. התנגדות לקוח (מופעל גם ספקולטיבית על partial של ≥ 3 מילים להשגת TTFT < 1.5s לפי סעיף 7.2)
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  for (const obj of OBJECTION_PATTERNS) {
    if (obj.pattern.test(text)) {
      if (!turn.isFinal && wordCount < 3) {
        return null;
      }
      return {
        kind: 'objection',
        priority: 95,
        reasonHe: `זיהוי התנגדות לקוח (${obj.topic})`,
        speculative: !turn.isFinal,
        topicKey: `objection:${obj.topic}`
      };
    }
  }

  // 5. אות קנייה
  if (turn.isFinal && BUYING_SIGNAL_PATTERNS.some((p) => p.test(text))) {
    return {
      kind: 'buying_signal',
      priority: 85,
      reasonHe: 'זיהוי אות קנייה (תקציב/לו״ז/נכונות)',
      speculative: false,
      topicKey: 'buying_signal'
    };
  }

  // 6. פער בפלייבוק בסוף תור לקוח אם נותרו ≤ 5 דקות ולא היה טריגר חזק יותר
  if (turn.isFinal && callRemainingSeconds !== undefined && callRemainingSeconds <= 300) {
    const missing = playbook.find((f) => !f.filled);
    if (missing) {
      return {
        kind: 'playbook_gap',
        priority: 45,
        reasonHe: `נותרו ≤ 5 דקות והשדה ${missing.labelHe} עדיין ריק`,
        speculative: false,
        missingPlaybookField: missing,
        topicKey: `playbook_gap:${missing.key}`
      };
    }
  }

  return null;
}

/**
 * התאמה מהירה ל-`When` של Cue:
 * תומך בציטוטים מפורשים בתוך מירכאות (למשל `"יקר לי"`) ובחפיפת מילות תוכן עבריות/אנגליות.
 */
export function matchInstantCue(
  utterance: string,
  cues: readonly SessionCueInput[]
): SessionCueInput | null {
  const lowerUtterance = normalizeText(utterance);
  const uttTokens = tokenizeContentWords(utterance);
  if (uttTokens.size === 0) {
    return null;
  }

  let bestCue: SessionCueInput | null = null;
  let bestScore = 0;

  for (const cue of cues) {
    // 1. התאמת ביטוי מפורש במירכאות ב-When (למשל 'הלקוח אומר "וואטסאפ"')
    const quotedPhrases = [...cue.when.matchAll(/["״']([^"״']{2,50})["״']/g)]
      .map((m) => normalizeText(m[1] ?? ''))
      .filter(Boolean);
    let score = 0;
    for (const phrase of quotedPhrases) {
      if (lowerUtterance.includes(phrase)) {
        score = Math.max(score, 0.95);
      }
    }

    // 2. חפיפת מילות מפתח מ-when + tag
    const cueTokens = tokenizeContentWords(`${cue.when} ${cue.tag}`);
    if (cueTokens.size > 0) {
      let overlap = 0;
      for (const tok of cueTokens) {
        if (uttTokens.has(tok) || [...uttTokens].some((u) => u.includes(tok) || tok.includes(u))) {
          overlap += 1;
        }
      }
      const ratio = overlap / Math.min(cueTokens.size, 4);
      if (overlap >= 2 && ratio >= 0.5) {
        score = Math.max(score, ratio);
      }
    }

    if (score >= 0.65 && score > bestScore) {
      bestScore = score;
      bestCue = cue;
    }
  }

  return bestCue;
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'״׳()[\]{}\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeContentWords(text: string): Set<string> {
  const tokens = normalizeText(text)
    .split(' ')
    .map((w) => w.replace(/^[והבלמכש](?=[א-ת]{3,})/, ''))
    .filter((w) => w.length >= 2 && !HEBREW_STOPWORDS.has(w));
  return new Set(tokens);
}

function normalizeTopicKey(text: string): string {
  return [...tokenizeContentWords(text)].slice(0, 3).sort().join('_') || 'general';
}
