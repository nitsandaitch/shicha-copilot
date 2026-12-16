import crypto from 'node:crypto';
import WebSocket from 'ws';
import {
  captureChannelToSpeaker,
  type AudioCaptureController
} from '@shicha/native-audio';
import {
  encodeAudioFrame,
  ServerMessageSchema,
  SpeechOnsetLatencyTracker,
  type ClientControlMessageInput,
  type LatencySummary,
  type PlaybookUpdate,
  type PostCallWrapUpResult,
  type RetrievedDocInput,
  type SessionCueInput,
  type SessionPlaybookField,
  type SuggestionOutput,
  type SuggestionTimings,
  type SuggestionType,
  type TranscriptEvent
} from '@shicha/shared';

export interface LiveGatewayCallbacks {
  readonly onReady: (info: {
    readonly sessionId: string;
    readonly traceId: string;
    readonly sttProvider: string;
    readonly llmProvider?: string;
  }) => void;
  readonly onTranscript: (event: TranscriptEvent, clientLatency: LatencySummary) => void;
  readonly onSuggestionDelta?: (delta: {
    readonly traceId: string;
    readonly suggestionType: SuggestionType;
    readonly partialTextHe: string;
    readonly isAskAi: boolean;
    readonly requestId?: string;
  }) => void;
  readonly onSuggestion?: (payload: {
    readonly card: SuggestionOutput;
    readonly isAskAi: boolean;
    readonly requestId?: string;
    readonly timings: SuggestionTimings;
  }) => void;
  readonly onPlaybookUpdate?: (updates: readonly PlaybookUpdate[], coveragePct: number) => void;
  readonly onWrapUp?: (wrapUp: PostCallWrapUpResult) => void;
  readonly onFailover: (noticeHe: string, toProvider: string) => void;
  readonly onError: (messageHe: string, fatal: boolean) => void;
  readonly onDisconnected: (reasonHe?: string) => void;
}

export interface LiveGatewayStartParams {
  readonly language: 'he' | 'en' | 'auto';
  readonly keyterms: readonly string[];
  readonly consentConfirmed: true;
  readonly platform: 'win32' | 'darwin' | 'linux';
}

export interface LiveGatewayContextPayload {
  readonly cues?: readonly SessionCueInput[];
  readonly playbook?: readonly SessionPlaybookField[];
  readonly knowledgeDocs?: readonly RetrievedDocInput[];
  readonly callRemainingSeconds?: number;
}

export interface LiveGatewayPort {
  start(params: LiveGatewayStartParams, callbacks: LiveGatewayCallbacks): Promise<void>;
  stop(): Promise<void>;
  isActive(): boolean;
  sendContext?(context: LiveGatewayContextPayload): void;
  askAi?(input: {
    readonly question: string;
    readonly mode: 'context' | 'screen' | 'search';
    readonly limitToCurrentCall: boolean;
  }): Promise<{ readonly card: SuggestionOutput; readonly latencyMs: number }>;
}

export interface DesktopLiveGatewayBridgeOptions {
  readonly wsUrl: string;
  readonly getWsUrl?: () => string;
  readonly httpBaseUrl?: string;
  /** מספק JWT תקף; בסביבת פיתוח בלבד יכול למשוך טוקן פיתוח מ-/auth/dev-token */
  readonly getToken: () => Promise<string>;
  readonly getOutputDeviceId?: () => string | undefined;
  readonly capture: AudioCaptureController;
  readonly connectTimeoutMs?: number;
}

/**
 * מגשר בתהליך ה-Main של Electron בין לכידת השמע הדו-ערוצית (`@shicha/native-audio`)
 * לבין ה-Gateway המאומת (`services/gateway`) — ללא שום מפתח API של ספק בלקוח (כלל 6).
 */
export class DesktopLiveGatewayBridge implements LiveGatewayPort {
  private readonly opts: DesktopLiveGatewayBridgeOptions;
  private socket: WebSocket | null = null;
  private unsubscribeFrames: (() => void) | null = null;
  private latencyTracker = new SpeechOnsetLatencyTracker();
  private active = false;
  private stopping = false;
  private readonly pendingAskAi = new Map<
    string,
    {
      readonly startedAt: number;
      readonly resolve: (res: { readonly card: SuggestionOutput; readonly latencyMs: number }) => void;
      readonly reject: (err: Error) => void;
      readonly timer: NodeJS.Timeout;
    }
  >();

