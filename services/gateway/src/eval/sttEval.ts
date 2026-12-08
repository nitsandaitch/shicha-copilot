import {
  aggregateWer,
  computeWer,
  SpeechOnsetLatencyTracker,
  type SpeakerChannel,
  type STTProvider,
  type TranscriptEvent
} from '@shicha/shared';
import { ScriptedMockSTTProvider } from '../stt/scriptedMockProvider.js';

export interface LabeledCallUtterance {
  readonly id: string;
  readonly channel: SpeakerChannel;
  readonly referenceHe: string;
  readonly speechDurationMs: number;
}

/**
 * סט בדיקה קטן מתויג בעברית לשיחות מוקד מכירות (כולל code-switching, מספרים ומונחי מוצר) —
 * מאפשר אימות של צינור AC-11 (WER + תיוג דוברים לפי ערוץ) ו-AC-12 (חביון p50 <= 800ms).
 * בהרצה מול ספק אמיתי (Soniox/Deepgram) מחליפים את יצירת הגל הסינתטי בקובצי WAV אמיתיים.
 */
export const HEBREW_CALL_CENTER_MINI_DATASET: readonly LabeledCallUtterance[] = [
  {
    id: 'utt_01',
    channel: 'rep',
    referenceHe: 'שלום דניאל מדברת נועה משיחה יש לך שתי דקות',
    speechDurationMs: 1800
  },
  {
    id: 'utt_02',
    channel: 'customer',
    referenceHe: 'כן בטח אבל רק בקצרה כי יש לי ישיבה',
    speechDurationMs: 1800
  },
  {
    id: 'utt_03',
    channel: 'rep',
    referenceHe: 'במוקדים של שישים נציגים הסיכום האוטומטי חוסך כשלוש דקות אחרי כל שיחה',
    speechDurationMs: 2400
  },
  {
    id: 'utt_04',
    channel: 'customer',
    referenceHe: 'זה נשמע טוב אבל המחיר למושב קצת גבוה לנו כרגע',
    speechDurationMs: 2200
  },
  {
    id: 'utt_05',
    channel: 'rep',
    referenceHe: 'מה מסגרת התקציב שהגדרתם לרבעון הקרוב',
    speechDurationMs: 1600
  },
  {
    id: 'utt_06',
    channel: 'customer',
    referenceHe: 'אנחנו צריכים שזה יעבוד עם מאנדיי ועם הוואטסאפ של המוקד',
    speechDurationMs: 2200
  },
  {
    id: 'utt_07',
    channel: 'rep',
    referenceHe: 'אפשר להתחיל בפיילוט של שלושים יום לעשרה נציגים בלי התחייבות',
    speechDurationMs: 2200
  },
  {
    id: 'utt_08',
    channel: 'customer',
    referenceHe: 'תשלחי לי פרטים בוואטסאפ ואני אבדוק עם רונית מה IT',
    speechDurationMs: 2000
  }
];

export interface SttEvalReport {
  readonly providerName: string;
  readonly utterancesCount: number;
  readonly aggregateWer: number;
  readonly speakerTagAccuracy: number;
  readonly partialLatencyP50Ms: number | null;
  readonly partialLatencyP95Ms: number | null;
  readonly meetsAc11MiniSet: boolean;
  readonly meetsAc12Latency: boolean;
  readonly isSimulatedAudio: boolean;
}

function makeTonePcm16(durationMs: number, amplitude: number): Uint8Array {
  const sampleCount = Math.floor((16000 * durationMs) / 1000);
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * amplitude * 32767);
  }
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
}

/**
 * מריץ הערכת AC-11 (WER + דיוק תיוג ערוצים) ו-AC-12 (חביון תמלול חלקי) על סט שיחות מתויג.
 */
