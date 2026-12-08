import type { SpeakerChannel, TranscriptEvent } from '@shicha/shared';

export interface CompletedTurn {
  readonly channel: SpeakerChannel;
  readonly text: string;
  readonly isFinal: boolean;
  readonly segmentId: string;
  readonly timestampMs: number;
  readonly traceId: string;
}

export interface TurnDetectorOptions {
  /** חלון תמלול חי בשניות (ברירת מחדל 90 שנ' לפי סעיף 6.4.3) */
  readonly windowMs?: number;
  /** חלון חישוב יחס דיבור (ברירת מחדל 2 דקות = 120,000ms לפי AC-18) */
  readonly talkRatioWindowMs?: number;
}

interface StoredSegment {
  readonly segmentId: string;
  readonly channel: SpeakerChannel;
  text: string;
  isFinal: boolean;
  timestampMs: number;
  readonly traceId: string;
  wordCount: number;
}

/**
 * מזהה תורות שיחה, מנהל חלון נע של 90 שניות + תקציר מתגלגל של מה שקדם (סעיף 6.4.3),
 * ומחשב יחס דיבור ב-2 הדקות האחרונות (AC-18: התראה מעל 65%).
 */
export class TurnDetector {
  private readonly windowMs: number;
  private readonly talkRatioWindowMs: number;
  private readonly segments: StoredSegment[] = [];
  private rollingSummaryParts: string[] = [];

  public constructor(options: TurnDetectorOptions = {}) {
    this.windowMs = options.windowMs ?? 90_000;
    this.talkRatioWindowMs = options.talkRatioWindowMs ?? 120_000;
  }

  public ingest(event: TranscriptEvent): CompletedTurn {
    const segmentId = event.segmentId ?? `${event.channel}-${event.traceId}`;
    const wordCount = countWords(event.text);
    const existing = this.segments.find((s) => s.segmentId === segmentId);

    if (existing) {
      existing.text = event.text;
      existing.isFinal = event.isFinal;
      existing.timestampMs = event.timestampMs;
      existing.wordCount = wordCount;
    } else {
      this.segments.push({
        segmentId,
        channel: event.channel,
        text: event.text,
        isFinal: event.isFinal,
        timestampMs: event.timestampMs,
        traceId: event.traceId,
        wordCount
      });
    }

    this.compactOldSegments(event.timestampMs);

    return {
      channel: event.channel,
      text: event.text,
      isFinal: event.isFinal,
      segmentId,
      timestampMs: event.timestampMs,
      traceId: event.traceId
    };
  }

  public getRecentTranscript(nowMs: number): TranscriptEvent[] {
    const cutoff = nowMs - this.windowMs;
    return this.segments
      .filter((s) => s.timestampMs >= cutoff)
      .map((s) => ({
        channel: s.channel,
        speakerIndex: 0,
        text: s.text,
        isFinal: s.isFinal,
        timestampMs: s.timestampMs,
        traceId: s.traceId,
        segmentId: s.segmentId
      }));
  }

  public getRollingSummaryHe(): string {
    return this.rollingSummaryParts.join(' | ');
  }

  /**
   * יחס דיבור של הנציג ב-2 הדקות האחרונות (AC-18).
   * מחזיר גם totalWords כדי למנוע התראות שווא כשנאמרו רק מילים בודדות.
   */
  public getTalkRatioStats(nowMs: number): {
    readonly repPct: number;
    readonly repWords: number;
    readonly customerWords: number;
    readonly totalWords: number;
    readonly windowSpanMs: number;
  } {
    const cutoff = nowMs - this.talkRatioWindowMs;
    let repWords = 0;
    let customerWords = 0;
    let minTs = nowMs;

    for (const seg of this.segments) {
      if (seg.timestampMs < cutoff) {
        continue;
      }
      if (seg.timestampMs < minTs) {
        minTs = seg.timestampMs;
      }
      if (seg.channel === 'rep') {
        repWords += seg.wordCount;
      } else {
        customerWords += seg.wordCount;
      }
    }

    const totalWords = repWords + customerWords;
    const repPct = totalWords === 0 ? 50 : Math.round((repWords / totalWords) * 100);
    return {
      repPct,
      repWords,
      customerWords,
      totalWords,
      windowSpanMs: Math.max(0, nowMs - minTs)
    };
  }

  private compactOldSegments(nowMs: number): void {
    const archiveCutoff = nowMs - Math.max(this.windowMs, this.talkRatioWindowMs);
    while (this.segments.length > 0 && this.segments[0]!.timestampMs < archiveCutoff) {
      const removed = this.segments.shift()!;
      if (removed.isFinal && removed.text.trim().length > 0) {
        const speaker = removed.channel === 'customer' ? 'לקוח' : 'אני';
        this.rollingSummaryParts.push(`${speaker}: ${removed.text.slice(0, 70)}`);
        if (this.rollingSummaryParts.length > 12) {
          this.rollingSummaryParts = this.rollingSummaryParts.slice(-12);
        }
      }
    }
  }
}

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}
