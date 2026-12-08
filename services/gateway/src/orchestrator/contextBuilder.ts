import {
  redactHebrewPII,
  type LiveLLMRequest,
  type LLMModelTier,
  type RetrievedDocInput,
  type SessionCueInput,
  type SessionPlaybookField,
  type SuggestionType,
  type TranscriptEvent
} from '@shicha/shared';

export interface ContextBuildInput {
  readonly traceId: string;
  readonly triggerKind: SuggestionType;
  readonly modelTier: LLMModelTier;
  readonly recentTranscript: readonly TranscriptEvent[];
  readonly rollingSummaryHe: string;
  readonly playbookState: readonly SessionPlaybookField[];
  readonly activeCues: readonly SessionCueInput[];
  readonly availableDocs: readonly RetrievedDocInput[];
  readonly talkRatioRepPct: number;
  readonly userQuestion?: string;
  readonly orgContextHe?: string;
  readonly forbiddenTerms?: readonly string[];
}

const STOPWORDS = new Set([
  'של', 'על', 'עם', 'את', 'זה', 'זו', 'אבל', 'גם', 'כי', 'או', 'אם', 'לא', 'כן',
  'מה', 'איך', 'כמה', 'האם', 'לי', 'לנו', 'אתם', 'יש', 'אין', 'לכם', 'שלכם', 'פה'
]);

/**
 * בונה הקשר נקי מ-PII ל-Claude (סעיף 6.4.3 ב-PRD):
 * - חלון תמלול אחרון (60–90 שנ') + תקציר מתגלגל
 * - מצב פלייבוק נוכחי ו-Cues פעילים
 * - שליפת Top-5 מקטעי ידע רלוונטיים (בשלב 4 התאמה מקומית מהירה; בשלב 5 תוחלף ב-pgvector + BM25)
 */
export function buildSuggestionContext(input: ContextBuildInput): LiveLLMRequest {
  const lastCustomer = [...input.recentTranscript]
    .reverse()
    .find((t) => t.channel === 'customer');
  const query = input.userQuestion ?? lastCustomer?.text ?? '';

  const retrievedDocs = retrieveRelevantDocs(query, input.availableDocs, 5).map((d) => ({
    ...d,
    snippet: redactHebrewPII(d.snippet)
  }));

  const sanitizedTranscript = input.recentTranscript.map((ev) => ({
    ...ev,
    text: redactHebrewPII(ev.text)
  }));

  return {
    traceId: input.traceId,
    triggerKind: input.triggerKind,
    modelTier: input.modelTier,
    recentTranscript: sanitizedTranscript,
    rollingSummaryHe: redactHebrewPII(input.rollingSummaryHe),
    playbookState: input.playbookState,
    activeCues: input.activeCues,
    retrievedDocs,
    talkRatioRepPct: input.talkRatioRepPct,
    ...(input.userQuestion ? { userQuestion: redactHebrewPII(input.userQuestion) } : {}),
    ...(input.orgContextHe ? { orgContextHe: input.orgContextHe } : {}),
    ...(input.forbiddenTerms ? { forbiddenTerms: input.forbiddenTerms } : {})
  };
}

/**
 * חיפוש מקטעי ידע רלוונטיים בשלב 4 (לפני pgvector של שלב 5):
 * מחזיר אך ורק מסמכים עם חפיפה מובהקת כדי למנוע false-positive grounding במלכודות AC-15.
 */
export function retrieveRelevantDocs(
  query: string,
  docs: readonly RetrievedDocInput[],
  topK = 5
): RetrievedDocInput[] {
  const qTokens = extractQueryTokens(query);
  if (qTokens.length === 0 || docs.length === 0) {
    return [];
  }

  const scored = docs
    .map((doc) => {
      const docTokens = new Set(extractQueryTokens(`${doc.title} ${doc.snippet}`));
      let hits = 0;
      for (const qt of qTokens) {
        if (docTokens.has(qt) || [...docTokens].some((dt) => dt.includes(qt) || qt.includes(dt))) {
          hits += 1;
        }
      }
      return { doc, hits, ratio: hits / qTokens.length };
    })
    .filter((entry) => entry.hits >= 2 || (entry.hits >= 1 && qTokens.length <= 2 && entry.ratio >= 0.5))
    .sort((a, b) => b.hits - a.hits || b.ratio - a.ratio);

  return scored.slice(0, topK).map((s) => s.doc);
}

function extractQueryTokens(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[.,!?;:"'״׳()[\]{}\-–—/]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[והבלמכש](?=[א-ת]{3,})/, ''))
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  return Array.from(new Set(cleaned));
}
