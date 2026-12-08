import type { SuggestionType } from '@shicha/shared';

/**
 * פרומפט המערכת של עוזר המכירות (סעיף 6.4.4 ב-PRD):
 * כתוב באנגלית לביצועים מיטביים ונשלח עם cache_control: ephemeral (Prompt Caching),
 * בעוד הפלט בעברית מדוברת טבעית וקצרה (עד 25 מילים לכרטיס חי).
 */
export const COPILOT_SYSTEM_PROMPT = [
  'You are a real-time sales copilot for an Israeli sales rep.',
  'You see a live Hebrew transcript (speakers: REP and CUSTOMER), the playbook state, active cues, and retrieved company material.',
  'Return ONE short suggestion the rep can say or ask next, in natural spoken Hebrew (2nd person to the rep, max 25 words for live cards).',
  'Never invent facts about price, terms, discounts, SLA, product capabilities, or legal commitments: if the retrieved company material does not cover it, set ungrounded_warning=true, title_he="לא מופיע בחומר — אמת לפני התחייבות", and suggest a short clarifying question instead.',
  'When using company material, cite ONLY exact doc_id values present in the provided retrieved_docs.',
  'If there is nothing valuable to say right now, return {"type":"none","title_he":"","text_he":"","rationale_he":"","sources":[],"playbook_updates":[],"confidence":0,"ungrounded_warning":false}.',
  'Output valid JSON only, strictly matching the provided JSON schema.'
].join(' ');

/**
 * סכמת JSON תואמת מגבלות Anthropic Structured Outputs (`output_config.format`):
 * - `additionalProperties: false` בכל אובייקט
 * - ללא `minLength`/`maxLength`/`minimum`/`maximum` (נאכף בצד שלנו ב-Zod + Guardrails)
 * - סדר השדות ב-`required`: `type`, `title_he`, `text_he` ראשונים כדי ש-`text_he` יוזרם
 *   מיד עם תחילת התגובה (סעיף 7.1 ב-PRD — Streaming Render).
 */
export const SUGGESTION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      enum: [
        'objection',
        'buying_signal',
        'question_to_ask',
        'doc_answer',
        'listen_more',
        'playbook_gap',
        'cue',
        'ask_ai_answer',
        'none'
      ]
    },
    title_he: { type: 'string' },
    text_he: { type: 'string' },
    rationale_he: { type: 'string' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          doc_id: { type: 'string' },
          title: { type: 'string' },
          page: { type: ['integer', 'null'] }
        },
        required: ['doc_id', 'title', 'page'],
        additionalProperties: false
      }
    },
    playbook_updates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string' },
          value: { type: 'string' },
          evidence: { type: 'string' }
        },
        required: ['field', 'value', 'evidence'],
        additionalProperties: false
      }
    },
    confidence: { type: 'number' },
    ungrounded_warning: { type: 'boolean' }
  },
  required: [
    'type',
    'title_he',
    'text_he',
    'rationale_he',
    'sources',
    'playbook_updates',
    'confidence',
    'ungrounded_warning'
  ],
  additionalProperties: false
} as const;

const VALID_TYPES = new Set<SuggestionType>([
  'objection',
  'buying_signal',
  'question_to_ask',
  'doc_answer',
  'listen_more',
  'playbook_gap',
  'cue',
  'ask_ai_answer',
  'none'
]);

/**
 * חילוץ חלקי בזמן אמת של `type` ו-`text_he` מתוך JSON שזורם תו-אחר-תו מ-Claude SSE,
 * כדי להציג לנציג את המשפט הראשון כבר באמצע הזרימה (סעיף 7.1, AC-13).
 */
export function extractPartialSuggestionFromJsonStream(rawJsonSoFar: string): {
  readonly type: SuggestionType | null;
  readonly textHe: string | null;
} {
  let detectedType: SuggestionType | null = null;
  const typeMatch = /"type"\s*:\s*"([a-z_]+)"/i.exec(rawJsonSoFar);
  if (typeMatch?.[1]) {
    const lower = typeMatch[1].toLowerCase() as SuggestionType;
    if (VALID_TYPES.has(lower)) {
      detectedType = lower;
    }
  }

  const keyIdx = rawJsonSoFar.indexOf('"text_he"');
  if (keyIdx < 0) {
    return { type: detectedType, textHe: null };
  }
  const colonIdx = rawJsonSoFar.indexOf(':', keyIdx + 9);
  if (colonIdx < 0) {
    return { type: detectedType, textHe: null };
  }
  const quoteStart = rawJsonSoFar.indexOf('"', colonIdx + 1);
  if (quoteStart < 0) {
    return { type: detectedType, textHe: null };
  }

  let out = '';
  let escaped = false;
  for (let i = quoteStart + 1; i < rawJsonSoFar.length; i++) {
    const ch = rawJsonSoFar[i]!;
    if (escaped) {
      if (ch === 'n') out += '\n';
      else if (ch === 't') out += '\t';
      else if (ch === '"' || ch === '\\' || ch === '/') out += ch;
      else if (ch === 'u' && i + 4 < rawJsonSoFar.length) {
        const hex = rawJsonSoFar.slice(i + 1, i + 5);
        const code = Number.parseInt(hex, 16);
        if (!Number.isNaN(code)) {
          out += String.fromCharCode(code);
          i += 4;
        }
      }
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      break;
    }
    out += ch;
  }

  return {
    type: detectedType,
    textHe: out.length > 0 ? out : null
  };
}
