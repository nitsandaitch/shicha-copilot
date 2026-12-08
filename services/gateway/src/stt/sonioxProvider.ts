import WebSocket from 'ws';
import type { STTProvider, STTSessionConfig, STTStream, TranscriptEvent } from '@shicha/shared';

/**
 * ספק STT ראשי — Soniox Real-Time WebSocket (אומת מול התיעוד הרשמי, ראו docs/VERIFICATION.md V-06, V-09):
 * - Endpoint: wss://stt-rt.soniox.com/transcribe-websocket
 * - אימות: כותרת Authorization: Bearer <key> בחיבור (שדה api_key בהודעת ההתחלה deprecated)
 * - הודעת התחלה JSON ואז מסגרות בינאריות pcm_s16le 16kHz מונו
 * - keepalive {"type":"keepalive"} כשאין שמע (idle timeout ברירת מחדל 20s)
 * - סיום: מסגרת טקסט ריקה והמתנה ל-finished:true
 * - טוקן <end> (endpoint detection) / <fin> (finalize ידני) מסיימים סגמנט
 */

export interface SonioxProviderOptions {
  readonly apiKey: string;
  readonly wsUrl?: string;
  readonly model?: string;
  readonly maxEndpointDelayMs?: number;
  readonly keepaliveIntervalMs?: number;
  readonly connectTimeoutMs?: number;
  readonly finishTimeoutMs?: number;
  readonly now?: () => number;
}

interface SonioxToken {
  readonly text: string;
  readonly is_final: boolean;
  readonly speaker?: string;
}

interface SonioxResponse {
  readonly tokens?: readonly SonioxToken[];
  readonly finished?: boolean;
  readonly error_code?: number;
  readonly error_type?: string;
  readonly error_message?: string;
  readonly type?: string;
}

const END_TOKENS = new Set(['<end>', '<fin>']);

export function buildSonioxStartRequest(
  config: Pick<STTSessionConfig, 'language' | 'keyterms' | 'sessionId' | 'channel'>,
  options: Pick<SonioxProviderOptions, 'model' | 'maxEndpointDelayMs'>
): Record<string, unknown> {
  const hints = config.language === 'en' ? ['en', 'he'] : ['he', 'en'];
  const terms = (config.keyterms ?? []).slice(0, 200);
  return {
    model: options.model ?? 'stt-rt-v6',
    audio_format: 'pcm_s16le',
    sample_rate: 16000,
    num_channels: 1,
    language_hints: hints,
    enable_language_identification: config.language === 'auto',
    enable_endpoint_detection: true,
    max_endpoint_delay_ms: Math.min(3000, Math.max(500, options.maxEndpointDelayMs ?? 1200)),
    ...(terms.length > 0 ? { context: { terms } } : {}),
    client_reference_id: `${config.sessionId}:${config.channel}`.slice(0, 256)
  };
}

export class SonioxSTTProvider implements STTProvider {
  public readonly name = 'soniox';
  private readonly opts: SonioxProviderOptions;

  public constructor(options: SonioxProviderOptions) {
    if (!options.apiKey) {
      throw new Error('SONIOX_API_KEY חסר — לא ניתן להפעיל את ספק Soniox');
    }
    this.opts = options;
  }

  public async startStream(config: STTSessionConfig): Promise<STTStream> {
    const now = this.opts.now ?? Date.now;
    const ws = new WebSocket(this.opts.wsUrl ?? 'wss://stt-rt.soniox.com/transcribe-websocket', {
      headers: { Authorization: `Bearer ${this.opts.apiKey}` }
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Soniox connect timeout'));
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
        reject(new Error(`Soniox handshake rejected: HTTP ${res.statusCode ?? '?'}`));
      });
    });

    ws.send(JSON.stringify(buildSonioxStartRequest(config, this.opts)));

    let segmentSeq = 0;
    let finalText = '';
    let lastSentAt = now();
    let closing = false;
    let errored = false;
    let resolveFinished: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });

    const segmentId = (): string => `${config.sessionId}-${config.channel}-sx${segmentSeq}`;
    const emit = (text: string, isFinal: boolean): void => {
      const event: TranscriptEvent = {
        channel: config.channel,
        speakerIndex: 0,
        text: text.trim(),
        isFinal,
        timestampMs: now(),
        traceId: `${config.sessionId}:${config.channel}:${segmentSeq}`,
        segmentId: segmentId()
      };
      if (event.text.length > 0) {
        config.onTranscript(event);
      }
    };

    const fail = (err: Error): void => {
      if (errored || closing) {
        return;
      }
      errored = true;
      clearInterval(keepalive);
      config.onError?.(err);
    };

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        return;
      }
      let msg: SonioxResponse;
      try {
        msg = JSON.parse(data.toString()) as SonioxResponse;
      } catch {
        return;
      }
      if (msg.type === 'pong') {
        return;
      }
      if (msg.error_code !== undefined) {
        fail(new Error(`Soniox ${msg.error_code} ${msg.error_type ?? ''}: ${msg.error_message ?? ''}`));
        return;
      }

      let nonFinal = '';
      let endpoint = false;
      for (const token of msg.tokens ?? []) {
        if (END_TOKENS.has(token.text)) {
          if (token.is_final) {
            endpoint = true;
          }
          continue;
        }
        if (token.is_final) {
          finalText += token.text;
        } else {
          nonFinal += token.text;
        }
      }

      if (endpoint) {
        emit(finalText, true);
        finalText = '';
        segmentSeq += 1;
        if (nonFinal) {
          emit(nonFinal, false);
        }
      } else if (finalText || nonFinal) {
        emit(finalText + nonFinal, false);
      }

      if (msg.finished) {
        if (finalText.trim()) {
          emit(finalText, true);
          finalText = '';
          segmentSeq += 1;
        }
        resolveFinished?.();
      }
    });

    ws.on('close', () => {
      clearInterval(keepalive);
      resolveFinished?.();
      if (!closing) {
        fail(new Error('Soniox connection closed unexpectedly'));
      }
    });
    ws.on('error', (err) => fail(err));

    const keepaliveIntervalMs = this.opts.keepaliveIntervalMs ?? 8000;
    const keepalive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN && now() - lastSentAt >= keepaliveIntervalMs) {
        ws.send(JSON.stringify({ type: 'keepalive' }));
        lastSentAt = now();
      }
    }, Math.max(50, Math.floor(keepaliveIntervalMs / 2)));

    const finishTimeoutMs = this.opts.finishTimeoutMs ?? 3000;
    return {
      sendPcm16(chunk: Uint8Array): void {
        if (closing || errored || ws.readyState !== WebSocket.OPEN || chunk.byteLength === 0) {
          return;
        }
        ws.send(chunk, { binary: true });
        lastSentAt = now();
      },
      async close(): Promise<void> {
        if (closing) {
          return;
        }
        closing = true;
        clearInterval(keepalive);
        if (ws.readyState === WebSocket.OPEN) {
          // מסגרת טקסט ריקה = סיום זרם מסודר; ממשיכים לקרוא עד finished
          ws.send('');
          await Promise.race([
            finished,
            new Promise<void>((resolve) => setTimeout(resolve, finishTimeoutMs))
          ]);
        }
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000);
        }
      }
    };
  }
}
