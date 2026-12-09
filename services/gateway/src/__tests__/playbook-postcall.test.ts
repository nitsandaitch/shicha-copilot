import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  encodeAudioFrame,
  ServerMessageSchema,
  type ServerMessage,
  type TranscriptEvent
} from '@shicha/shared';
import { loadGatewayConfig } from '../config.js';
import { LivePlaybookTracker } from '../orchestrator/playbookTracker.js';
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
    samples[i] = Math.round(Math.sin((2 * Math.PI * 330 * i) / 16000) * amplitude * 32767);
  }
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
}

describe('Stage 6 — Live Playbook Auto-Fill (BANT + Custom) & Gateway Post-Call Wrap-Up', () => {
  it('ממלא אוטומטית את כל 4 שדות BANT בשיחה חיה ומתעלם משאלות הנציג עצמו', () => {
    const tracker = new LivePlaybookTracker();

    // שאלה של הנציג על תקציב לא צריכה למלא את השדה!
    const repQ = tracker.ingestTurn({
      channel: 'rep',
      speakerIndex: 0,
      text: 'מה התקציב שלכם ברבעון הקרוב?',
      isFinal: true,
      timestampMs: 1000,
      traceId: 't1'
    });
    expect(repQ).toHaveLength(0);

    const custTurns: TranscriptEvent[] = [
      {
        channel: 'customer',
        speakerIndex: 0,
        text: 'יש לנו תקציב של 12,000 ש״ח לפיילוט, ואני צריך אישור מרונית מה-IT.',
        isFinal: true,
        timestampMs: 2000,
        traceId: 't2'
      },
      {
        channel: 'customer',
        speakerIndex: 0,
        text: 'אנחנו צריכים לקצר סיכום ידני אצל 60 נציגים לפני ינואר.',
        isFinal: true,
        timestampMs: 3000,
        traceId: 't3'
      }
    ];

    const filledKeys = new Set<string>();
    for (const ev of custTurns) {
      for (const upd of tracker.ingestTurn(ev)) {
        filledKeys.add(upd.field);
      }
    }

    expect(filledKeys.has('budget')).toBe(true);
    expect(filledKeys.has('authority')).toBe(true);
    expect(filledKeys.has('need')).toBe(true);
    expect(filledKeys.has('timing')).toBe(true);
    expect(tracker.getCoveragePct()).toBe(100);
  });

  it('תומך בפלייבוק מותאם אישית פר-דייר ב-REST ויוצר Wrap-Up מבודד דיירים (AC-19, AC-20)', async () => {
    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: '0',
      JWT_SECRET: 'stage6-playbook-wrapup-secret-32-chars-minimum-01',
      STT_PROVIDER: 'mock',
      STT_FALLBACK_PROVIDER: 'none',
      LLM_PROVIDER: 'mock'
    });
    const srv = await startGatewayServer({ config });
    servers.push(srv);

    const tokenA = await srv.auth.issue({ sub: 'noa', tid: 'tenant_a', role: 'manager' });
    const tokenB = await srv.auth.issue({ sub: 'dan', tid: 'tenant_b', role: 'manager' });

    // יצירת פלייבוק מותאם לדייר A
    const createPbRes = await fetch(`${srv.address()}/api/playbooks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        nameHe: 'פלייבוק שימור מוקד',
        kind: 'custom',
        fields: [
          {
            key: 'churn_reason',
            labelHe: 'סיבת נטישה',
            labelEn: 'Churn Reason',
            recommendedQuestionHe: 'מה גרם לכם לשקול מעבר?',
            keywordsHe: ['מתנתק', 'שירות', 'מחיר'],
            weight: 5
          },
          {
            key: 'retention_offer',
            labelHe: 'חלופת שימור',
            labelEn: 'Retention Offer',
            recommendedQuestionHe: 'אם נשדרג לחבילת הדרכה, זה יפתור את הקושי?',
            keywordsHe: ['הדרכה', 'פיילוט', 'שדרוג'],
            weight: 5
          }
        ]
      })
    });
    expect(createPbRes.status).toBe(201);
    const { playbook } = (await createPbRes.json()) as { playbook: { id: string } };

    // דייר B לא רואה את הפלייבוק המותאם של דייר A
    const listB = (await (
      await fetch(`${srv.address()}/api/playbooks`, {
        headers: { authorization: `Bearer ${tokenB}` }
      })
    ).json()) as { playbooks: { id: string }[] };
    expect(listB.playbooks.some((p) => p.id === playbook.id)).toBe(false);

    // יצירת Wrap-Up על 10 קטעים עם הפלייבוק המותאם
    const transcript: TranscriptEvent[] = Array.from({ length: 10 }, (_, i) => ({
      channel: i % 2 === 0 ? 'rep' : 'customer',
      speakerIndex: 0,
      text:
        i === 1
          ? 'הקושי שלנו היה איכות שירות איטית במערכת הקודמת'
          : i === 3
            ? 'אם תעשו לנו הדרכה לצוות שבוע הבא נשאר'
            : i % 2 === 0
              ? 'אני מבינה לגמרי, איך נוכל לפתור את זה עבורכם?'
              : 'מעולה, תשלחי לי פרטים בוואטסאפ ונאשר.',
      isFinal: true,
      timestampMs: 1_700_000_000_000 + i * 10_000,
      traceId: `t_${i}`
    }));

    const wrapRes = await fetch(`${srv.address()}/api/calls/call_custom_1/wrapup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        customerName: 'אבי',
        playbookId: playbook.id,
        transcript
      })
    });
    expect(wrapRes.status).toBe(200);
    const { wrapUp } = (await wrapRes.json()) as {
      wrapUp: {
        playbookCoveragePct: number;
        feedback: { eligible: boolean; categories: unknown[] };
        followUpDrafts: { email: unknown[]; whatsapp: unknown[] };
      };
    };
    expect(wrapUp.playbookCoveragePct).toBe(100);
    expect(wrapUp.feedback.eligible).toBe(true);
    expect(wrapUp.feedback.categories).toHaveLength(5);
    expect(wrapUp.followUpDrafts.email).toHaveLength(3);
    expect(wrapUp.followUpDrafts.whatsapp).toHaveLength(3);

    // בידוד דיירים גם ב-GET wrapup
    const getB = await fetch(`${srv.address()}/api/calls/call_custom_1/wrapup`, {
      headers: { authorization: `Bearer ${tokenB}` }
    });
    expect(getB.status).toBe(404);
  });

  it('שולח playbook.update חי ו-call.wrapup אוטומטי ב-WebSocket בסיום שיחה', async () => {
    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: '0',
      JWT_SECRET: 'stage6-live-ws-wrapup-secret-32-chars-minimum-02',
      STT_PROVIDER: 'mock',
      STT_FALLBACK_PROVIDER: 'none',
      LLM_PROVIDER: 'mock'
    });

    const srv = await startGatewayServer({
      config,
      primaryStt: new ScriptedMockSTTProvider({
        script: {
          rep: ['שלום דניאל, מה התקציב שלכם?'],
          customer: ['יש לנו 12,000 ש״ח ואני צריך אישור מרונית מה-IT לפני ינואר']
        },
        processingDelayMs: 20,
        msPerWord: 70,
        endpointSilenceMs: 180
      }),
      fallbackStt: null
    });
    servers.push(srv);

    const token = await srv.auth.issue({ sub: 'noa_live', tid: 'tenant_ws6', role: 'rep' });
    const ws = new WebSocket(srv.wsUrl(), { headers: { Authorization: `Bearer ${token}` } });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const msgs: ServerMessage[] = [];
    ws.on('message', (raw) => {
      msgs.push(ServerMessageSchema.parse(JSON.parse(raw.toString())));
    });

    ws.send(
      JSON.stringify({
        type: 'session.start',
        sessionId: 'call_ws_stage6',
        language: 'he',
        keyterms: ['פיילוט'],
        consentConfirmed: true,
        clientPlatform: 'win32'
      })
    );
    await new Promise((r) => setTimeout(r, 60));

    const voice = makeVoicePcm16(20, 0.25);
    const silence = makeVoicePcm16(20, 0);
    for (let i = 0; i < 40; i++) {
      ws.send(encodeAudioFrame('customer', Date.now(), voice), { binary: true });
    }
    for (let i = 0; i < 15; i++) {
      ws.send(encodeAudioFrame('customer', Date.now(), silence), { binary: true });
    }

    await new Promise((r) => setTimeout(r, 220));
    ws.send(JSON.stringify({ type: 'session.stop' }));
    await new Promise((r) => setTimeout(r, 150));
    ws.close(1000);

    const pbMsg = msgs.find((m) => m.type === 'playbook.update');
    expect(pbMsg?.type).toBe('playbook.update');
    if (pbMsg?.type === 'playbook.update') {
      expect(pbMsg.updates.length).toBeGreaterThanOrEqual(2);
      expect(pbMsg.coveragePct).toBeGreaterThanOrEqual(50);
    }

    const wrapMsg = msgs.find((m) => m.type === 'call.wrapup');
    expect(wrapMsg?.type).toBe('call.wrapup');
    if (wrapMsg?.type === 'call.wrapup') {
      expect(wrapMsg.wrapUp.summaryBulletsHe.length).toBeGreaterThanOrEqual(1);
      expect(wrapMsg.wrapUp.followUpDrafts.email).toHaveLength(3);
      expect(wrapMsg.wrapUp.followUpDrafts.whatsapp).toHaveLength(3);
    }
  });
});
