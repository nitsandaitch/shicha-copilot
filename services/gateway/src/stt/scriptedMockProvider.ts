import {
  computePcm16Rms,
  type STTProvider,
  type STTSessionConfig,
  type STTStream
} from '@shicha/shared';

/**
 * ספק STT מדומה "סטרימינג אמיתי" לפיתוח ובדיקות ללא מפתחות (כלל 7):
 * - מזהה דיבור לפי אנרגיית השמע שנשלחת בפועל (לא לפי ספירת מסגרות)
 * - חושף מילים מתסריט עברי בהדרגה (partial) לפי משך הדיבור
 * - מסיים סגמנט (final) אחרי שקט של endpointSilenceMs
 * - מדמה חביון עיבוד/רשת של processingDelayMs לכל תוצאה
 */

export const DEFAULT_MOCK_SCRIPT: Record<'rep' | 'customer', readonly string[]> = {
  rep: [
    'שלום דניאל, מדברת נועה משיחה, יש לך שתי דקות?',
    'במוקדים של שישים נציגים הסיכום האוטומטי חוסך כשלוש דקות אחרי כל שיחה',
    'מה מסגרת התקציב שהגדרתם לרבעון הקרוב?',
    'אפשר להתחיל בפיילוט של שלושים יום לעשרה נציגים בלי התחייבות'
  ],
  customer: [
    'כן בטח, אבל רק בקצרה כי יש לי ישיבה',
    'זה נשמע טוב, אבל המחיר למושב קצת גבוה לנו כרגע',
    'אנחנו צריכים שזה יעבוד עם מאנדיי ועם הוואטסאפ של המוקד',
    'תשלחי לי פרטים בוואטסאפ ואני אבדוק עם רונית מה-IT'
  ]
};

export interface ScriptedMockSTTOptions {
  readonly script?: Record<'rep' | 'customer', readonly string[]>;
  readonly rmsThreshold?: number;
  /** כל כמה ms של דיבור נחשפת מילה נוספת */
  readonly msPerWord?: number;
  readonly endpointSilenceMs?: number;
  readonly processingDelayMs?: number;
  readonly now?: () => number;
}

export class ScriptedMockSTTProvider implements STTProvider {
  public readonly name = 'mock-stt-streaming';
  private readonly opts: Required<Omit<ScriptedMockSTTOptions, 'now'>> & { now: () => number };

  public constructor(options: ScriptedMockSTTOptions = {}) {
    this.opts = {
      script: options.script ?? DEFAULT_MOCK_SCRIPT,
      rmsThreshold: options.rmsThreshold ?? 0.015,
      msPerWord: options.msPerWord ?? 220,
      endpointSilenceMs: options.endpointSilenceMs ?? 500,
      processingDelayMs: options.processingDelayMs ?? 180,
      now: options.now ?? Date.now
    };
  }

  public async startStream(config: STTSessionConfig): Promise<STTStream> {
    const { script, rmsThreshold, msPerWord, endpointSilenceMs, processingDelayMs, now } = this.opts;
    const lines = script[config.channel];
    let lineIdx = 0;
    let segmentSeq = 0;
    let speechMs = 0;
    let silenceMs = 0;
    let inSegment = false;
    let revealedWords = 0;
    let closed = false;
    const timers = new Set<NodeJS.Timeout>();

    const deliver = (text: string, isFinal: boolean, seq: number): void => {
      const t = setTimeout(() => {
        timers.delete(t);
        if (closed && !isFinal) {
          return;
        }
        config.onTranscript({
          channel: config.channel,
          speakerIndex: 0,
          text,
          isFinal,
          timestampMs: now(),
          traceId: `${config.sessionId}:${config.channel}:${seq}`,
          segmentId: `${config.sessionId}-${config.channel}-mk${seq}`
        });
      }, processingDelayMs);
      timers.add(t);
    };

    const currentWords = (): string[] => (lines[lineIdx % lines.length] ?? '').split(' ');

    const finalizeSegment = (): void => {
      if (!inSegment) {
        return;
      }
      deliver(currentWords().join(' '), true, segmentSeq);
      inSegment = false;
      speechMs = 0;
      revealedWords = 0;
      segmentSeq += 1;
      lineIdx += 1;
    };

    return {
      sendPcm16(chunk: Uint8Array): void {
        if (closed || chunk.byteLength === 0) {
          return;
        }
        const frameMs = (chunk.byteLength / 2 / 16000) * 1000;
        const rms = computePcm16Rms(chunk);
        if (rms >= rmsThreshold) {
          inSegment = true;
          silenceMs = 0;
          speechMs += frameMs;
          const words = currentWords();
          const target = Math.min(words.length, Math.max(1, Math.floor(speechMs / msPerWord)));
          if (target > revealedWords) {
            revealedWords = target;
            deliver(words.slice(0, revealedWords).join(' '), false, segmentSeq);
          }
        } else if (inSegment) {
          silenceMs += frameMs;
          if (silenceMs >= endpointSilenceMs) {
            finalizeSegment();
          }
        }
      },
      async close(): Promise<void> {
        finalizeSegment();
        await new Promise((r) => setTimeout(r, processingDelayMs + 5));
        closed = true;
        for (const t of timers) {
          clearTimeout(t);
        }
        timers.clear();
      }
    };
  }
}
