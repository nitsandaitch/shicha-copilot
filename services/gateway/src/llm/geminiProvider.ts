import {
  redactHebrewPII,
  SuggestionOutputSchema,
  type LiveLLMRequest,
  type LLMProvider,
  type LLMStreamCallbacks,
  type SuggestionOutput,
  type SuggestionType
} from '@shicha/shared';
import { buildUserPromptPayload } from './claudeProvider.js';
import {
  COPILOT_SYSTEM_PROMPT,
  extractPartialSuggestionFromJsonStream
} from './claudeSchema.js';

export interface GeminiProviderOptions {
  readonly apiKey: string;
  readonly liveModel: string;
  readonly deepModel: string;
  readonly baseUrl?: string;
  readonly maxTokensLive?: number;
  readonly maxTokensDeep?: number;
  readonly now?: () => number;
}

interface RawGeminiSuggestion {
  type?: string;
  title_he?: string;
  text_he?: string;
  rationale_he?: string;
  sources?: { doc_id: string; title: string; page: number | null }[];
  playbook_updates?: { field: string; value: string; evidence: string }[];
  confidence?: number;
  ungrounded_warning?: boolean;
}

interface GeminiStreamChunk {
  candidates?: {
    content?: {
      parts?: {
        text?: string;
        thought?: boolean;
      }[];
    };
    finishReason?: string;
  }[];
}

/**
 * סכמת OpenAPI 3.0 תואמת Gemini `generationConfig.responseSchema`:
 * - משתמשת ב-`nullable: true` (במקום union array) וללא `additionalProperties`
 * - שומרת על `propertyOrdering` עם `type`, `title_he`, `text_he` ראשונים להזרמה מיידית לחלון הצף
 */
export const GEMINI_SUGGESTION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    type: {
      type: 'STRING',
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
    title_he: { type: 'STRING' },
    text_he: { type: 'STRING' },
    rationale_he: { type: 'STRING' },
    sources: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          doc_id: { type: 'STRING' },
          title: { type: 'STRING' },
          page: { type: 'INTEGER', nullable: true }
        },
        required: ['doc_id', 'title', 'page']
      }
    },
    playbook_updates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          field: { type: 'STRING' },
          value: { type: 'STRING' },
          evidence: { type: 'STRING' }
        },
        required: ['field', 'value', 'evidence']
      }
    },
    confidence: { type: 'NUMBER' },
    ungrounded_warning: { type: 'BOOLEAN' }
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
  propertyOrdering: [
    'type',
    'title_he',
    'text_he',
    'rationale_he',
    'sources',
    'playbook_updates',
    'confidence',
    'ungrounded_warning'
  ]
} as const;

/**
 * ספק LLM מבוסס Google Gemini REST API בסטרימינג SSE (`streamGenerateContent?alt=sse`):
 * - אימות בכותרת `x-goog-api-key` (לעולם לא ב-URL query string)
 * - Structured JSON Output דרך `responseMimeType: application/json` + `responseSchema`
 * - `thinkingBudget: 0` במודל `gemini-2.5-*` במסלול החי לחביון מינימלי (< 300ms TTFT)
 * - סינון PII עברי מלא על התמלול לפני שליחה ל-Google
 */
export class GeminiLLMProvider implements LLMProvider {
  public readonly name = 'google-gemini';
  private readonly opts: GeminiProviderOptions;

  public constructor(options: GeminiProviderOptions) {
    if (!options.apiKey) {
      throw new Error('GEMINI_API_KEY חסר — לא ניתן להפעיל את GeminiLLMProvider');
    }
    this.opts = options;
  }

  public async generateSuggestion(request: LiveLLMRequest): Promise<SuggestionOutput> {
    return this.streamSuggestion(request);
  }

