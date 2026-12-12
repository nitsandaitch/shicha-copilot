import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { loadGatewayConfig } from '../config.js';
import { createLlmProvider } from '../llm/factory.js';
import { GeminiLLMProvider } from '../llm/geminiProvider.js';

const servers: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

describe('GeminiLLMProvider — SSE streaming, responseSchema, PII redaction ו-factory', () => {
  it('שולח x-goog-api-key בכותרת (לא ב-URL), responseSchema, thinkingBudget=0, מסנן PII ומזרים text_he חלקי', async () => {
    let seenApiKey = '';
    let seenUrl = '';
    let seenBody: Record<string, unknown> | null = null;

    const jsonResponse = JSON.stringify({
      type: 'objection',
      title_he: 'התנגדות מחיר',
      text_he: 'המחיר במחירון כולל הטמעה ותמיכה בעברית — להראות לך איך זה חוסך שעות למוקד?',
      rationale_he: 'מיקוד בערך מתוך מחירון החברה',
      sources: [{ doc_id: 'doc_pricing', title: 'מחירון 2026.pdf', page: 2 }],
      playbook_updates: [{ field: 'budget', value: 'רגישות מחיר', evidence: 'יקר לנו' }],
      confidence: 0.92,
      ungrounded_warning: false
    });

    const server = createServer((req, res) => {
      seenApiKey = String(req.headers['x-goog-api-key'] ?? '');
      seenUrl = String(req.url ?? '');
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        seenBody = JSON.parse(body) as Record<string, unknown>;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });

        // הזרמת חלק thought (שאמור להיות מסונן) ואז חלוקת JSON ל-6 חתיכות SSE
        res.write(
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'internal reasoning', thought: true }] } }]
          })}\n\n`
        );

        const chunkSize = Math.ceil(jsonResponse.length / 6);
        let offset = 0;
        const sendNext = (): void => {
          if (offset >= jsonResponse.length) {
            res.write(
              `data: ${JSON.stringify({
                candidates: [{ finishReason: 'STOP', content: { parts: [] } }]
              })}\n\n`
            );
            res.end();
            return;
          }
          const slice = jsonResponse.slice(offset, offset + chunkSize);
          offset += chunkSize;
          res.write(
            `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ text: slice }] } }]
            })}\n\n`
          );
          setTimeout(sendNext, 10);
        };
        sendNext();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    servers.push({ close: () => new Promise((r) => server.close(() => r())) });

    const provider = new GeminiLLMProvider({
      apiKey: 'AIza-test-secret-key',
      liveModel: 'gemini-2.5-flash',
      deepModel: 'gemini-2.5-flash',
      baseUrl: `http://127.0.0.1:${port}`
    });

    const partials: string[] = [];
    let firstTokenTs = 0;

    const card = await provider.streamSuggestion(
      {
        traceId: 'tr_gemini_1',
        modelTier: 'live',
        triggerKind: 'objection',
        recentTranscript: [
          {
            channel: 'customer',
            speakerIndex: 0,
            text: 'הת״ז שלי 123456782 והמחיר יקר לנו',
            isFinal: true,
            timestampMs: Date.now(),
            traceId: 't1'
          }
        ],
        retrievedDocs: [
          {
            docId: 'doc_pricing',
            title: 'מחירון 2026.pdf',
            page: 2,
            snippet: 'כולל הטמעה ותמיכה בעברית'
          }
        ]
      },
      {
        onFirstToken: (ts) => {
          firstTokenTs = ts;
        },
        onPartialTextHe: (partial) => {
          partials.push(partial);
        }
      }
    );

    expect(seenApiKey).toBe('AIza-test-secret-key');
    expect(seenUrl).toBe('/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(seenUrl).not.toContain('AIza-test-secret-key');
    expect(seenBody).not.toBeNull();

    const genCfg = seenBody!['generationConfig'] as Record<string, unknown>;
    expect(genCfg['responseMimeType']).toBe('application/json');
    expect(genCfg['responseSchema']).toBeDefined();
    expect(genCfg['thinkingConfig']).toEqual({ thinkingBudget: 0 });

    expect(JSON.stringify(seenBody!['contents'])).not.toContain('123456782');
    expect(JSON.stringify(seenBody!['contents'])).toContain('[ת״ז הוסתרה]');

    expect(firstTokenTs).toBeGreaterThan(0);
    expect(partials.length).toBeGreaterThan(0);
    expect(card.type).toBe('objection');
    expect(card.sources[0]?.doc_id).toBe('doc_pricing');
    expect(card.sources[0]?.page).toBe(2);
  });

  it('מחזיר type:none נקי במקרה של SAFETY ומייצר GeminiLLMProvider דרך createLlmProvider', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write(
        `data: ${JSON.stringify({
          candidates: [{ finishReason: 'SAFETY' }]
        })}\n\n`
      );
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    servers.push({ close: () => new Promise((r) => server.close(() => r())) });

    const config = loadGatewayConfig({
      JWT_SECRET: 'test-jwt-secret-with-at-least-thirty-two-bytes',
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'AIza-factory-key',
      GEMINI_BASE_URL: `http://127.0.0.1:${port}`
    });
    const provider = createLlmProvider(config);
    expect(provider.name).toBe('google-gemini');

    const card = await provider.generateSuggestion({
      traceId: 'tr_gemini_safety',
      modelTier: 'live',
      recentTranscript: [],
      retrievedDocs: []
    });
    expect(card.type).toBe('none');
  });
});
