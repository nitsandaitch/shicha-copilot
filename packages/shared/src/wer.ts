// ============================================================================
// חישוב WER לעברית (AC-11): נרמול ניקוד, פיסוק, גרשיים ומקפים לפני השוואה.
// ============================================================================

const NIQQUD_AND_CANTILLATION = /[\u0591-\u05C7]/g;
const PUNCTUATION = /[.,!?;:"'()[\]{}«»…\u05BE\u05F3\u05F4\-–—/\\]/g;

export function normalizeHebrewForWer(text: string): string {
  return text
    .normalize('NFC')
    .replace(NIQQUD_AND_CANTILLATION, '')
    .replace(PUNCTUATION, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface WerResult {
  readonly wer: number;
  readonly substitutions: number;
  readonly deletions: number;
  readonly insertions: number;
  readonly referenceWords: number;
}

export function computeWer(reference: string, hypothesis: string): WerResult {
  const ref = normalizeHebrewForWer(reference).split(' ').filter(Boolean);
  const hyp = normalizeHebrewForWer(hypothesis).split(' ').filter(Boolean);

  // מטריצת Levenshtein עם מעקב אחר סוג השגיאה
  type Cell = { cost: number; s: number; d: number; i: number };
  let prev: Cell[] = Array.from({ length: hyp.length + 1 }, (_, j) => ({
    cost: j,
    s: 0,
    d: 0,
    i: j
  }));

  for (let r = 1; r <= ref.length; r++) {
    const cur: Cell[] = [{ cost: r, s: 0, d: r, i: 0 }];
    for (let h = 1; h <= hyp.length; h++) {
      const diag = prev[h - 1]!;
      const up = prev[h]!;
      const left = cur[h - 1]!;
      const same = ref[r - 1] === hyp[h - 1];
      const candidates: Cell[] = [
        { cost: diag.cost + (same ? 0 : 1), s: diag.s + (same ? 0 : 1), d: diag.d, i: diag.i },
        { cost: up.cost + 1, s: up.s, d: up.d + 1, i: up.i },
        { cost: left.cost + 1, s: left.s, d: left.d, i: left.i + 1 }
      ];
      cur.push(candidates.reduce((best, c) => (c.cost < best.cost ? c : best)));
    }
    prev = cur;
  }

  const last = prev[hyp.length]!;
  return {
    wer: ref.length === 0 ? (hyp.length === 0 ? 0 : 1) : last.cost / ref.length,
    substitutions: last.s,
    deletions: last.d,
    insertions: last.i,
    referenceWords: ref.length
  };
}

/** WER מצטבר (מיקרו-ממוצע לפי מספר מילים) על סט שיחות */
export function aggregateWer(results: readonly WerResult[]): number {
  const words = results.reduce((a, r) => a + r.referenceWords, 0);
  if (words === 0) {
    return 0;
  }
  const errors = results.reduce((a, r) => a + r.substitutions + r.deletions + r.insertions, 0);
  return errors / words;
}
