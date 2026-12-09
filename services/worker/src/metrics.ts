import type { CallMetrics, TranscriptEvent } from '@shicha/shared';

/**
 * חישוב מדדי שיחה אובייקטיביים מהתמלול הדו-ערוצי (סעיף 6.5):
 * יחס דיבור, מונולוג ארוך ביותר בשניות, קצב מילים לדקה (WPM) ומספר קטעי תמלול סופיים.
 */
export function computeCallMetrics(
  transcript: readonly TranscriptEvent[],
  overrideDurationSeconds?: number
): CallMetrics {
  const finals = transcript.filter((e) => e.isFinal && e.text.trim().length > 0);
  const segments = finals.length > 0 ? finals : transcript.filter((e) => e.text.trim().length > 0);

  if (segments.length === 0) {
    return {
      totalSegments: 0,
      durationSeconds: overrideDurationSeconds ?? 0,
      repTalkPct: 50,
      customerTalkPct: 50,
      longestMonologueSeconds: 0,
      repWpm: 0
    };
  }

  let repWords = 0;
  let customerWords = 0;
  let currentRepStreakWords = 0;
  let longestRepStreakWords = 0;

  for (const seg of segments) {
    const words = seg.text.trim().split(/\s+/).filter(Boolean).length;
    if (seg.channel === 'rep') {
      repWords += words;
      currentRepStreakWords += words;
      if (currentRepStreakWords > longestRepStreakWords) {
        longestRepStreakWords = currentRepStreakWords;
      }
    } else {
      customerWords += words;
      currentRepStreakWords = 0;
    }
  }

  const totalWords = repWords + customerWords;
  const repTalkPct = totalWords > 0 ? Math.round((repWords / totalWords) * 100) : 50;
  const customerTalkPct = 100 - repTalkPct;

  const timestamps = segments.map((s) => s.timestampMs).sort((a, b) => a - b);
  const rawSpanSec =
    timestamps.length >= 2
      ? Math.max(1, Math.round((timestamps[timestamps.length - 1]! - timestamps[0]!) / 1000))
      : Math.max(10, Math.round((totalWords / 130) * 60));

  const durationSeconds = overrideDurationSeconds ?? rawSpanSec;
  // קצב דיבור ישראלי ממוצע ≈ 130 מילים לדקה (≈ 2.15 מילים/שנייה)
  const longestMonologueSeconds = Math.round(longestRepStreakWords / 2.15);
  const repTalkMinutes = Math.max(0.15, (durationSeconds * (repTalkPct / 100)) / 60);
  const repWpm = Math.round(repWords / repTalkMinutes);

  return {
    totalSegments: segments.length,
    durationSeconds,
    repTalkPct,
    customerTalkPct,
    longestMonologueSeconds,
    repWpm
  };
}