export async function runHebrewSttMiniEval(options?: {
  readonly provider?: STTProvider;
  readonly dataset?: readonly LabeledCallUtterance[];
  readonly keyterms?: readonly string[];
}): Promise<SttEvalReport> {
  const dataset = options?.dataset ?? HEBREW_CALL_CENTER_MINI_DATASET;
  const repScript = dataset.filter((u) => u.channel === 'rep').map((u) => u.referenceHe);
  const custScript = dataset.filter((u) => u.channel === 'customer').map((u) => u.referenceHe);

  const isSimulated = !options?.provider;
  const provider =
    options?.provider ??
    new ScriptedMockSTTProvider({
      script: { rep: repScript, customer: custScript },
      processingDelayMs: 60,
      msPerWord: 140,
      endpointSilenceMs: 400
    });

  const latency = new SpeechOnsetLatencyTracker();
  const finals: Record<SpeakerChannel, TranscriptEvent[]> = { rep: [], customer: [] };
  const allChannelsMatched: boolean[] = [];

  const createChannelHandler = (expectedChannel: SpeakerChannel) => (ev: TranscriptEvent): void => {
    allChannelsMatched.push(ev.channel === expectedChannel);
    latency.onTranscriptText(ev.channel, Date.now());
    if (ev.isFinal) {
      finals[expectedChannel].push(ev);
    }
  };

  const sessionId = `eval_${Date.now()}`;
  const keyterms = options?.keyterms ?? ['שיחה', 'מאנדיי', 'וואטסאפ', 'פיילוט', 'IT'];

  const [repStream, customerStream] = await Promise.all([
    provider.startStream({
      sessionId,
      channel: 'rep',
      language: 'he',
      sampleRateHz: 16000,
      keyterms,
      onTranscript: createChannelHandler('rep')
    }),
    provider.startStream({
      sessionId,
      channel: 'customer',
      language: 'he',
      sampleRateHz: 16000,
      keyterms,
      onTranscript: createChannelHandler('customer')
    })
  ]);

  const streams = { rep: repStream, customer: customerStream };
  const voiceFrame = makeTonePcm16(20, 0.25);
  const silenceFrame = makeTonePcm16(20, 0);

  for (const utt of dataset) {
    const stream = streams[utt.channel];
    const voiceFrames = Math.ceil(utt.speechDurationMs / 20);
    for (let i = 0; i < voiceFrames; i++) {
      latency.onAudioFrame(utt.channel, 0.25, Date.now());
      stream.sendPcm16(voiceFrame);
    }
    // 500ms שקט לסיום סגמנט
    for (let i = 0; i < 25; i++) {
      latency.onAudioFrame(utt.channel, 0, Date.now());
      stream.sendPcm16(silenceFrame);
    }
    await new Promise((r) => setTimeout(r, 90));
  }

  await Promise.all([repStream.close(), customerStream.close()]);

  const werResults = [];
  let repIdx = 0;
  let custIdx = 0;
  for (const utt of dataset) {
    const hyp =
      utt.channel === 'rep'
        ? (finals.rep[repIdx++]?.text ?? '')
        : (finals.customer[custIdx++]?.text ?? '');
    werResults.push(computeWer(utt.referenceHe, hyp));
  }

  const aggWer = aggregateWer(werResults);
  const speakerAcc =
    allChannelsMatched.length === 0
      ? 0
      : allChannelsMatched.filter(Boolean).length / allChannelsMatched.length;
  const latSummary = latency.summary();

  return {
    providerName: provider.name,
    utterancesCount: dataset.length,
    aggregateWer: aggWer,
    speakerTagAccuracy: speakerAcc,
    partialLatencyP50Ms: latSummary.p50Ms,
    partialLatencyP95Ms: latSummary.p95Ms,
    meetsAc11MiniSet: aggWer <= 0.15 && speakerAcc >= 0.98,
    meetsAc12Latency: latSummary.p50Ms !== null && latSummary.p50Ms <= 800,
    isSimulatedAudio: isSimulated
  };
}
