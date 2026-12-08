import {
  redactHebrewPII,
  SuggestionOutputSchema,
  type LiveLLMRequest,
  type LLMProvider,
  type LLMStreamCallbacks,
  type SuggestionOutput,
  type SuggestionType
} from '@shicha/shared';
import {
  COPILOT_SYSTEM_PROMPT,
  extractPartialSuggestionFromJsonStream,
  SUGGESTION_JSON_SCHEMA
} from './claudeSchema.js';

export interface ClaudeProviderOptions {
  readonly apiKey: string;
  readonly liveModel: string;
  readonly deepModel: string;
  readonly baseUrl?: string;
  readonly apiVersion?: string;
  readonly maxTokensLive?: number;
  readonly maxTokensDeep?: number;
  readonly now?: () => number;
}

interface RawClaudeSuggestion {
  type?: string;
  title_he?: string;
  text_he?: string;
  rationale_he?: string;
  sources?: { doc_id: string; title: string; page: number | null }[];
  playbook_updates?: { field: string; value: string; evidence: string }[];
  confidence?: number;
  ungrounded_warning?: boolean;
}

/**
 * ספק ה-LLM הראשי — Anthropic Claude Messages API בסטרימינג SSE עם Structured Outputs
 * (`output_config.format`) ו-Prompt Caching (`cache_control: ephemeral`) — מאומת מול תיעוד רשמי (V-10):
 * - דגמים מוגדרים אך ורק דרך env (`LLM_LIVE_MODEL` ל-Haiku מהיר, `LLM_DEEP_MODEL` ל-Sonnet מעמיק)
 * - הזרמת `text_he` חלקית ללקוח תוך כדי קבלת JSON
 * - תמיכה בביטול מיידי (`AbortSignal`) כשמגיע טריגר חדש
 * - סינון PII מלא על התמלול לפני שליחה ל-Anthropic (סעיף 6.4.6)
 */
export class ClaudeLLMProvider implements LLMProvider {
  public readonly name = 'anthropic-claude';
  private readonly opts: ClaudeProviderOptions;

  public constructor(options: ClaudeProviderOptions) {
    if (!options.apiKey) {
      throw new Error('ANTHROPIC_API_KEY חסר — לא ניתן להפעיל את ClaudeLLMProvider');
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
    const maxTokens = isDeep
      ? (this.opts.maxTokensDeep ?? 450)
      : (this.opts.maxTokensLive ?? 240);

    const systemBlocks = [
      {
        type: 'text',
        text: request.orgContextHe
          ? `${COPILOT_SYSTEM_PROMPT}\n\nOrganization context:\n${redactHebrewPII(request.orgContextHe)}`
          : COPILOT_SYSTEM_PROMPT,
        cache_control: { type: 'ephemeral' }
      }
    ];

    const userContent = buildUserPromptPayload(request);
    const baseUrl = (this.opts.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '');

    const res = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.opts.apiKey,
        'anthropic-version': this.opts.apiVersion ?? '2023-06-01'
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        stream: true,
        system: systemBlocks,
        messages: [{ role: 'user', content: userContent }],
        output_config: {
          format: {
            type: 'json_schema',
            schema: SUGGESTION_JSON_SCHEMA
          }
        }
      }),
      signal: callbacks?.signal
    });

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Anthropic Messages API failed (HTTP ${res.status}): ${errBody.slice(0, 200)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let jsonAccum = '';
    let firstTokenFired = false;
    let lastEmittedPartial = '';
    let stopReason = '';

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

          let evt: {
            type?: string;
            delta?: { type?: string; text?: string; stop_reason?: string };
          };
          try {
            evt = JSON.parse(payloadStr) as typeof evt;
          } catch {
            continue;
          }

          if (evt.type === 'message_delta' && evt.delta?.stop_reason) {
            stopReason = evt.delta.stop_reason;
          }

          if (
            evt.type === 'content_block_delta' &&
            evt.delta?.type === 'text_delta' &&
            typeof evt.delta.text === 'string'
          ) {
            if (!firstTokenFired) {
              firstTokenFired = true;
              callbacks?.onFirstToken?.(now());
            }
            jsonAccum += evt.delta.text;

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

    if (stopReason === 'refusal' || !jsonAccum.trim()) {
      return emptyNoneSuggestion(request.traceId);
    }

    const parsedRaw = JSON.parse(jsonAccum) as RawClaudeSuggestion;
    // ניקוי case-insensitive ל-enum (כמתועד ב-Anthropic Structured Outputs V-10) ו-page null→undefined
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

export function buildUserPromptPayload(request: LiveLLMRequest): string {
  const sanitizedTranscript = request.recentTranscript.map((ev) => ({
    speaker: ev.channel === 'rep' ? 'REP' : 'CUSTOMER',
    text: redactHebrewPII(ev.text),
    final: ev.isFinal
  }));

  const payload = {
    trigger: request.triggerKind ?? (request.userQuestion ? 'ask_ai_answer' : 'question_to_ask'),
    user_question: request.userQuestion ? redactHebrewPII(request.userQuestion) : undefined,
    rolling_summary_he: request.rollingSummaryHe
      ? redactHebrewPII(request.rollingSummaryHe)
      : undefined,
    talk_ratio_rep_pct: request.talkRatioRepPct,
    playbook: request.playbookState?.map((f) => ({
      field: f.key,
      label: f.labelHe,
      filled: f.filled,
      value: f.value
    })),
    retrieved_docs: request.retrievedDocs.map((d) => ({
      doc_id: d.docId,
      title: d.title,
      page: d.page ?? null,
      snippet: redactHebrewPII(d.snippet)
    })),
    forbidden_terms: request.forbiddenTerms ?? [],
    recent_transcript: sanitizedTranscript
  };

  return JSON.stringify(payload);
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
