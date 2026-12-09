import crypto from 'node:crypto';
import type {
  LLMProvider,
  RetrievedDocInput,
  SessionCueInput,
  SessionPlaybookField,
  SuggestionOutput,
  SuggestionTimings,
  SuggestionType,
  TranscriptEvent
} from '@shicha/shared';
import { CardRanker } from './cardRanker.js';
import { buildSuggestionContext } from './contextBuilder.js';
import { applySuggestionGuardrails } from './guardrails.js';
import { evaluateLiveTrigger, type TriggerDecision } from './triggerEngine.js';
import { TurnDetector } from './turnDetector.js';

export interface OrchestratorCallbacks {
  readonly onSuggestionDelta?: (delta: {
    readonly traceId: string;
    readonly suggestionType: SuggestionType;
    readonly partialTextHe: string;
    readonly isAskAi: boolean;
    readonly requestId?: string;
  }) => void;
  readonly onSuggestion: (result: {
    readonly card: SuggestionOutput;
    readonly isAskAi: boolean;
    readonly requestId?: string;
    readonly timings: SuggestionTimings;
    readonly guardrailViolations: readonly string[];
  }) => void;
}

export interface SuggestionOrchestratorOptions {
  readonly llmProvider: LLMProvider;
  readonly callbacks: OrchestratorCallbacks;
  readonly cues?: readonly SessionCueInput[];
  readonly playbook?: readonly SessionPlaybookField[];
  readonly knowledgeDocs?: readonly RetrievedDocInput[];
  readonly knowledgeRetriever?: (query: string, topK: number) => Promise<RetrievedDocInput[]>;
  readonly forbiddenTerms?: readonly string[];
  readonly orgContextHe?: string;
  readonly minIntervalMs?: number;
  readonly dedupeWindowMs?: number;
  readonly now?: () => number;
}

/**
 * מתזמר מנוע ההצעות בזמן אמת (סעיף 6.4 ב-PRD):
 * [STT tokens] → Turn Detector → Trigger Engine → Context Builder (Hybrid RAG) → Claude (stream) → Guardrails → Card Ranker → Overlay
 * - ביטול מיידי (AbortController) של קריאת Live קודמת כשמגיע טריגר חדש (אין תור)
 * - Instant Cue עוקף LLM ומציג Then say ישירות (< 50ms)
 * - Ask AI עוקף מגבלות קצב (AC-16) ומשתמש ב-modelTier: 'deep'
 * - מדידת TTFT ו-totalMs עם trace_id לכל הצעה (AC-13)
 */
export class SuggestionOrchestrator {
  private readonly llm: LLMProvider;
  private readonly callbacks: OrchestratorCallbacks;
  private readonly turnDetector = new TurnDetector();
  private readonly ranker: CardRanker;
  private readonly knowledgeRetriever?: (query: string, topK: number) => Promise<RetrievedDocInput[]>;
  private readonly forbiddenTerms: readonly string[];
  private readonly orgContextHe?: string;
  private readonly now: () => number;

  private cues: readonly SessionCueInput[];
  private playbook: readonly SessionPlaybookField[];
  private knowledgeDocs: readonly RetrievedDocInput[];
  private callRemainingSeconds?: number;
  private activeLiveAbort: AbortController | null = null;
  private speculativeSegmentsHandled = new Set<string>();

  public constructor(options: SuggestionOrchestratorOptions) {
    this.llm = options.llmProvider;
    this.callbacks = options.callbacks;
    this.cues = options.cues ?? [];
    this.playbook = options.playbook ?? [];
    this.knowledgeDocs = options.knowledgeDocs ?? [];
    this.knowledgeRetriever = options.knowledgeRetriever;
    this.forbiddenTerms = options.forbiddenTerms ?? [];
    this.orgContextHe = options.orgContextHe;
    this.ranker = new CardRanker({
      minIntervalMs: options.minIntervalMs,
      dedupeWindowMs: options.dedupeWindowMs
    });
    this.now = options.now ?? Date.now;
  }

  public updateContext(patch: {
    readonly cues?: readonly SessionCueInput[];
    readonly playbook?: readonly SessionPlaybookField[];
    readonly knowledgeDocs?: readonly RetrievedDocInput[];
    readonly callRemainingSeconds?: number;
  }): void {
    if (patch.cues !== undefined) {
      this.cues = patch.cues;
    }
    if (patch.playbook !== undefined) {
      this.playbook = patch.playbook;
    }
    if (patch.knowledgeDocs !== undefined) {
      this.knowledgeDocs = patch.knowledgeDocs;
    }
    if (patch.callRemainingSeconds !== undefined) {
      this.callRemainingSeconds = patch.callRemainingSeconds;
    }
  }

  public getTalkRatioRepPct(): number {
    return this.turnDetector.getTalkRatioStats(this.now()).repPct;
  }

