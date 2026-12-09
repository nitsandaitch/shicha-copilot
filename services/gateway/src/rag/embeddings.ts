import type { EmbeddingProvider } from '@shicha/shared';

export const DEFAULT_EMBEDDING_DIMENSIONS = 384;

const HEBREW_NIQQUD = /[\u0591-\u05C7]/g;
const HEBREW_STOPWORDS = new Set([
  'של', 'על', 'עם', 'את', 'זה', 'זו', 'אבל', 'גם', 'כי', 'או', 'אם', 'לא', 'כן',
  'מה', 'איך', 'כמה', 'האם', 'לי', 'לנו', 'אתם', 'יש', 'אין', 'לכם', 'שלכם', 'אל',
  'הוא', 'היא', 'הם', 'הן', 'אני', 'אנחנו', 'כדי', 'רק', 'כל', 'בין', 'אצל', 'the',
  'and', 'for', 'with', 'that', 'this', 'are', 'from'
]);

/**
 * טוקניזציה עברית/אנגלית (כולל קילוף אותיות יחס וחיבור ו/ה/ב/ל/מ/כ/ש וקילוף סיומת רבים בסיסית)
 * המשמשת הן ל-BM25 והן לווקטורי ה-Embedding המקומיים.
 */
export function tokenizeHebrewMultilingual(text: string): string[] {
  const cleaned = text
    .normalize('NFC')
    .replace(HEBREW_NIQQUD, '')
    .toLowerCase()
    .replace(/[.,!?;:"'״׳()[\]{}«»\-–—/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return [];
  }

  const out: string[] = [];
  for (const raw of cleaned.split(' ')) {
    if (raw.length < 2 || HEBREW_STOPWORDS.has(raw)) {
      continue;
    }
    // קילוף תחילית עברית (ו/ה/ב/ל/מ/כ/ש) תוך שמירה על המילה המקורית אם היא קצרה
    const stripped = raw.replace(/^[והבלמכש](?=[א-ת]{3,})/, '');
    if (!HEBREW_STOPWORDS.has(stripped)) {
      out.push(stripped);
    }
    // תמיכה בשורשים קרובים (למשל הקלטות/הקלטה, מושבים/מושב, מחירון/מחיר)
    if (/^[א-ת]{4,}$/.test(stripped)) {
      const stem = stripped.replace(/(ים|ות|ון)$/, '');
      if (stem.length >= 3 && stem !== stripped) {
        out.push(stem);
      }
    }
  }
  return out;
}

/**
 * ספק Embeddings רב-לשוני מקומי ודטרמיניסטי (384 ממדים, כלל 7 — עובד אופליין ללא מפתח):
 * משלב signed feature hashing של מילים מנורמלות + character 3-grams בעברית ואנגלית
 * לתפיסת קרבה מורפולוגית ("מתקינים" ↔ "התקנה", "עלות/מחיר" ↔ "מחירון").
 */
export class MultilingualMockEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'mock-multilingual-embed-384';
  public readonly dimensions: number;

  public constructor(dimensions = DEFAULT_EMBEDDING_DIMENSIONS) {
    this.dimensions = dimensions;
  }

  public async embed(texts: readonly string[]): Promise<number[][]> {
    return texts.map((text) => embedSingleLocal(text, this.dimensions));
  }
}

export interface HttpEmbeddingProviderOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly dimensions?: number;
  readonly fetchImpl?: typeof fetch;
}

/**
 * ספק Embeddings רב-לשוני חיצוני תואם OpenAI/Voyage (`POST /v1/embeddings`),
 * עם נרמול ל-384 ממדים להתאמה לסכמת pgvector.
 */
export class HttpEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'http-multilingual-embed';
  public readonly dimensions: number;
  private readonly opts: HttpEmbeddingProviderOptions;

  public constructor(options: HttpEmbeddingProviderOptions) {
    if (!options.apiKey) {
      throw new Error('EMBEDDING_API_KEY חסר להפעלת HttpEmbeddingProvider');
    }
    this.opts = options;
    this.dimensions = options.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS;
  }

  public async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const baseUrl = (this.opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    const fetchFn = this.opts.fetchImpl ?? fetch;
    const res = await fetchFn(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.opts.apiKey}`
      },
      body: JSON.stringify({
        model: this.opts.model ?? 'text-embedding-3-small',
        input: texts,
        dimensions: this.dimensions
      })
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Embedding API failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      data?: readonly { readonly embedding: number[]; readonly index: number }[];
    };
    const sorted = [...(data.data ?? [])].sort((a, b) => a.index - b.index);
    return sorted.map((item) => normalizeToDimensions(item.embedding, this.dimensions));
  }
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function formatPgVector(vec: readonly number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : 0)).join(',')}]`;
}

function embedSingleLocal(text: string, dims: number): number[] {
  const vec = new Float64Array(dims);
  const tokens = tokenizeHebrewMultilingual(text);

  for (const tok of tokens) {
    addFeature(vec, `w:${tok}`, 2.0);
    // char 3-grams לשורשים עבריים והטיות
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        addFeature(vec, `g:${tok.slice(i, i + 3)}`, 0.7);
      }
    }
  }

  return normalizeFloat64(vec);
}

function addFeature(vec: Float64Array, feature: string, weight: number): void {
  const h = fnv1a32(feature);
  const idx = h % vec.length;
  const sign = (h & 1) === 0 ? 1 : -1;
  vec[idx] = (vec[idx] ?? 0) + sign * weight;
}

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function normalizeFloat64(vec: Float64Array): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = norm > 0 ? (vec[i] ?? 0) / norm : 0;
  }
  return out;
}

function normalizeToDimensions(raw: readonly number[], dims: number): number[] {
  const arr = new Float64Array(dims);
  for (let i = 0; i < Math.min(raw.length, dims); i++) {
    arr[i] = raw[i] ?? 0;
  }
  return normalizeFloat64(arr);
}
