import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { ClaudeLLMProvider } from '../llm/claudeProvider.js';
import { extractPartialSuggestionFromJsonStream } from '../llm/claudeSchema.js';

const servers: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

describe('ClaudeLLMProvider — SSE streaming, output_config json_schema, Prompt Caching וביטול מיידי', () => {
  it('שולח x-api-key, output_config.format, cache_control, מסנן PII ומזרים text_he חלקי תוך כדי SSE', async () => {
    let seenApiKey = '';
    let seenBody: Record<string, unknown> | null = null;

    const jsonResponse = JSON.stringify({
      type: 'objection',
      title_he: 'התנגדות מחיר',
      text_he: 'זה מעל התקציב שהגדרתם לרבעון או מעל הערך שאתם רואים?',
      rationale_he: 'בירור תקציב מול ערך',
      sources: [{ doc_id: 'doc_1', title: 'מחירון 2026.pdf', page: 3 }],
      playbook_updates: [{ field: 'budget', value: 'רגישות מחיר', evidence: 'יקר לנו' }],
      confidence: 0.94,
      ungrounded_warning: false
    });

    const server = createServer((req, res) => {
      seenApiKey = String(req.headers['x-api-key'] ?? '');
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        seenBody = JSON.parse(body) as Record<string, unknown>;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });

        // פיצול ל-6 חתיכות SSE כדי לדמות הזרמת טוקנים אמיתית
        const chunkSize = Math.ceil(jsonResponse.length / 6);
        let offset = 0;
        const sendNext = (): void => {
          if (offset >= jsonResponse.length) {
            res.write(
              `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })}\n\n`
            );
            res.end();
            return;
          }
          const slice = jsonResponse.slice(offset, offset + chunkSize);
          offset += chunkSize;
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: 'content_block_delta',
              delta: { type: 'text_delta', text: slice }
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

    const provider = new ClaudeLLMProvider({
      apiKey: 'sk-ant-test-123',
      liveModel: 'claude-haiku-4-5',
      deepModel: 'claude-sonnet-4-5',
      baseUrl: `http://127.0.0.1:${port}`
    });

    const partials: string[] = [];
    let firstTokenTs = 0;

    const card = await provider.streamSuggestion(
      {
        traceId: 'tr_claude_1',
        modelTier: 'live',
        triggerKind: 'objection',
        recentTranscript: [
          {
            channel: 'customer',
            speakerIndex: 0,
            text: 'הת״ז שלי 123456782 והמחיר קצת יקר לנו',
            isFinal: true,
            timestampMs: Date.now(),
            traceId: 't1'
          }
        ],
        retrievedDocs: [
          { docId: 'doc_1', title: 'מחירון 2026.pdf', page: 3, snippet: 'מסלול Team 149 ש״ח' }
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

    expect(seenApiKey).toBe('sk-ant-test-123');
    expect(seenBody).not.toBeNull();
    expect(seenBody!['model']).toBe('claude-haiku-4-5');
    expect(seenBody!['stream']).toBe(true);
    expect(JSON.stringify(seenBody!['system'])).toContain('ephemeral');
    expect(JSON.stringify(seenBody!['output_config'])).toContain('json_schema');
    // וידוא ש-PII סונן לפני שליחה ל-Anthropic
    expect(JSON.stringify(seenBody!['messages'])).not.toContain('123456782');
    expect(JSON.stringify(seenBody!['messages'])).toContain('[ת״ז הוסתרה]');

    expect(firstTokenTs).toBeGreaterThan(0);
    expect(partials.length).toBeGreaterThan(0);
    expect(card.type).toBe('objection');
    expect(card.sources[0]?.doc_id).toBe('doc_1');
  });

  it('מחלץ text_he חלקי תקין מתוך JSON שזורם חלקית', () => {
    const partial = extractPartialSuggestionFromJsonStream(
      '{"type":"doc_answer","title_he":"מחירון","text_he":"מסלול Team עולה 149'
    );
    expect(partial.type).toBe('doc_answer');
    expect(partial.textHe).toBe('מסלול Team עולה 149');
  });
});