  public async onTranscriptEvent(event: TranscriptEvent): Promise<SuggestionOutput | null> {
    const turn = this.turnDetector.ingest(event);
    const nowMs = this.now();
    const talkStats = this.turnDetector.getTalkRatioStats(nowMs);

    const decision = evaluateLiveTrigger({
      turn,
      cues: this.cues,
      playbook: this.playbook,
      talkRatioRepPct: talkStats.repPct,
      talkRatioTotalWords: talkStats.totalWords,
      callRemainingSeconds: this.callRemainingSeconds
    });

    if (!decision) {
      return null;
    }

    // הימנעות מהפעלה כפולה על אותו סגמנט חלקי שכבר הופעל ספקולטיבית
    if (decision.speculative) {
      if (this.speculativeSegmentsHandled.has(turn.segmentId)) {
        return null;
      }
      this.speculativeSegmentsHandled.add(turn.segmentId);
    }

    const rateDecision = this.ranker.canEmit({
      kind: decision.kind,
      priority: decision.priority,
      topicKey: decision.topicKey,
      isAskAi: false,
      nowMs
    });
    if (!rateDecision.allowed) {
      return null;
    }

    // מסלול Instant Cue: ללא קריאת LLM כלל! (סעיף 6.4.2 ו-7.2)
    if (decision.kind === 'cue' && decision.matchedCue) {
      return this.emitInstantCue(decision, nowMs, turn.traceId);
    }

    return this.runLiveLlmSuggestion(decision, talkStats.repPct, nowMs);
  }

  /**
   * בקשת Ask AI ידנית (`Ctrl+Shift+Enter` / צ'יפ):
   * עוקפת את כל מגבלות הקצב (AC-16) ואינה מבוטלת ע"י טריגרים חיים.
   */
  public async handleAskAi(input: {
    readonly requestId: string;
    readonly question: string;
  }): Promise<SuggestionOutput> {
    const triggerTsMs = this.now();
    const traceId = `ask_${crypto.randomBytes(5).toString('hex')}`;
    const talkStats = this.turnDetector.getTalkRatioStats(triggerTsMs);
    const ragDocs = this.knowledgeRetriever
      ? await this.knowledgeRetriever(input.question, 5)
      : [];

    const baseReq = buildSuggestionContext({
      traceId,
      triggerKind: 'ask_ai_answer',
      modelTier: 'deep',
      recentTranscript: this.turnDetector.getRecentTranscript(triggerTsMs),
      rollingSummaryHe: this.turnDetector.getRollingSummaryHe(),
      playbookState: this.playbook,
      activeCues: this.cues,
      availableDocs: this.knowledgeDocs,
      talkRatioRepPct: talkStats.repPct,
      userQuestion: input.question,
      orgContextHe: this.orgContextHe,
      forbiddenTerms: this.forbiddenTerms
    });
    const llmReq =
      ragDocs.length > 0
        ? { ...baseReq, retrievedDocs: mergeRetrievedDocs(ragDocs, baseReq.retrievedDocs) }
        : baseReq;

    let firstTokenTsMs: number | null = null;
    const rawCard = this.llm.streamSuggestion
      ? await this.llm.streamSuggestion(llmReq, {
          onFirstToken: (ts) => {
            if (firstTokenTsMs === null) {
              firstTokenTsMs = ts;
            }
          },
          onPartialTextHe: (partialTextHe, suggestionType) => {
            this.callbacks.onSuggestionDelta?.({
              traceId,
              suggestionType,
              partialTextHe,
              isAskAi: true,
              requestId: input.requestId
            });
          }
        })
      : await this.llm.generateSuggestion(llmReq);

    const completedTsMs = this.now();
    const resolvedFirstToken = firstTokenTsMs ?? completedTsMs;

    const guarded = applySuggestionGuardrails({
      card: { ...rawCard, type: rawCard.type === 'none' ? 'ask_ai_answer' : rawCard.type, trace_id: traceId },
      retrievedDocs: llmReq.retrievedDocs,
      forbiddenTerms: this.forbiddenTerms,
      isAskAi: true
    });

    this.callbacks.onSuggestion({
      card: guarded.card,
      isAskAi: true,
      requestId: input.requestId,
      timings: {
        triggerTsMs,
        llmFirstTokenTsMs: resolvedFirstToken,
        completedTsMs,
        ttftMs: Math.max(0, resolvedFirstToken - triggerTsMs),
        totalMs: Math.max(0, completedTsMs - triggerTsMs)
      },
      guardrailViolations: guarded.violations
    });

    return guarded.card;
  }

  public dispose(): void {
    this.activeLiveAbort?.abort();
    this.activeLiveAbort = null;
  }

