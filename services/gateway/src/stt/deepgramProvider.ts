import WebSocket from 'ws';
import type { STTProvider, STTSessionConfig, STTStream, TranscriptEvent } from '@shicha/shared';

/**
 * ספק STT גיבוי — Deepgram Nova-3 Live (אומת מול https://developers.deepgram.com/reference/speech-to-text/listen-streaming):
 * - wss://api.deepgram.com/v1/listen?model=nova-3&language=he&encoding=linear16&sample_rate=16000&channels=1
 * - אימות: Authorization: Token <key>
 * - keyterm חוזר כפרמטר נפרד לכל מונח (Nova-3 בלבד)
 * - interim_results=true + endpointing; is_final מקבע קטע, speech_final מסיים סגמנט
 * - {"type":"KeepAlive"} בשקט, {"type":"CloseStream"} לסיום
 */

export interface DeepgramProviderOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly endpointingMs?: number;
  readonly keepaliveIntervalMs?: number;
  readonly connectTimeoutMs?: number;
  readonly finishTimeoutMs?: number;
  readonly now?: () => number;
}

interface DeepgramResults {
  readonly type?: string;
  readonly is_final?: boolean;
  readonly speech_final?: boolean;
  readonly channel?: { readonly alternatives?: readonly { readonly transcript?: string }[] };
  readonly description?: string;
}

export function buildDeepgramListenUrl(
  config: Pick<STTSessionConfig, 'language' | 'keyterms'>,
  options: Pick<DeepgramProviderOptions, 'baseUrl' | 'model' | 'endpointingMs'>
): string {
  const url = new URL(options.baseUrl ?? 'wss://api.deepgram.com/v1/listen');
  url.searchParams.set('model', options.model ?? 'nova-3');
  // Nova-3 תומך בעברית כשפה מונו-לשונית (language=he); מצב auto ממופה לעברית (ראו D-013)
  url.searchParams.set('language', config.language === 'en' ? 'en' : 'he');
  url.searchParams.set('encoding', 'linear16');
  url.searchParams.set('sample_rate', '16000');
  url.searchParams.set('channels', '1');
  url.searchParams.set('interim_results', 'true');
  url.searchParams.set('punctuate', 'true');
  url.searchParams.set('endpointing', String(options.endpointingMs ?? 300));
  url.searchParams.set('mip_opt_out', 'true');
  for (const term of (config.keyterms ?? []).slice(0, 100)) {
    url.searchParams.append('keyterm', term);
  }
  return url.toString();
}

export class DeepgramSTTProvider implements STTProvider {
  public readonly name = 'deepgram';
  private readonly opts: DeepgramProviderOptions;

  public constructor(options: DeepgramProviderOptions) {
    if (!options.apiKey) {
      throw new Error('DEEPGRAM_API_KEY חסר — לא ניתן להפעיל את ספק Deepgram');
    }
    this.opts = options;
  }

  public async startStream(config: STTSessionConfig): Promise<STTStream> {
    const now = this.opts.now ?? Date.now;
    const ws = new WebSocket(buildDeepgramListenUrl(config, this.opts), {
      headers: { Authorization: `Token ${this.opts.apiKey}` }
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Deepgram connect timeout'));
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
        reject(new Error(`Deepgram handshake rejected: HTTP ${res.statusCode ?? '?'}`));
      });
    });

    let segmentSeq = 0;
    let committed = '';
    let lastSentAt = now();
    let closing = false;
    let errored = false;

    const emit = (text: string, isFinal: boolean): void => {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) {
        return;
      }
      const event: TranscriptEvent = {
        channel: config.channel,
        speakerIndex: 0,
        text: clean,
        isFinal,
        timestampMs: now(),
        traceId: `${config.sessionId}:${config.channel}:${segmentSeq}`,
        segmentId: `${config.sessionId}-${config.channel}-dg${segmentSeq}`
      };
      config.onTranscript(event);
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
      let msg: DeepgramResults;
      try {
        msg = JSON.parse(data.toString()) as DeepgramResults;
      } catch {
        return;
      }
      if (msg.type === 'Error') {
        fail(new Error(`Deepgram error: ${msg.description ?? 'unknown'}`));
        return;
      }
      if (msg.type === 'UtteranceEnd') {
        if (committed.trim()) {
          emit(committed, true);
          committed = '';
          segmentSeq += 1;
        }
        return;
      }
      if (msg.type !== 'Results') {
        return;
      }
      const transcript = msg.channel?.alternatives?.[0]?.transcript ?? '';
      if (msg.is_final) {
        committed = `${committed} ${transcript}`;
        if (msg.speech_final) {
          emit(committed, true);
          committed = '';
          segmentSeq += 1;
        } else {
          emit(committed, false);
        }
      } else {
        emit(`${committed} ${transcript}`, false);
      }
    });

    ws.on('close', () => {
      clearInterval(keepalive);
      if (!closing) {
        fail(new Error('Deepgram connection closed unexpectedly'));
      }
    });
    ws.on('error', (err) => fail(err));

    const keepaliveIntervalMs = this.opts.keepaliveIntervalMs ?? 4000;
    const keepalive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN && now() - lastSentAt >= keepaliveIntervalMs) {
        ws.send(JSON.stringify({ type: 'KeepAlive' }));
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
          ws.send(JSON.stringify({ type: 'CloseStream' }));
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, finishTimeoutMs);
            ws.once('close', () => {
              clearTimeout(t);
              resolve();
            });
          });
        }
        if (committed.trim()) {
          emit(committed, true);
          committed = '';
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1000);
        }
      }
    };
  }
}
