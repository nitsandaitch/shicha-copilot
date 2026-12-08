import { afterEach, describe, expect, it } from 'vitest';
import { MockAudioCapture } from '@shicha/native-audio';
import {
  loadGatewayConfig,
  ScriptedMockSTTProvider,
  startGatewayServer,
  type RunningGatewayServer
} from '@shicha/gateway';
import {
  DesktopLiveGatewayBridge,
  fetchDevGatewayToken
} from '../main/gatewayClient.js';
import { OverlayController, type OverlayWindowPort } from '../main/overlayController.js';

const servers: RunningGatewayServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

function createStubWindow(): OverlayWindowPort {
  let bounds = { x: 0, y: 0, width: 420, height: 640 };
  return {
    showInactive() {},
    hide() {},
    focus() {},
    blur() {},
    setAlwaysOnTop() {},
    setVisibleOnAllWorkspaces() {},
    setIgnoreMouseEvents() {},
    setFocusable() {},
    setContentProtection() {},
    setOpacity() {},
    getBounds: () => bounds,
    setBounds: (b) => {
      bounds = b;
    },
    getTitle: () => 'שיחה'
  };
}

function makeToneInt16(samplesCount: number, amplitude: number): Int16Array {
  const arr = new Int16Array(samplesCount);
  for (let i = 0; i < samplesCount; i++) {
    arr[i] = Math.round(Math.sin((2 * Math.PI * 350 * i) / 16000) * amplitude * 32767);
  }
  return arr;
}

describe('Desktop OverlayController ↔ Realtime Gateway (שלב 3)', () => {
  it('מזרים שני ערוצי שמע (me→אני, them→לקוח) ל-Gateway ומעדכן תמלול partial→final באותה שורה', async () => {
    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: '0',
      JWT_SECRET: 'desktop-bridge-test-secret-32-chars-minimum-0001',
      STT_PROVIDER: 'mock',
      STT_FALLBACK_PROVIDER: 'none'
    });

    const srv = await startGatewayServer({
      config,
      primaryStt: new ScriptedMockSTTProvider({
        script: {
          rep: ['שלום דניאל מה שלומך'],
          customer: ['מעולה אבל המחיר גבוה לנו']
        },
        processingDelayMs: 30,
        msPerWord: 100,
        endpointSilenceMs: 200
      }),
      fallbackStt: null
    });
    servers.push(srv);

    const capture = new MockAudioCapture();
    const bridge = new DesktopLiveGatewayBridge({
      wsUrl: srv.wsUrl(),
      httpBaseUrl: srv.address(),
      capture,
      getToken: () => fetchDevGatewayToken(srv.address())
    });

    const controller = new OverlayController({
      window: createStubWindow(),
      platform: 'win32',
      osMajorOrBuild: 22631,
      getDisplayForPoint: () => ({
        id: 1,
        scaleFactor: 1,
        workArea: { x: 0, y: 0, width: 1920, height: 1080 }
      }),
      liveGateway: bridge,
      defaultKeyterms: ['שיחה', 'מאנדיי']
    });

    await controller.handleCommand({ kind: 'stt:set-keyterms', keyterms: ['שיחה', 'פיילוט'] });
    await controller.handleCommand({ kind: 'session:start', consentConfirmed: true });

    expect(controller.getSnapshot().liveTranscription?.connected).toBe(true);
    expect(controller.getSnapshot().liveTranscription?.traceId).toMatch(/^tr_/);

    // הזרמת דיבור ושקט בשני הערוצים (320 samples = 20ms @ 16kHz)
    const voice = makeToneInt16(320, 0.3);
    const silence = makeToneInt16(320, 0);
    for (let i = 0; i < 30; i++) {
      capture.emitSimulatedFrame('me', voice);
      capture.emitSimulatedFrame('them', voice);
    }
    for (let i = 0; i < 15; i++) {
      capture.emitSimulatedFrame('me', silence);
      capture.emitSimulatedFrame('them', silence);
    }

    await new Promise((r) => setTimeout(r, 260));

    const snap = controller.getSnapshot();
    const repLine = snap.transcript.find((l) => l.channel === 'rep');
    const custLine = snap.transcript.find((l) => l.channel === 'customer');

    expect(repLine).toBeDefined();
    expect(repLine?.isFinal).toBe(true);
    expect(repLine?.text).toBe('שלום דניאל מה שלומך');

    expect(custLine).toBeDefined();
    expect(custLine?.isFinal).toBe(true);
    expect(custLine?.text).toBe('מעולה אבל המחיר גבוה לנו');

    // שורות partial הוחלפו במקום ולא שוכפלו
    expect(snap.transcript.length).toBe(2);
    const p50 = snap.liveTranscription?.latencyP50Ms;
    expect(p50).not.toBeNull();
    expect(p50).toBeDefined();
    expect(p50!).toBeLessThanOrEqual(800);

    // שלב 4: מנוע ההצעות ב-Gateway הפיק כרטיס התנגדות חי ושידר אותו ל-Overlay
    expect(snap.activeCard).not.toBeNull();
    expect(snap.activeCard?.output.type).toBe('objection');
    expect(snap.activeCard?.output.trace_id).toBeDefined();

    // AC-16: בקשת Ask AI דרך ה-Gateway עוקפת מגבלת קצב ומחזירה תשובה
    await controller.handleCommand({
      kind: 'ai:ask',
      question: 'איך עונים להתנגדות המחיר?',
      mode: 'context',
      limitToCurrentCall: true
    });
    expect(controller.getSnapshot().askAiHistory[0]?.question).toBe('איך עונים להתנגדות המחיר?');

    await controller.handleCommand({ kind: 'session:stop' });
    expect(controller.getSnapshot().liveTranscription?.connected).toBe(false);
    expect(capture.isRunning()).toBe(false);
  });
});