  private emitInstantCue(
    decision: TriggerDecision,
    triggerTsMs: number,
    baseTraceId: string
  ): SuggestionOutput {
    const cue = decision.matchedCue!;
    const traceId = `cue_${baseTraceId}_${crypto.randomBytes(3).toString('hex')}`;
    const rawCard: SuggestionOutput = {
      type: 'cue',
      title_he: `שליף מיידי: ${cue.tag}`,
      text_he: cue.thenSay,
      rationale_he: cue.when,
      sources: [{ doc_id: cue.id, title: `Instant Cue · ${cue.tag}` }],
      playbook_updates: [],
      confidence: 1,
      ungrounded_warning: false,
      trace_id: traceId
    };

    const guarded = applySuggestionGuardrails({
      card: rawCard,
      retrievedDocs: [],
      forbiddenTerms: this.forbiddenTerms,
      isAskAi: false
    });

    const completedTsMs = this.now();
    this.ranker.recordEmitted({
      kind: 'cue',
      priority: decision.priority,
      topicKey: decision.topicKey,
      isAskAi: false,
      nowMs: completedTsMs
    });

    this.callbacks.onSuggestion({
      card: guarded.card,
      isAskAi: false,
      timings: {
        triggerTsMs,
        llmFirstTokenTsMs: completedTsMs,
        completedTsMs,
        ttftMs: Math.max(0, completedTsMs - triggerTsMs),
        totalMs: Math.max(0, completedTsMs - triggerTsMs)
      },
      guardrailViolations: guarded.violations
    });

    return guarded.card;
  }

  private async runLiveLlmSuggestion(
    decision: TriggerDecision,
    talkRatioRepPct: number,
    triggerTsMs: number
  ): Promise<SuggestionOutput | null> {
    // סעיף 6.4.6: ביטול מיידי של קריאה קודמת כשמגיע טריגר חדש; אין תור
    if (this.activeLiveAbort) {
      this.activeLiveAbort.abort();
    }
    const abortController = new AbortController();
    this.activeLiveAbort = abortController;

    const traceId = `sug_${crypto.randomBytes(5).toString('hex')}`;
    const recentTranscript = this.turnDetector.getRecentTranscript(triggerTsMs);
    const lastCustomerText = [...recentTranscript]
      .reverse()
      .find((t) => t.channel === 'customer')?.text;
    const ragDocs =
      this.knowledgeRetriever && lastCustomerText
        ? await this.knowledgeRetriever(lastCustomerText, 5)
        : [];

    if (abortController.signal.aborted) {
      return null;
    }

    const baseReq = buildSuggestionContext({
      traceId,
      triggerKind: decision.kind,
      modelTier: 'live',
      recentTranscript,
      rollingSummaryHe: this.turnDetector.getRollingSummaryHe(),
      playbookState: this.playbook,
      activeCues: this.cues,
      availableDocs: this.knowledgeDocs,
      talkRatioRepPct,
      orgContextHe: this.orgContextHe,
      forbiddenTerms: this.forbiddenTerms
    });
    const llmReq =
      ragDocs.length > 0
        ? { ...baseReq, retrievedDocs: mergeRetrievedDocs(ragDocs, baseReq.retrievedDocs) }
        : baseReq;

    let firstTokenTsMs: number | null = null;
    try {
      const rawCard = this.llm.streamSuggestion
        ? await this.llm.streamSuggestion(llmReq, {
            signal: abortController.signal,
            onFirstToken: (ts) => {
              if (firstTokenTsMs === null) {
                firstTokenTsMs = ts;
              }
            },
            onPartialTextHe: (partialTextHe, suggestionType) => {
              if (!abortController.signal.aborted) {
                this.callbacks.onSuggestionDelta?.({
                  traceId,
                  suggestionType,
                  partialTextHe,
                  isAskAi: false
                });
              }
            }
          })
        : await this.llm.generateSuggestion(llmReq);

      if (abortController.signal.aborted || rawCard.type === 'none') {
        return null;
      }

      const guarded = applySuggestionGuardrails({
        card: { ...rawCard, trace_id: traceId },
        retrievedDocs: llmReq.retrievedDocs,
        forbiddenTerms: this.forbiddenTerms,
        isAskAi: false
      });

      if (guarded.card.type === 'none') {
        return null;
      }

      const completedTsMs = this.now();
      const resolvedFirstToken = firstTokenTsMs ?? completedTsMs;

      this.ranker.recordEmitted({
        kind: guarded.card.type,
        priority: decision.priority,
        topicKey: decision.topicKey,
        isAskAi: false,
        nowMs: completedTsMs
      });

      this.callbacks.onSuggestion({
        card: guarded.card,
        isAskAi: false,
        timings: {
          triggerTsMs,
          llmFirstTokenTsMs: resolvedFirstToken,
          completedTsMs,
          ttftMs: Math.max(0, resolvedFirstToken - triggerTsMs),
          totalMs: Math.max(0, completedTsMs - triggerTsMs)
        },
        guardrailViolations: guarded.violations
      });

      return guarded.card;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return null;
      }
      throw err;
    } finally {
      if (this.activeLiveAbort === abortController) {
        this.activeLiveAbort = null;
      }
    }
  }
}

function mergeRetrievedDocs(
  primary: readonly RetrievedDocInput[],
  secondary: readonly RetrievedDocInput[]
): RetrievedDocInput[] {
  const seen = new Set<string>();
  const out: RetrievedDocInput[] = [];
  for (const d of [...primary, ...secondary]) {
    const key = `${d.docId}:${d.page ?? 0}:${d.snippet.slice(0, 32)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(d);
    }
    if (out.length >= 5) {
      break;
    }
  }
  return out;
}
