import crypto from 'node:crypto';
import type WebSocket from 'ws';
import {
  ClientControlMessageSchema,
  computePcm16Rms,
  decodeAudioFrame,
  redactHebrewPII,
  SpeechOnsetLatencyTracker,
  type LLMProvider,
  type ServerMessage,
  type SpeakerChannel,
  type STTProvider,
  type STTStream,
  type TranscriptEvent
} from '@shicha/shared';
import { PostCallJobQueue } from '@shicha/worker';
import type { AuthClaims } from './auth.js';
import { StreamingMockLLMProvider } from './llm/mockLlmProvider.js';
import { SuggestionOrchestrator } from './orchestrator/orchestrator.js';
import { LivePlaybookTracker } from './orchestrator/playbookTracker.js';
import type { KnowledgeBaseService } from './rag/knowledgeService.js';
import { FailoverSTTProvider, type FailoverEvent } from './stt/failoverProvider.js';

export interface LiveSessionOptions {
  readonly socket: WebSocket;
  readonly claims: AuthClaims;
  readonly primaryStt: STTProvider;
  readonly fallbackStt: STTProvider | null;
  readonly llmProvider?: LLMProvider;
  readonly knowledgeService?: KnowledgeBaseService;
  readonly postCallQueue?: PostCallJobQueue;
  readonly defaultKeyterms: readonly string[];
  readonly forbiddenTerms?: readonly string[];
  readonly onClosed?: (stats: { readonly sessionId: string | null; readonly samples: number }) => void;
  readonly now?: () => number;
}

/**
 * מנהל סשן WebSocket חי אחד של נציג (שלבים 3–6):
 * - פותח שני זרמי STT מקבילים (ערוץ 'rep' = מיקרופון / "אני", ערוץ 'customer' = מערכת / "לקוח")
 * - מריץ Failover אוטומטי מ-Soniox ל-Deepgram (או Mock) בלי לאבד מילים
 * - מפעיל את SuggestionOrchestrator עם שליפת RAG היברידית מבודדת-דייר (`claims.tid`)
 * - ממלא אוטומטית פלייבוק BANT/מותאם בזמן אמת ומשדר `playbook.update`
 * - מייצר בסיום שיחה `call.wrapup` מלא (סיכום, משימות, משוב 0–10, טיוטות מייל/WhatsApp)
 * - מסנן PII עברי ולעולם אינו כותב אודיו לדיסק (AC-27)
 */
export class LiveGatewaySession {
  private readonly socket: WebSocket;
  private readonly claims: AuthClaims;
  private readonly primaryStt: STTProvider;
  private readonly fallbackStt: STTProvider | null;
  private readonly llmProvider: LLMProvider;
  private readonly postCallQueue: PostCallJobQueue;
  private readonly defaultKeyterms: readonly string[];
  private readonly onClosed?: (stats: { readonly sessionId: string | null; readonly samples: number }) => void;
  private readonly now: () => number;
  private readonly latencyTracker = new SpeechOnsetLatencyTracker();
  private readonly playbookTracker = new LivePlaybookTracker();
  private readonly finalTranscriptLog: TranscriptEvent[] = [];
  private readonly orchestrator: SuggestionOrchestrator;

  private sessionId: string | null = null;
  private sessionTraceId: string | null = null;
  private streams: Partial<Record<SpeakerChannel, STTStream>> = {};
  private starting = false;
  private closed = false;

  public constructor(options: LiveSessionOptions) {
    this.socket = options.socket;
    this.claims = options.claims;
    this.primaryStt = options.primaryStt;
    this.fallbackStt = options.fallbackStt;
    this.llmProvider = options.llmProvider ?? new StreamingMockLLMProvider();
    this.postCallQueue = options.postCallQueue ?? new PostCallJobQueue();
    this.defaultKeyterms = options.defaultKeyterms;
    this.onClosed = options.onClosed;
    this.now = options.now ?? Date.now;

    const knowledgeService = options.knowledgeService;
    this.orchestrator = new SuggestionOrchestrator({
      llmProvider: this.llmProvider,
      playbook: this.playbookTracker.getSessionFields(),
      forbiddenTerms: options.forbiddenTerms,
      ...(knowledgeService
        ? {
            knowledgeRetriever: (query: string, topK: number) =>
              knowledgeService.retrieveForOrchestrator(this.claims.tid, query, topK)
          }
        : {}),
      now: this.now,
      callbacks: {
        onSuggestionDelta: (delta) => {
          if (this.closed) {
            return;
          }
          this.send({
            type: 'suggestion.delta',
            traceId: delta.traceId,
            suggestionType: delta.suggestionType,
            partialTextHe: delta.partialTextHe,
            isAskAi: delta.isAskAi,
            ...(delta.requestId ? { requestId: delta.requestId } : {})
          });
        },
        onSuggestion: ({ card, isAskAi, requestId, timings }) => {
          if (this.closed) {
            return;
          }
          if (card.playbook_updates.length > 0) {
            const applied = this.playbookTracker.applyExplicitUpdates(card.playbook_updates);
            if (applied.length > 0) {
              this.orchestrator.updateContext({ playbook: this.playbookTracker.getSessionFields() });
              this.send({
                type: 'playbook.update',
                updates: applied,
                coveragePct: this.playbookTracker.getCoveragePct()
              });
            }
          }
          this.send({
            type: 'suggestion',
            card,
            isAskAi,
            ...(requestId ? { requestId } : {}),
            timings
          });
        }
      }
    });

    this.socket.on('message', (raw, isBinary) => {
      void this.handleMessage(raw, isBinary);
    });
    this.socket.on('close', () => {
      void this.cleanup();
    });
    this.socket.on('error', () => {
      void this.cleanup();
    });
  }

