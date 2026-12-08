import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  encodeAudioFrame,
  ServerMessageSchema,
  type ServerMessage
} from '@shicha/shared';
import { loadGatewayConfig } from '../config.js';
import { runHebrewSttMiniEval } from '../eval/sttEval.js';
import { startGatewayServer, type RunningGatewayServer } from '../server.js';
import { ScriptedMockSTTProvider } from '../stt/scriptedMockProvider.js';

const servers: RunningGatewayServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

function makeVoicePcm16(durationMs: number, amplitude = 0.25): Uint8Array {
  const n = Math.floor((16000 * durationMs) / 1000);
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * 300 * i) / 16000) * amplitude * 32767);
  }
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
}

describe('Realtime Gateway — אימות JWT, תמלול חי דו-ערוצי, סינון PII ו-AC-11/AC-12', () => {
  it('דוחה חיבור WebSocket ללא JWT בסטטוס 401 ומקבל חיבור מאומת עם תמלול חי בעברית', async () => {
    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: '0',
      JWT_SECRET: 'test-secret-with-more-than-32-characters-12345',
      STT_PROVIDER: 'mock',
      STT_FALLBACK_PROVIDER: 'none',
      MOCK_STT_PROCESSING_DELAY_MS: '40'
    });

    const srv = await startGatewayServer({
      config,
      primaryStt: new ScriptedMockSTTProvider({
        script: {
          rep: ['שלום דניאל מדברת נועה משיחה'],
          customer: ['תעודת הזהות שלי 123456782 והמחיר קצת יקר']
        },
        processingDelayMs: 40,
        msPerWord: 120,
        endpointSilenceMs: 240
      }),
      fallbackStt: null
    });
    servers.push(srv);

    // 1. חיבור ללא אימות נדחה ב-401
    const unauthStatus = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(srv.wsUrl());
      ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.once('open', () => {
        ws.close();
        reject(new Error('unauthenticated WS should not open'));
      });
    });
    expect(unauthStatus).toBe(401);

    // 2. חיבור מאומת עם JWT תקף
    const token = await srv.auth.issue({ sub: 'rep_1', tid: 'tenant_il', role: 'rep' });
    const received: ServerMessage[] = [];
    const ws = new WebSocket(srv.wsUrl(), {
      headers: { Authorization: `Bearer ${token}` }
    });

    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    ws.on('message', (raw) => {
      const parsed = ServerMessageSchema.parse(JSON.parse(raw.toString()));
      received.push(parsed);
    });

    ws.send(
      JSON.stringify({
        type: 'session.start',
        sessionId: 'call_stage3_01',
        language: 'he',
        keyterms: ['שיחה', 'מאנדיי'],
        consentConfirmed: true,
        clientPlatform: 'win32'
      })
    );

    await new Promise((r) => setTimeout(r, 80));

    // הזרמת 20ms × 40 מסגרות דיבור + 15 שקט בשני הערוצים (אני + לקוח)
    const voice = makeVoicePcm16(20, 0.25);
    const silence = makeVoicePcm16(20, 0);
    for (let i = 0; i < 40; i++) {
      ws.send(encodeAudioFrame('rep', Date.now(), voice), { binary: true });
      ws.send(encodeAudioFrame('customer', Date.now(), voice), { binary: true });
    }
    for (let i = 0; i < 15; i++) {
      ws.send(encodeAudioFrame('rep', Date.now(), silence), { binary: true });
      ws.send(encodeAudioFrame('customer', Date.now(), silence), { binary: true });
    }

    await new Promise((r) => setTimeout(r, 150));
    ws.send(JSON.stringify({ type: 'session.stop' }));
    await new Promise((r) => setTimeout(r, 120));
    ws.close(1000);

    const ready = received.find((m) => m.type === 'session.ready');
    expect(ready).toBeDefined();

    const transcripts = received.filter((m) => m.type === 'transcript');
    const repFinals = transcripts.filter((m) => m.event.channel === 'rep' && m.event.isFinal);
    const custFinals = transcripts.filter(
      (m) => m.event.channel === 'customer' && m.event.isFinal
    );
    const partials = transcripts.filter((m) => !m.event.isFinal);

    expect(partials.length).toBeGreaterThan(0);
    expect(repFinals[0]?.event.text).toContain('שלום דניאל');
    // וידוא סינון PII עברי (ת"ז ישראלית תקינה הוסרה לפני שידור)
    expect(custFinals[0]?.event.text).not.toContain('123456782');
    expect(custFinals[0]?.event.text).toContain('[ת״ז הוסתרה]');

    const ended = received.find((m) => m.type === 'session.ended');
    expect(ended?.type).toBe('session.ended');
    if (ended?.type === 'session.ended') {
      expect(ended.latency.samples).toBeGreaterThanOrEqual(2);
      expect(ended.latency.p50Ms).not.toBeNull();
      expect(ended.latency.p50Ms!).toBeLessThanOrEqual(800);
    }
  });

  it('AC-11 + AC-12: סט הערכת עברית קטן עומד ב-WER <= 15%, דיוק דוברים >= 98% וחביון p50 <= 800ms', async () => {
    const report = await runHebrewSttMiniEval();
    expect(report.utterancesCount).toBeGreaterThanOrEqual(8);
    expect(report.aggregateWer).toBeLessThanOrEqual(0.15);
    expect(report.speakerTagAccuracy).toBeGreaterThanOrEqual(0.98);
    expect(report.partialLatencyP50Ms).not.toBeNull();
    expect(report.partialLatencyP50Ms!).toBeLessThanOrEqual(800);
    expect(report.meetsAc11MiniSet).toBe(true);
    expect(report.meetsAc12Latency).toBe(true);
  });

  it('אוכף הקשחת production: חוסם STT_PROVIDER=mock ו-JWT_SECRET לדוגמה', () => {
    expect(() =>
      loadGatewayConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'replace-with-32-byte-minimum-random-secret-in-prod',
        STT_PROVIDER: 'soniox'
      })
    ).toThrow();

    expect(() =>
      loadGatewayConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'a9f8c7d6e5b4a3928172635445362718a9f8c7d6e5b4a392',
        STT_PROVIDER: 'mock'
      })
    ).toThrow();
  });
});
