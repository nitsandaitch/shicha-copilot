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
  type TranscriptEvent
} from '@shicha/shared';

export interface LiveGatewayCallbacks {
  readonly onReady: (info: {
    readonly sessionId: string;
    readonly traceId: string;
    readonly sttProvider: string;
  }) => void;
  readonly onTranscript: (event: TranscriptEvent, clientLatency: LatencySummary) => void;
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

export interface LiveGatewayPort {
  start(params: LiveGatewayStartParams, callbacks: LiveGatewayCallbacks): Promise<void>;
  stop(): Promise<void>;
  isActive(): boolean;
}

export interface DesktopLiveGatewayBridgeOptions {
  readonly wsUrl: string;
  readonly httpBaseUrl?: string;
  /** מספק JWT תקף; בסביבת פיתוח בלבד יכול למשוך טוקן פיתוח מ-/auth/dev-token */
  readonly getToken: () => Promise<string>;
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

  public constructor(options: DesktopLiveGatewayBridgeOptions) {
    this.opts = options;
  }

  public isActive(): boolean {
    return this.active;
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
    const ws = new WebSocket(this.opts.wsUrl, {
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
              sttProvider: msg.sttProvider
            });
            resolve();
            break;

          case 'transcript':
            this.latencyTracker.onTranscriptText(msg.event.channel, Date.now());
            callbacks.onTranscript(msg.event, this.latencyTracker.summary());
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

    await this.opts.capture.start({ mic: true, system: true, aecEnabled: true });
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
