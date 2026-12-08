import type { SpeakerChannel } from './schemas.js';
import type { LatencySummary } from './liveProtocol.js';

// ============================================================================
// מדידת חביון תמלול (AC-12): מתחילת דיבור (VAD לפי RMS) ועד הופעת טקסט חלקי ראשון.
// משמש גם ב-Gateway (שעון שרת) וגם ב-Desktop (שעון לקוח, מקצה לקצה).
// ============================================================================

export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank]!;
}

/** RMS מנורמל (0..1) של PCM16 LE */
export function computePcm16Rms(pcm: Uint8Array | Int16Array): number {
  const samples =
    pcm instanceof Int16Array
      ? pcm
      : new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  if (samples.length === 0) {
    return 0;
  }
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] ?? 0) / 32768;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

export interface SpeechOnsetLatencyTrackerOptions {
  /** סף RMS מנורמל לזיהוי דיבור (זהה לסף ה-VAD של native-audio) */
  readonly rmsThreshold?: number;
  /** משך שקט שמסיים קטע דיבור */
  readonly minSilenceMs?: number;
  /** מספר דגימות מרבי שנשמר (חלון נע) */
  readonly maxSamples?: number;
}

interface ChannelVadState {
  inSpeech: boolean;
  lastVoiceMs: number;
  pendingOnsetMs: number | undefined;
}

export class SpeechOnsetLatencyTracker {
  private readonly rmsThreshold: number;
  private readonly minSilenceMs: number;
  private readonly maxSamples: number;
  private readonly samples: number[] = [];
  private readonly state: Record<SpeakerChannel, ChannelVadState> = {
    rep: { inSpeech: false, lastVoiceMs: 0, pendingOnsetMs: undefined },
    customer: { inSpeech: false, lastVoiceMs: 0, pendingOnsetMs: undefined }
  };

  public constructor(options: SpeechOnsetLatencyTrackerOptions = {}) {
    this.rmsThreshold = options.rmsThreshold ?? 0.015;
    this.minSilenceMs = options.minSilenceMs ?? 400;
    this.maxSamples = options.maxSamples ?? 2000;
  }

  /** @param frameStartMs זמן תחילת המסגרת לפי השעון המקומי של המודד */
  public onAudioFrame(channel: SpeakerChannel, rms: number, frameStartMs: number): void {
    const st = this.state[channel];
    if (rms >= this.rmsThreshold) {
      if (!st.inSpeech) {
        st.inSpeech = true;
        if (st.pendingOnsetMs === undefined) {
          st.pendingOnsetMs = frameStartMs;
        }
      }
      st.lastVoiceMs = frameStartMs;
    } else if (st.inSpeech && frameStartMs - st.lastVoiceMs >= this.minSilenceMs) {
      st.inSpeech = false;
    }
  }

  /** מחזיר את החביון (ms) אם זה הטקסט הראשון מאז תחילת דיבור, אחרת undefined */
  public onTranscriptText(channel: SpeakerChannel, nowMs: number): number | undefined {
    const st = this.state[channel];
    if (st.pendingOnsetMs === undefined) {
      return undefined;
    }
    const latency = Math.max(0, nowMs - st.pendingOnsetMs);
    st.pendingOnsetMs = undefined;
    this.samples.push(latency);
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
    return latency;
  }

  public summary(): LatencySummary {
    return {
      samples: this.samples.length,
      p50Ms: percentile(this.samples, 50),
      p95Ms: percentile(this.samples, 95)
    };
  }
}