  public constructor(options: DesktopLiveGatewayBridgeOptions) {
    this.opts = options;
  }

  public isActive(): boolean {
    return this.active;
  }

  public sendContext(context: LiveGatewayContextPayload): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    const msg: ClientControlMessageInput = {
      type: 'session.context',
      ...(context.cues ? { cues: [...context.cues] } : {}),
      ...(context.playbook ? { playbook: [...context.playbook] } : {}),
      ...(context.knowledgeDocs ? { knowledgeDocs: [...context.knowledgeDocs] } : {}),
      ...(context.callRemainingSeconds !== undefined
        ? { callRemainingSeconds: context.callRemainingSeconds }
        : {})
    };
    this.socket.send(JSON.stringify(msg));
  }

  public async askAi(input: {
    readonly question: string;
    readonly mode: 'context' | 'screen' | 'search';
    readonly limitToCurrentCall: boolean;
  }): Promise<{ readonly card: SuggestionOutput; readonly latencyMs: number }> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('אין חיבור פעיל ל-Gateway לצורך Ask AI');
    }
    const requestId = `req_${crypto.randomBytes(5).toString('hex')}`;
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingAskAi.delete(requestId);
        reject(new Error('פג הזמן לתשובת Ask AI (> 5s)'));
      }, 5000);

      this.pendingAskAi.set(requestId, { startedAt, resolve, reject, timer });

      const msg: ClientControlMessageInput = {
        type: 'ai.ask',
        requestId,
        question: input.question,
        mode: input.mode,
        limitToCurrentCall: input.limitToCurrentCall
      };
      this.socket!.send(JSON.stringify(msg));
    });
  }

  public async start(
    params: LiveGatewayStartParams,
    callbacks: LiveGatewayCallbacks
  ): Promise<void> {
    if (this.active) {
      return;
    }

    this.stopping = false;
    this.latencyTracker = new SpeechOnsetLatencyTracker();

    const token = await this.opts.getToken();
    const wsUrl = this.opts.getWsUrl?.() ?? this.opts.wsUrl;
    const ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${token}` }
    });
    this.socket = ws;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('פג הזמן לחיבור לשרת התמלול (Gateway)'));
      }, this.opts.connectTimeoutMs ?? 5000);

      ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      ws.once('unexpected-response', (_req, res) => {
        clearTimeout(timer);
        reject(new Error(`החיבור ל-Gateway נדחה (HTTP ${res.statusCode ?? '?'})`));
      });
    });

    const sessionId = `sess_${crypto.randomBytes(6).toString('hex')}`;

    const readyPromise = new Promise<void>((resolve, reject) => {
      const readyTimer = setTimeout(() => {
        reject(new Error('לא התקבל אישור session.ready מה-Gateway'));
      }, 5000);

      ws.on('message', (raw, isBinary) => {
        if (isBinary) {
          return;
        }
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const parsed = ServerMessageSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return;
        }
        const msg = parsed.data;
        switch (msg.type) {
          case 'session.ready':
            clearTimeout(readyTimer);
            callbacks.onReady({
              sessionId: msg.sessionId,
              traceId: msg.traceId,
              sttProvider: msg.sttProvider,
              llmProvider: msg.llmProvider
            });
            resolve();
            break;

          case 'transcript':
            this.latencyTracker.onTranscriptText(msg.event.channel, Date.now());
            callbacks.onTranscript(msg.event, this.latencyTracker.summary());
            break;

          case 'suggestion.delta':
            callbacks.onSuggestionDelta?.({
              traceId: msg.traceId,
              suggestionType: msg.suggestionType,
              partialTextHe: msg.partialTextHe,
              isAskAi: msg.isAskAi,
              requestId: msg.requestId
            });
            break;

          case 'suggestion': {
            if (msg.requestId && this.pendingAskAi.has(msg.requestId)) {
              const pending = this.pendingAskAi.get(msg.requestId)!;
              this.pendingAskAi.delete(msg.requestId);
              clearTimeout(pending.timer);
              pending.resolve({
                card: msg.card,
                latencyMs: Math.max(0, Date.now() - pending.startedAt)
              });
            }
            callbacks.onSuggestion?.({
              card: msg.card,
              isAskAi: msg.isAskAi,
              requestId: msg.requestId,
              timings: msg.timings
            });
            break;
          }

          case 'playbook.update':
            callbacks.onPlaybookUpdate?.(msg.updates, msg.coveragePct);
            break;

          case 'call.wrapup':
            callbacks.onWrapUp?.(msg.wrapUp);
            break;

          case 'stt.failover':
            callbacks.onFailover(msg.reasonHe, msg.to);
            break;

          case 'error':
            if (msg.fatal) {
              clearTimeout(readyTimer);
              reject(new Error(msg.messageHe));
            }
            callbacks.onError(msg.messageHe, msg.fatal);
            break;

          case 'session.ended':
          case 'pong':
            break;
        }
      });

      ws.once('close', () => {
        clearTimeout(readyTimer);
        for (const [id, pending] of this.pendingAskAi) {
          clearTimeout(pending.timer);
          pending.reject(new Error('החיבור ל-Gateway נסגר לפני קבלת תשובת Ask AI'));
          this.pendingAskAi.delete(id);
        }
        const wasActive = this.active;
        this.active = false;
        if (!this.stopping && wasActive) {
          callbacks.onDisconnected('החיבור לשרת התמלול נותק');
        }
      });
    });

    const startMsg: ClientControlMessageInput = {
      type: 'session.start',
      sessionId,
      language: params.language,
      keyterms: [...params.keyterms],
      consentConfirmed: params.consentConfirmed,
      clientPlatform: params.platform
    };
    ws.send(JSON.stringify(startMsg));

    await readyPromise;

    this.unsubscribeFrames = this.opts.capture.onFrame((channel, pcm, meta) => {
      if (!this.active || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      const speaker = captureChannelToSpeaker(channel);
      const nowMs = Date.now();
      this.latencyTracker.onAudioFrame(speaker, meta.rms, nowMs);
      const pcmBytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      const frame = encodeAudioFrame(speaker, nowMs, pcmBytes);
      this.socket.send(frame, { binary: true });
    });

    const outputDeviceId = this.opts.getOutputDeviceId?.();
    await this.opts.capture.start({
      mic: true,
      system: true,
      aecEnabled: true,
      ...(outputDeviceId ? { outputDeviceId } : {})
    });
    this.active = true;
  }

  public async stop(): Promise<void> {
    if (this.stopping) {
      return;
    }
    this.stopping = true;
    this.active = false;

    if (this.unsubscribeFrames) {
      this.unsubscribeFrames();
      this.unsubscribeFrames = null;
    }

    if (this.opts.capture.isRunning()) {
      await this.opts.capture.stop().catch(() => undefined);
    }

    const ws = this.socket;
    this.socket = null;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'session.stop' }));
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          ws.close(1000);
          resolve();
        }, 600);
        ws.once('close', () => {
          clearTimeout(t);
          resolve();
        });
      });
    } else if (ws && ws.readyState === WebSocket.CONNECTING) {
      ws.terminate();
    }
  }
}

/**
 * משיכת אסימון פיתוח קצר-חיים מ-Gateway מקומי (פיתוח בלבד; בייצור מגיע מ-SSO).
 */
export async function fetchDevGatewayToken(httpBaseUrl: string): Promise<string> {
  const res = await fetch(`${httpBaseUrl.replace(/\/$/, '')}/auth/dev-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sub: 'rep_desktop_dev', tid: 'tenant_local', role: 'rep' })
  });
  if (!res.ok) {
    throw new Error(`לא ניתן להנפיק אסימון פיתוח מה-Gateway (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { token?: string };
  if (!data.token) {
    throw new Error('תשובת /auth/dev-token לא כללה token');
  }
  return data.token;
}
