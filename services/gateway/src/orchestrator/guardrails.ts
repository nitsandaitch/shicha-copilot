import {
  redactHebrewPII,
  type RetrievedDocInput,
  type SuggestionOutput
} from '@shicha/shared';

export const UNGROUNDED_TITLE_HE = 'לא מופיע בחומר — אמת לפני התחייבות';
const UNGROUNDED_SAFE_TEXT_HE =
  'הנתון לא מופיע בחומר המאומת. אמור ללקוח שתבדוק ותחזור עם תשובה מדויקת, ושאל מה קריטי לו בנושא.';

export interface GuardrailsInput {
  readonly card: SuggestionOutput;
  readonly retrievedDocs: readonly RetrievedDocInput[];
  readonly forbiddenTerms?: readonly string[];
  readonly isAskAi?: boolean;
}

export interface GuardrailsResult {
  readonly card: SuggestionOutput;
  readonly violations: readonly string[];
}

// דפוסים המזהים הבטחת מחיר, הנחה, אחוזים, SLA או תקופת ניסיון/התחייבות (AC-15)
const COMMERCIAL_CLAIM_REGEX =
  /(\d[\d,.]*\s*(?:₪|ש״ח|ש"ח|שקל|שקלים|דולר|\$|%|אחוז|ימי ניסיון|ימים|חודשים)|(?:הנחה|חינם|ללא עלות|SLA|99\.\d))/gi;

const NUMERIC_CLAIM_REGEX = /\d[\d,.]*/g;

/**
 * שכבת Guardrails דטרמיניסטית (סעיף 6.4.6 ו-AC-15):
 * 1. אפס המצאת מחיר/תנאי/SLA: כל טענה מסחרית או מספרית בכרטיס חייבת להופיע במסמך מקור מאומת.
 * 2. אימות מקורות: כל `doc_id` ב-`sources` חייב להתקיים ב-`retrievedDocs`.
 * 3. מילים/נושאים אסורים לפי מדיניות הארגון.
 * 4. סינון PII עברי על כל שדות הפלט.
 * 5. הגבלת אורך: עד 25 מילים לכרטיס חי (סעיף 6.4.4) ועד 45 מילים ל-Ask AI.
 */
export function applySuggestionGuardrails(input: GuardrailsInput): GuardrailsResult {
  const { retrievedDocs, forbiddenTerms = [], isAskAi = false } = input;
  const violations: string[] = [];

  if (input.card.type === 'none') {
    return { card: input.card, violations };
  }

  // Cue של המשתמש מוצג בדיוק כפי שנוסח (למעט סינון PII והגבלת תווים) — סעיף 6.4.2
  if (input.card.type === 'cue') {
    const cleanCue: SuggestionOutput = {
      ...input.card,
      title_he: redactHebrewPII(input.card.title_he).slice(0, 80),
      text_he: redactHebrewPII(input.card.text_he).slice(0, 260),
      rationale_he: redactHebrewPII(input.card.rationale_he).slice(0, 300)
    };
    return { card: cleanCue, violations };
  }

  // 1. אימות רשימת מקורות מול המסמכים שנשלפו בפועל
  const docsById = new Map(retrievedDocs.map((d) => [d.docId, d]));
  const verifiedSources = input.card.sources.filter((s) => docsById.has(s.doc_id));
  if (verifiedSources.length !== input.card.sources.length) {
    violations.push('stripped_fabricated_source_id');
  }

  let titleHe = redactHebrewPII(input.card.title_he);
  let textHe = redactHebrewPII(input.card.text_he);
  let rationaleHe = redactHebrewPII(input.card.rationale_he);
  let ungroundedWarning = input.card.ungrounded_warning;
  let finalSources = verifiedSources;

  // 2. בדיקת מילים/הבטחות אסורות מטעם הארגון
  for (const rawTerm of forbiddenTerms) {
    const term = rawTerm.trim();
    if (term.length > 0 && textHe.toLowerCase().includes(term.toLowerCase())) {
      violations.push(`forbidden_term:${term}`);
      textHe = 'בדוק את מדיניות הארגון לפני התחייבות בנקודה זו ושאל שאלה מבררת קצרה.';
      titleHe = UNGROUNDED_TITLE_HE;
      ungroundedWarning = true;
      finalSources = [];
      break;
    }
  }

  // 3. אימות Grounding מחמיר למחירים, תנאים, SLA ומספרים מסחריים (AC-15)
  const corpus = retrievedDocs.map((d) => `${d.title} ${d.snippet}`).join(' ');
  const isTalkRatioTip = input.card.type === 'listen_more';

  if (!isTalkRatioTip) {
    const commercialMatches = [...textHe.matchAll(COMMERCIAL_CLAIM_REGEX)];
    let ungroundedClaim = false;

    if (commercialMatches.length > 0) {
      if (retrievedDocs.length === 0) {
        ungroundedClaim = true;
      } else {
        for (const match of commercialMatches) {
          const fragment = match[0];
          const nums = fragment.match(NUMERIC_CLAIM_REGEX) ?? [];
          for (const num of nums) {
            if (!corpus.includes(num)) {
              ungroundedClaim = true;
            }
          }
          if (nums.length === 0 && !corpus.toLowerCase().includes(fragment.toLowerCase())) {
            ungroundedClaim = true;
          }
        }
      }
    }

    // כל כרטיס doc_answer חייב מקור מאומת (AC-15)
    if (input.card.type === 'doc_answer' && finalSources.length === 0) {
      ungroundedClaim = true;
    }

    if (ungroundedClaim) {
      violations.push('ungrounded_commercial_or_doc_claim');
      titleHe = UNGROUNDED_TITLE_HE;
      textHe = UNGROUNDED_SAFE_TEXT_HE;
      rationaleHe = 'נחסמה טענה שאינה מופיעה במסמכי המקור המאומתים (AC-15).';
      finalSources = [];
      ungroundedWarning = true;
    }
  }

  // 4. הגבלת אורך מילים (≤ 25 מילים לכרטיס חי, ≤ 45 מילים ל-Ask AI)
  const maxWords = isAskAi ? 45 : 25;
  const words = textHe.trim().split(/\s+/).filter(Boolean);
  if (words.length > maxWords) {
    violations.push('truncated_word_limit');
    textHe = `${words.slice(0, maxWords).join(' ')}…`;
  }

  const sanitizedPlaybookUpdates = input.card.playbook_updates.map((u) => ({
    field: u.field,
    value: redactHebrewPII(u.value),
    evidence: redactHebrewPII(u.evidence)
  }));

  return {
    card: {
      ...input.card,
      title_he: titleHe.slice(0, 80),
      text_he: textHe.slice(0, 260),
      rationale_he: rationaleHe.slice(0, 300),
      sources: finalSources,
      playbook_updates: sanitizedPlaybookUpdates,
      ungrounded_warning: ungroundedWarning
    },
    violations
  };
}