  public getLatencySummary() {
    return this.latencyTracker.summary();
  }

  private send(msg: ServerMessage): void {
    if (this.socket.readyState === this.socket.OPEN) {
      this.socket.send(JSON.stringify(msg));
    }
  }

  private async handleMessage(raw: WebSocket.RawData, isBinary: boolean): Promise<void> {
    if (this.closed) {
      return;
    }

    if (isBinary) {
      this.handleBinaryAudio(raw);
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString());
    } catch {
      this.send({
        type: 'error',
        code: 'INVALID_JSON',
        messageHe: 'הודעת בקרה אינה JSON תקין',
        fatal: false
      });
      return;
    }

    const parsed = ClientControlMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.send({
        type: 'error',
        code: 'INVALID_CONTROL_MESSAGE',
        messageHe: 'הודעת בקרה נדחתה באימות סכמה (Zod)',
        fatal: false
      });
      return;
    }

    const msg = parsed.data;
    switch (msg.type) {
      case 'ping':
        this.send({ type: 'pong', id: msg.id });
        break;

      case 'session.start':
        await this.startSession(msg.sessionId, msg.language, msg.keyterms);
        break;

      case 'session.context':
        this.orchestrator.updateContext({
          cues: msg.cues,
          playbook: msg.playbook,
          knowledgeDocs: msg.knowledgeDocs,
          callRemainingSeconds: msg.callRemainingSeconds
        });
        break;

      case 'ai.ask':
        void this.orchestrator
          .handleAskAi({ requestId: msg.requestId, question: msg.question })
          .catch((err: unknown) => {
            this.send({
              type: 'error',
              code: 'ASK_AI_FAILED',
              messageHe: `תקלה בעיבוד שאלת AI: ${err instanceof Error ? err.message : 'שגיאה'}`,
              fatal: false
            });
          });
        break;

      case 'session.stop':
        await this.stopSession(true);
        break;
    }
  }

  private handleBinaryAudio(raw: WebSocket.RawData): void {
    if (!this.sessionId) {
      return;
    }
    const bytes = Buffer.isBuffer(raw)
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      : Array.isArray(raw)
        ? new Uint8Array(Buffer.concat(raw))
        : new Uint8Array(raw);

    let frame;
    try {
      frame = decodeAudioFrame(bytes);
    } catch (err) {
      this.send({
        type: 'error',
        code: 'INVALID_AUDIO_FRAME',
        messageHe: `מסגרת שמע לא תקינה: ${err instanceof Error ? err.message : 'שגיאה'}`,
        fatal: false
      });
      return;
    }

    const rms = computePcm16Rms(frame.pcm16);
    this.latencyTracker.onAudioFrame(frame.channel, rms, this.now());

    const stream = this.streams[frame.channel];
    if (stream) {
      stream.sendPcm16(frame.pcm16);
    }
  }

  private async startSession(
    sessionId: string,
    language: 'he' | 'en' | 'auto',
    sessionKeyterms: readonly string[]
  ): Promise<void> {
    if (this.sessionId || this.starting) {
      this.send({
        type: 'error',
        code: 'SESSION_ALREADY_ACTIVE',
        messageHe: 'קיימת כבר שיחה פעילה על חיבור זה',
        fatal: false
      });
      return;
    }

    this.starting = true;
    const mergedKeyterms = Array.from(
      new Set([...this.defaultKeyterms, ...sessionKeyterms].map((t) => t.trim()).filter(Boolean))
    ).slice(0, 200);

    const traceId = `tr_${this.claims.tid}_${crypto.randomBytes(6).toString('hex')}`;
    const failoverProvider = new FailoverSTTProvider(
      this.primaryStt,
      this.fallbackStt,
      (ev: FailoverEvent) => {
        this.send({
          type: 'stt.failover',
          channel: ev.channel,
          from: ev.from,
          to: ev.to,
          reasonHe: `מעבר אוטומטי לספק גיבוי (${ev.to}) בעקבות תקלה ב-${ev.from}`
        });
      }
    );

    const onTranscript = (event: TranscriptEvent): void => {
      if (this.closed) {
        return;
      }
      const onsetLatency = this.latencyTracker.onTranscriptText(event.channel, this.now());
      const sanitizedEvent: TranscriptEvent = {
        ...event,
        text: redactHebrewPII(event.text),
        traceId: event.traceId || `${traceId}:${event.channel}`
      };
      this.send({
        type: 'transcript',
        event: sanitizedEvent,
        ...(onsetLatency !== undefined ? { gatewayOnsetLatencyMs: onsetLatency } : {})
      });

      if (sanitizedEvent.isFinal) {
        this.finalTranscriptLog.push(sanitizedEvent);
        const pbUpdates = this.playbookTracker.ingestTurn(sanitizedEvent);
        if (pbUpdates.length > 0) {
          this.orchestrator.updateContext({ playbook: this.playbookTracker.getSessionFields() });
          this.send({
            type: 'playbook.update',
            updates: pbUpdates,
            coveragePct: this.playbookTracker.getCoveragePct()
          });
        }
      }

      // הזנת האירוע למתזמר ההצעות בזמן אמת (שלב 4)
      void this.orchestrator.onTranscriptEvent(sanitizedEvent).catch((err: unknown) => {
        if (!this.closed) {
          this.send({
            type: 'error',
            code: 'SUGGESTION_ENGINE_ERROR',
            messageHe: `תקלה במנוע ההצעות: ${err instanceof Error ? err.message : 'שגיאה'}`,
            fatal: false
          });
        }
      });
    };

    const onChannelError = (channel: SpeakerChannel) => (err: Error): void => {
      this.send({
        type: 'error',
        code: 'STT_STREAM_ERROR',
        messageHe: `תקלת תמלול בערוץ ${channel === 'customer' ? 'לקוח' : 'אני'}: ${err.message}`,
        fatal: false
      });
    };

    try {
      const [repStream, customerStream] = await Promise.all([
        failoverProvider.startStream({
          sessionId,
          channel: 'rep',
          language,
          sampleRateHz: 16000,
          keyterms: mergedKeyterms,
          onTranscript,
          onError: onChannelError('rep')
        }),
        failoverProvider.startStream({
          sessionId,
          channel: 'customer',
          language,
          sampleRateHz: 16000,
          keyterms: mergedKeyterms,
          onTranscript,
          onError: onChannelError('customer')
        })
      ]);

      if (this.closed) {
        await Promise.allSettled([repStream.close(), customerStream.close()]);
        return;
      }

      this.streams = { rep: repStream, customer: customerStream };
      this.sessionId = sessionId;
      this.sessionTraceId = traceId;
      this.starting = false;

      this.send({
        type: 'session.ready',
        sessionId,
        traceId: this.sessionTraceId,
        sttProvider: failoverProvider.name,
        llmProvider: this.llmProvider.name
      });
    } catch (err) {
      this.starting = false;
      this.send({
        type: 'error',
        code: 'STT_START_FAILED',
        messageHe: `לא ניתן לפתוח חיבור תמלול: ${err instanceof Error ? err.message : 'שגיאה לא ידועה'}`,
        fatal: true
      });
    }
  }

  private async stopSession(notifyClient: boolean): Promise<void> {
    const activeId = this.sessionId;
    const toClose = Object.values(this.streams).filter((s): s is STTStream => Boolean(s));
    this.streams = {};
    this.sessionId = null;
    this.orchestrator.dispose();
    await Promise.allSettled(toClose.map((s) => s.close()));
    if (notifyClient && activeId) {
      if (this.finalTranscriptLog.length > 0) {
        try {
          const wrapUp = await this.postCallQueue.enqueueAndRun({
            callId: activeId,
            tenantId: this.claims.tid,
            repName: this.claims.sub,
            transcript: this.finalTranscriptLog,
            playbookSummary: this.playbookTracker.getWrapUpSummary()
          });
          this.send({ type: 'call.wrapup', wrapUp });
        } catch {
          // אי-כשל בסגירת סשן גם אם תור ה-Wrap-up נכשל
        }
      }
      this.send({
        type: 'session.ended',
        sessionId: activeId,
        latency: this.latencyTracker.summary()
      });
    }
  }

  public async cleanup(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    const prevId = this.sessionId;
    await this.stopSession(false);
    this.onClosed?.({
      sessionId: prevId,
      samples: this.latencyTracker.summary().samples
    });
  }
}