  public async streamSuggestion(
    request: LiveLLMRequest,
    callbacks?: LLMStreamCallbacks
  ): Promise<SuggestionOutput> {
    const now = this.opts.now ?? Date.now;
    const isDeep = request.modelTier === 'deep' || Boolean(request.userQuestion);
    const model = isDeep ? this.opts.deepModel : this.opts.liveModel;
    const maxOutputTokens = isDeep
      ? (this.opts.maxTokensDeep ?? 1024)
      : (this.opts.maxTokensLive ?? 600);

    const systemText = request.orgContextHe
      ? `${COPILOT_SYSTEM_PROMPT}\n\nOrganization context:\n${redactHebrewPII(request.orgContextHe)}`
      : COPILOT_SYSTEM_PROMPT;

    const userContent = buildUserPromptPayload(request);
    const baseUrl = (
      this.opts.baseUrl ?? 'https://generativelanguage.googleapis.com'
    ).replace(/\/$/, '');

    const generationConfig: Record<string, unknown> = {
      temperature: 0.2,
      maxOutputTokens,
      responseMimeType: 'application/json',
      responseSchema: GEMINI_SUGGESTION_RESPONSE_SCHEMA
    };

    if (model.startsWith('gemini-2.5-') && !isDeep) {
      generationConfig['thinkingConfig'] = { thinkingBudget: 0 };
    }

    const res = await fetch(
      `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.opts.apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemText }]
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userContent }]
            }
          ],
          generationConfig
        }),
        signal: callbacks?.signal
      }
    );

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Gemini API failed (HTTP ${res.status}): ${errBody.slice(0, 200)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let jsonAccum = '';
    let firstTokenFired = false;
    let lastEmittedPartial = '';
    let finishReason = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        sseBuffer += decoder.decode(value, { stream: true });

        let nlIdx = sseBuffer.indexOf('\n');
        while (nlIdx >= 0) {
          const line = sseBuffer.slice(0, nlIdx).trim();
          sseBuffer = sseBuffer.slice(nlIdx + 1);
          nlIdx = sseBuffer.indexOf('\n');

          if (!line.startsWith('data:')) {
            continue;
          }
          const payloadStr = line.slice(5).trim();
          if (!payloadStr || payloadStr === '[DONE]') {
            continue;
          }

          let chunk: GeminiStreamChunk;
          try {
            chunk = JSON.parse(payloadStr) as GeminiStreamChunk;
          } catch {
            continue;
          }

          const candidate = chunk.candidates?.[0];
          if (!candidate) {
            continue;
          }
          if (candidate.finishReason) {
            finishReason = candidate.finishReason;
          }

          const parts = candidate.content?.parts ?? [];
          for (const part of parts) {
            if (part.thought || typeof part.text !== 'string' || part.text.length === 0) {
              continue;
            }
            if (!firstTokenFired) {
              firstTokenFired = true;
              callbacks?.onFirstToken?.(now());
            }
            jsonAccum += part.text;

            const partial = extractPartialSuggestionFromJsonStream(jsonAccum);
            if (
              partial.textHe &&
              partial.textHe !== lastEmittedPartial &&
              partial.type !== 'none'
            ) {
              lastEmittedPartial = partial.textHe;
              callbacks?.onPartialTextHe?.(
                partial.textHe,
                (partial.type ?? request.triggerKind ?? 'question_to_ask') as SuggestionType
              );
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (
      finishReason === 'SAFETY' ||
      finishReason === 'RECITATION' ||
      finishReason === 'PROHIBITED_CONTENT' ||
      !jsonAccum.trim()
    ) {
      return emptyNoneSuggestion(request.traceId);
    }

    const cleanedJson = stripMarkdownCodeFences(jsonAccum);
    const parsedRaw = JSON.parse(cleanedJson) as RawGeminiSuggestion;
    const normalized = {
      type: (parsedRaw.type ?? 'none').toLowerCase(),
      title_he: parsedRaw.title_he ?? '',
      text_he: parsedRaw.text_he ?? '',
      rationale_he: parsedRaw.rationale_he ?? '',
      sources: (parsedRaw.sources ?? []).map((s) => ({
        doc_id: s.doc_id,
        title: s.title,
        ...(typeof s.page === 'number' && s.page > 0 ? { page: s.page } : {})
      })),
      playbook_updates: parsedRaw.playbook_updates ?? [],
      confidence: Math.min(1, Math.max(0, Number(parsedRaw.confidence ?? 0.5))),
      ungrounded_warning: Boolean(parsedRaw.ungrounded_warning),
      trace_id: request.traceId
    };

    return SuggestionOutputSchema.parse(normalized);
  }
}

function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

function emptyNoneSuggestion(traceId: string): SuggestionOutput {
  return {
    type: 'none',
    title_he: '',
    text_he: '',
    rationale_he: '',
    sources: [],
    playbook_updates: [],
    confidence: 0,
    ungrounded_warning: false,
    trace_id: traceId
  };
}
