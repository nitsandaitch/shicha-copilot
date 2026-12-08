import { createServer, type IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import type { TranscriptEvent } from '@shicha/shared';
import { DeepgramSTTProvider } from '../stt/deepgramProvider.js';
import { FailoverSTTProvider } from '../stt/failoverProvider.js';
import { SonioxSTTProvider } from '../stt/sonioxProvider.js';

interface MockWsServer {
  url: string;
  close: () => Promise<void>;
}

const openServers: MockWsServer[] = [];

afterEach(async () => {
  while (openServers.length > 0) {
    await openServers.pop()!.close();
  }
});

async function startMockWsServer(
  onConnection: (ws: WebSocket, req: IncomingMessage) => void
): Promise<MockWsServer> {
  const httpServer = createServer();
  const wss = new WebSocketServer({ server: httpServer });
  wss.on('connection', onConnection);

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const server: MockWsServer = {
    url: `ws://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        wss.close(() => httpServer.close(() => resolve()));
      })
  };
  openServers.push(server);
  return server;
}

describe('STT Providers — Soniox (ראשי), Deepgram Nova-3 (גיבוי) ו-Failover אוטומטי', () => {
  it('SonioxSTTProvider שולח Authorization Bearer, קונפיגורציית pcm_s16le + context.terms, מפיק partial→final על <end> ושולח keepalive', async () => {
    let seenAuth = '';
    let startPayload: Record<string, unknown> | null = null;
    let sawKeepalive = false;
    let sawEmptyCloseFrame = false;

    const srv = await startMockWsServer((ws, req) => {
      seenAuth = req.headers.authorization ?? '';
      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          const text = data.toString();
          if (text === '') {
            sawEmptyCloseFrame = true;
            ws.send(JSON.stringify({ tokens: [], finished: true }));
            ws.close(1000);
            return;
          }
          const json = JSON.parse(text) as Record<string, unknown>;
          if (json['type'] === 'keepalive') {
            sawKeepalive = true;
            return;
          }
          startPayload = json;
        } else {
          // מחזיר partial ואז final עם טוקן <end> לפי תיעוד Soniox הרשמי
          ws.send(
            JSON.stringify({
              tokens: [
                { text: 'שלום ', is_final: true },
                { text: 'דניאל', is_final: false }
              ]
            })
          );
          ws.send(
            JSON.stringify({
              tokens: [
                { text: 'דניאל', is_final: true },
                { text: '<end>', is_final: true }
              ]
            })
          );
        }
      });
    });

    const events: TranscriptEvent[] = [];
    const provider = new SonioxSTTProvider({
      apiKey: 'sx_test_key',
      wsUrl: srv.url,
      model: 'stt-rt-v6',
      maxEndpointDelayMs: 1200,
      keepaliveIntervalMs: 60
    });

    const stream = await provider.startStream({
      sessionId: 'sess_sx_1',
      channel: 'customer',
      language: 'he',
      sampleRateHz: 16000,
      keyterms: ['שיחה', 'מאנדיי'],
      onTranscript: (ev) => events.push(ev)
    });

    stream.sendPcm16(new Uint8Array(640));
    await new Promise((r) => setTimeout(r, 150));
    await stream.close();

    expect(seenAuth).toBe('Bearer sx_test_key');
    expect(startPayload).toMatchObject({
      model: 'stt-rt-v6',
      audio_format: 'pcm_s16le',
      sample_rate: 16000,
      num_channels: 1,
      language_hints: ['he', 'en'],
      enable_endpoint_detection: true,
      max_endpoint_delay_ms: 1200,
      context: { terms: ['שיחה', 'מאנדיי'] }
    });
    expect(sawKeepalive).toBe(true);
    expect(sawEmptyCloseFrame).toBe(true);
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events[0]?.isFinal).toBe(false);
    expect(events[0]?.text).toBe('שלום דניאל');
    expect(events[1]?.isFinal).toBe(true);
    expect(events[1]?.text).toBe('שלום דניאל');
    expect(events[1]?.segmentId).toBe(events[0]?.segmentId);
  });

  it('DeepgramSTTProvider שולח Authorization Token, פרמטרי nova-3 + keyterm חוזר, KeepAlive ו-CloseStream', async () => {
    let seenAuth = '';
    let seenUrl = '';
    let sawKeepAlive = false;
    let sawCloseStream = false;

    const srv = await startMockWsServer((ws, req) => {
      seenAuth = req.headers.authorization ?? '';
      seenUrl = req.url ?? '';
      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          const msg = JSON.parse(data.toString()) as { type?: string };
          if (msg.type === 'KeepAlive') {
            sawKeepAlive = true;
          } else if (msg.type === 'CloseStream') {
            sawCloseStream = true;
            ws.close(1000);
          }
        } else {
          ws.send(
            JSON.stringify({
              type: 'Results',
              is_final: false,
              speech_final: false,
              channel: { alternatives: [{ transcript: 'זה יקר' }] }
            })
          );
          ws.send(
            JSON.stringify({
              type: 'Results',
              is_final: true,
              speech_final: true,
              channel: { alternatives: [{ transcript: 'זה יקר לנו' }] }
            })
          );
        }
      });
    });

    const events: TranscriptEvent[] = [];
    const provider = new DeepgramSTTProvider({
      apiKey: 'dg_test_key',
      baseUrl: `${srv.url}/v1/listen`,
      model: 'nova-3',
      keepaliveIntervalMs: 60
    });

    const stream = await provider.startStream({
      sessionId: 'sess_dg_1',
      channel: 'rep',
      language: 'he',
      sampleRateHz: 16000,
      keyterms: ['שיחה', 'SLA'],
      onTranscript: (ev) => events.push(ev)
    });

    stream.sendPcm16(new Uint8Array(640));
    await new Promise((r) => setTimeout(r, 150));
    await stream.close();

    expect(seenAuth).toBe('Token dg_test_key');
    expect(seenUrl).toContain('model=nova-3');
    expect(seenUrl).toContain('language=he');
    expect(seenUrl).toContain('encoding=linear16');
    expect(seenUrl).toContain('sample_rate=16000');
    expect(seenUrl).toContain('keyterm=SLA');
    expect(sawKeepAlive).toBe(true);
    expect(sawCloseStream).toBe(true);
    expect(events[0]?.isFinal).toBe(false);
    expect(events[1]?.isFinal).toBe(true);
    expect(events[1]?.text).toBe('זה יקר לנו');
  });

  it('FailoverSTTProvider עובר אוטומטית לספק גיבוי בעת תקלה בזרם הראשי ומשחזר אודיו אחרון', async () => {
    const primarySrv = await startMockWsServer((ws) => {
      ws.on('message', (_data, isBinary) => {
        if (isBinary) {
          ws.send(
            JSON.stringify({
              tokens: [],
              error_code: 503,
              error_type: 'service_unavailable',
              error_message: 'temporary overload'
            })
          );
          ws.close(1011);
        }
      });
    });

    let fallbackAudioBytes = 0;
    const fallbackSrv = await startMockWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          fallbackAudioBytes += Buffer.isBuffer(data) ? data.byteLength : 0;
          ws.send(
            JSON.stringify({
              type: 'Results',
              is_final: true,
              speech_final: true,
              channel: { alternatives: [{ transcript: 'תמלול מגיבוי Deepgram' }] }
            })
          );
        } else {
          const msg = JSON.parse(data.toString()) as { type?: string };
          if (msg.type === 'CloseStream') {
            ws.close(1000);
          }
        }
      });
    });

    const events: TranscriptEvent[] = [];
    const failovers: string[] = [];

    const failover = new FailoverSTTProvider(
      new SonioxSTTProvider({ apiKey: 'sx_k', wsUrl: primarySrv.url }),
      new DeepgramSTTProvider({ apiKey: 'dg_k', baseUrl: `${fallbackSrv.url}/v1/listen` }),
      (ev) => failovers.push(`${ev.from}→${ev.to}`)
    );

    const stream = await failover.startStream({
      sessionId: 'sess_failover',
      channel: 'customer',
      language: 'he',
      sampleRateHz: 16000,
      onTranscript: (ev) => events.push(ev)
    });

    stream.sendPcm16(new Uint8Array(640).fill(5));
    await new Promise((r) => setTimeout(r, 200));
    await stream.close();

    expect(failovers).toEqual(['soniox→deepgram']);
    expect(fallbackAudioBytes).toBeGreaterThanOrEqual(640);
    expect(events.some((e) => e.text === 'תמלול מגיבוי Deepgram')).toBe(true);
  });
});
