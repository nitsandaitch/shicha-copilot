import net from 'node:net';

export interface ExtractedPage {
  readonly page: number;
  readonly text: string;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /\.local$/i,
  /\.internal$/i
];

export function assertSafeExternalUrl(rawUrl: string, allowPrivateNetwork = false): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('מותר לייבא רק כתובות HTTP או HTTPS');
  }
  if (!allowPrivateNetwork) {
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
      throw new Error('ייבוא URL לרשת מקומית או פרטית חסום מטעמי אבטחה (SSRF)');
    }
    if (net.isIPv6(host) && (host === '::1' || host.toLowerCase().startsWith('fe80:'))) {
      throw new Error('ייבוא URL לכתובת IPv6 מקומית חסום מטעמי אבטחה (SSRF)');
    }
  }
  return parsed;
}

/** חילוץ עמודים מקובץ TXT או Markdown תוך שמירה על מספר עמודים (פיצול לפי \f אם קיים) */
export function extractPagesFromTxtOrMd(rawText: string, sourceType: 'txt' | 'md'): ExtractedPage[] {
  const normalized = rawText.normalize('NFC').replace(/\r\n/g, '\n');
  const rawPages = normalized.split('\f');
  const pages: ExtractedPage[] = [];

  for (let i = 0; i < rawPages.length; i++) {
    let text = rawPages[i] ?? '';
    if (sourceType === 'md') {
      text = text
        .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z0-9_-]*\n?/g, '').trim())
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/[*_`~]/g, '');
    }
    text = text
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (text.length > 0) {
      pages.push({ page: i + 1, text });
    }
  }

  return pages;
}

/**
 * חילוץ טקסט עמוד-אחר-עמוד מתוך PDF באמצעות pdfjs-dist (ללא תלות native או canvas).
 * שומר על מספרי עמודים מדויקים לטובת ציטוט מקורות בכרטיס (AC-15).
 */
export async function extractPagesFromPdf(pdfBytes: Uint8Array): Promise<ExtractedPage[]> {
  if (pdfBytes.byteLength === 0) {
    throw new Error('קובץ ה-PDF ריק');
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0
  });

  const doc = await loadingTask.promise;
  const pages: ExtractedPage[] = [];

  try {
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const parts: string[] = [];
      for (const item of content.items) {
        if ('str' in item && typeof item.str === 'string') {
          const piece = item.str.trim();
          if (piece) {
            parts.push(piece);
          }
          if ('hasEOL' in item && item.hasEOL) {
            parts.push('\n');
          }
        }
      }
      const text = parts
        .join(' ')
        .replace(/\s*\n\s*/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .normalize('NFC')
        .trim();

      if (text.length > 0) {
        pages.push({ page: pageNum, text });
      }
    }
  } finally {
    await doc.destroy();
  }

  return pages;
}

/** חילוץ טקסט נקי מתוך HTML (עמוד אינטרנט) */
export function extractTextFromHtml(html: string): { readonly title: string; readonly text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = decodeHtmlEntities(titleMatch?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim();

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeHtmlEntities(stripped)
    .normalize('NFC')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text };
}

export async function extractPagesFromUrl(
  rawUrl: string,
  options?: {
    readonly allowPrivateNetwork?: boolean;
    readonly timeoutMs?: number;
    readonly maxBytes?: number;
    readonly fetchImpl?: typeof fetch;
  }
): Promise<{ readonly title: string; readonly pages: ExtractedPage[] }> {
  const safeUrl = assertSafeExternalUrl(rawUrl, options?.allowPrivateNetwork ?? false);
  const fetchFn = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 8000);

  try {
    const res = await fetchFn(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'user-agent': 'Shicha-KnowledgeIndexer/1.0 (+he-IL)',
        accept: 'text/html, text/plain, text/markdown, application/pdf;q=0.9'
      },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`הורדת ה-URL נכשלה (HTTP ${res.status})`);
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const maxBytes = options?.maxBytes ?? 2_000_000;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`תוכן ה-URL חורג ממגבלת הגודל (${Math.round(maxBytes / 1024)}KB)`);
    }

    if (contentType.includes('application/pdf') || safeUrl.pathname.toLowerCase().endsWith('.pdf')) {
      const pages = await extractPagesFromPdf(buf);
      return { title: safeUrl.pathname.split('/').pop() || safeUrl.hostname, pages };
    }

    const decoded = new TextDecoder('utf-8').decode(buf);
    if (contentType.includes('text/html') || /<html|<body|<p>/i.test(decoded.slice(0, 500))) {
      const { title, text } = extractTextFromHtml(decoded);
      return {
        title: title || safeUrl.hostname,
        pages: text ? [{ page: 1, text }] : []
      };
    }

    const pages = extractPagesFromTxtOrMd(decoded, 'txt');
    return { title: safeUrl.pathname.split('/').pop() || safeUrl.hostname, pages };
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCharCode(Number(dec)));
}
