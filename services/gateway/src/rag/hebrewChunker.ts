import type { ExtractedPage } from './extractors.js';

export interface KnowledgeChunkDraft {
  readonly chunkIndex: number;
  readonly page: number;
  readonly content: string;
}

export interface HebrewChunkerOptions {
  /** אורך יעד של מקטע בתווים (ברירת מחדל 520 ≈ 85–110 מילים בעברית) */
  readonly maxChars?: number;
  /** חפיפה בין מקטעים סמוכים בתווים לשמירת הקשר בין משפטים */
  readonly overlapChars?: number;
}

const HEBREW_NIQQUD = /[\u0591-\u05C7]/g;

/**
 * מפרק מסמך עברי (אחרי חילוץ עמודים) למקטעים (Chunks) מאוזנים:
 * - מנרמל Unicode NFC ומנקה ניקוד מיותר תוך שמירה על מספרים, מחירים ומונחים באנגלית
 * - מכבד גבולות פסקה ומשפט (. ! ? :) ולא קוטע מילה באמצע
 * - שומר על מספר עמוד (`page`) מדויק לכל מקטע לצורך ציטוט מקורות בכרטיס (AC-15)
 */
export function chunkHebrewPages(
  pages: readonly ExtractedPage[],
  options: HebrewChunkerOptions = {}
): KnowledgeChunkDraft[] {
  const maxChars = Math.max(120, options.maxChars ?? 520);
  const overlapChars = Math.min(Math.floor(maxChars / 2), Math.max(0, options.overlapChars ?? 90));

  const chunks: KnowledgeChunkDraft[] = [];
  let globalIndex = 0;

  for (const page of pages) {
    const cleanPage = page.text
      .normalize('NFC')
      .replace(HEBREW_NIQQUD, '')
      .replace(/[ \t]+/g, ' ')
      .trim();

    if (!cleanPage) {
      continue;
    }

    const paragraphs = cleanPage
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    const units: string[] = [];
    for (const para of paragraphs) {
      if (para.length <= maxChars) {
        units.push(para);
      } else {
        const sentences = splitHebrewSentences(para);
        for (const s of sentences) {
          if (s.length <= maxChars) {
            units.push(s);
          } else {
            // פיצול לפי מילים אם משפט יחיד ארוך מ-maxChars
            units.push(...splitLongTextByWords(s, maxChars));
          }
        }
      }
    }

    let current = '';
    for (const unit of units) {
      if (!current) {
        current = unit;
        continue;
      }
      if (current.length + 1 + unit.length <= maxChars) {
        current = `${current}\n${unit}`;
      } else {
        chunks.push({
          chunkIndex: globalIndex++,
          page: page.page,
          content: current.trim()
        });
        const overlap = extractWordSafeSuffix(current, overlapChars);
        current = overlap && overlap.length + 1 + unit.length <= maxChars ? `${overlap} ${unit}` : unit;
      }
    }

    if (current.trim().length > 0) {
      chunks.push({
        chunkIndex: globalIndex++,
        page: page.page,
        content: current.trim()
      });
    }
  }

  return chunks;
}

function splitHebrewSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [text];
}

function splitLongTextByWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let buf = '';
  for (const w of words) {
    if (!buf) {
      buf = w;
    } else if (buf.length + 1 + w.length <= maxChars) {
      buf = `${buf} ${w}`;
    } else {
      out.push(buf);
      buf = w;
    }
  }
  if (buf) {
    out.push(buf);
  }
  return out;
}

function extractWordSafeSuffix(text: string, targetChars: number): string {
  if (targetChars <= 0 || text.length <= targetChars) {
    return targetChars <= 0 ? '' : text;
  }
  const slice = text.slice(-targetChars);
  const firstSpace = slice.indexOf(' ');
  return firstSpace >= 0 ? slice.slice(firstSpace + 1).trim() : slice.trim();
}
