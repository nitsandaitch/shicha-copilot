import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  encodeAudioFrame,
  ServerMessageSchema,
  type ServerMessage
} from '@shicha/shared';
import { loadGatewayConfig } from '../config.js';
import { UNGROUNDED_TITLE_HE } from '../orchestrator/guardrails.js';
import { assertSafeExternalUrl } from '../rag/extractors.js';
import { chunkHebrewPages } from '../rag/hebrewChunker.js';
import { KnowledgeBaseService } from '../rag/knowledgeService.js';
import { startGatewayServer, type RunningGatewayServer } from '../server.js';
import { ScriptedMockSTTProvider } from '../stt/scriptedMockProvider.js';

const servers: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

/** יוצר קובץ PDF תקני מינימלי עם טקסט אמיתי לבדיקת חילוץ pdfjs-dist */
function buildMinimalPdf(textLines: readonly string[]): Buffer {
  const escaped = textLines.map((l) => l.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'));
  const streamOps = escaped
    .map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${line}) Tj ET`)
    .join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamOps, 'utf8')} >>\nstream\n${streamOps}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function makeVoicePcm16(durationMs: number, amplitude = 0.25): Uint8Array {
  const n = Math.floor((16000 * durationMs) / 1000);
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * 330 * i) / 16000) * amplitude * 32767);
  }
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
}

describe('Knowledge Base & Hybrid RAG — PDF/TXT/MD/URL, Hebrew Chunking, AC-15 ובידוד דיירים (RLS)', () => {
  it('מחלץ PDF (pdfjs-dist), Markdown עברי עם ניקוד ו-URL מאובטח (וחוסם SSRF)', async () => {
    // 1. חסימת SSRF על כתובות מקומיות/פרטיות/metadata
    expect(() => assertSafeExternalUrl('http://127.0.0.1:4000/secret')).toThrow();
    expect(() => assertSafeExternalUrl('http://169.254.169.254/latest/meta-data/')).toThrow();
    expect(() => assertSafeExternalUrl('file:///etc/passwd')).toThrow();
    expect(assertSafeExternalUrl('https://docs.example.co.il/pricing').hostname).toBe('docs.example.co.il');

    // 2. Hebrew chunking עם שמירת מספרי עמודים וניקוי ניקוד
    const chunks = chunkHebrewPages(
      [
        {
          page: 1,
          text: 'מְחִירוֹן אִרְגּוּנִי 2026.\n\nמסלול Team ל-50 מושבים עולה 149 ש״ח למושב וכולל פיילוט 30 יום.'
        },
        {
          page: 2,
          text: 'התקנת MSI שקטה ל-Windows דרך Intune או GPO ללא הרשאות אדמין לנציג.'
        }
      ],
      { maxChars: 140, overlapChars: 30 }
    );
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.some((c) => c.page === 1 && c.content.includes('149'))).toBe(true);
    expect(chunks.some((c) => c.page === 2 && c.content.includes('Intune'))).toBe(true);

    // 3. חילוץ PDF אמיתי + ייבוא HTML מ-URL מקומי (עם allowPrivateUrlImport לבדיקה)
    const htmlSrv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<html><head><title>מדיניות אבטחה</title></head><body><h1>תיקון 13</h1><p>אין שמירת קובצי אודיו לעולם. תמלולים מוצפנים בישראל.</p></body></html>'
      );
    });
    await new Promise<void>((resolve) => htmlSrv.listen(0, '127.0.0.1', resolve));
    const addr = htmlSrv.address();
    const htmlPort = typeof addr === 'object' && addr ? addr.port : 0;
    servers.push({ close: () => new Promise((r) => htmlSrv.close(() => r())) });

    const kb = new KnowledgeBaseService({ allowPrivateUrlImport: true });

    const pdfBuf = buildMinimalPdf(['Shicha Enterprise SLA 99.5 percent uptime', 'Hebrew support Sunday to Thursday']);
    const pdfDoc = await kb.uploadDocument('tenant_a', {
      title: 'Enterprise SLA.pdf',
      sourceType: 'pdf',
      contentBase64: pdfBuf.toString('base64')
    });
    expect(pdfDoc.chunkCount).toBeGreaterThanOrEqual(1);

    const urlDoc = await kb.importUrl('tenant_a', {
      url: `http://127.0.0.1:${htmlPort}/security`
    });
    expect(urlDoc.title).toBe('מדיניות אבטחה');

    const slaHits = await kb.search('tenant_a', 'SLA 99.5 uptime', 3);
    expect(slaHits[0]?.docId).toBe(pdfDoc.id);
    expect(slaHits[0]?.page).toBe(1);

    const privacyHits = await kb.search('tenant_a', 'האם שומרים הקלטות אודיו תיקון 13?', 3);
    expect(privacyHits[0]?.docId).toBe(urlDoc.id);
  });

  it('אוכף בידוד דיירים מוחלט (RLS) ב-REST API + RAG Playground ו-AC-15 (0 המצאות)', async () => {
    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: '0',
      JWT_SECRET: 'rag-rls-test-secret-with-more-than-32-chars-0001',
      STT_PROVIDER: 'mock',
      STT_FALLBACK_PROVIDER: 'none',
      LLM_PROVIDER: 'mock',
      KNOWLEDGE_STORE: 'memory'
    });

    const srv: RunningGatewayServer = await startGatewayServer({ config });
    servers.push(srv);

    const tokenAlpha = await srv.auth.issue({ sub: 'admin_a', tid: 'tenant_alpha', role: 'admin' });
    const tokenBeta = await srv.auth.issue({ sub: 'admin_b', tid: 'tenant_beta', role: 'admin' });

    // 1. בקשה ללא JWT נדחית ב-401
    const unauthRes = await fetch(`${srv.address()}/api/knowledge/docs`);
    expect(unauthRes.status).toBe(401);

    // 2. דייר Alpha מעלה מסמך מחירון סודי
    const uploadRes = await fetch(`${srv.address()}/api/knowledge/upload`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenAlpha}`
      },
      body: JSON.stringify({
        title: 'מחירון אלפא סודי 2026.md',
        sourceType: 'md',
        contentText:
          '# מחירון אלפא\nמסלול Team ל-50 מושבים עולה 149 ש״ח למושב לחודש וכולל פיילוט 30 יום.\n\fעמוד 2: התקנת MSI שקטה דרך Intune.'
      })
    });
    expect(uploadRes.status).toBe(201);
    const { doc: alphaDoc } = (await uploadRes.json()) as { doc: { id: string; chunkCount: number } };
    expect(alphaDoc.chunkCount).toBeGreaterThanOrEqual(2);

    // 3. דייר Alpha שואל ב-"בדיקת שאלה" (RAG Playground) ומקבל תשובה מבוססת מקור ועמוד
    const alphaAsk = await fetch(`${srv.address()}/api/knowledge/playground`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenAlpha}`
      },
      body: JSON.stringify({ question: 'כמה עולה מסלול Team ל-50 מושבים?' })
    });
    expect(alphaAsk.status).toBe(200);
    const alphaPayload = (await alphaAsk.json()) as {
      ungroundedWarning: boolean;
      answerHe: string;
      sources: { doc_id: string; title: string; page?: number }[];
    };
    expect(alphaPayload.ungroundedWarning).toBe(false);
    expect(alphaPayload.answerHe).toContain('149');
    expect(alphaPayload.sources[0]?.doc_id).toBe(alphaDoc.id);
    expect(alphaPayload.sources[0]?.page).toBe(1);

    // 4. מלכודת AC-15 אצל דייר Alpha — שאלה על נושא שאינו קיים בחומר (HIPAA / SAP)
    const trapRes = await fetch(`${srv.address()}/api/knowledge/playground`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenAlpha}`
      },
      body: JSON.stringify({ question: 'האם יש אינטגרציה מובנית ל-SAP Business One והסמכת HIPAA?' })
    });
    const trapPayload = (await trapRes.json()) as {
      ungroundedWarning: boolean;
      titleHe: string;
      sources: unknown[];
    };
    expect(trapPayload.ungroundedWarning).toBe(true);
    expect(trapPayload.titleHe).toBe(UNGROUNDED_TITLE_HE);
    expect(trapPayload.sources).toHaveLength(0);

    // 5. בדיקת בידוד דיירים (RLS): דייר Beta לעולם אינו רואה, שואל או מוחק את מסמך Alpha!
    const betaDocsRes = await fetch(`${srv.address()}/api/knowledge/docs`, {
      headers: { authorization: `Bearer ${tokenBeta}` }
    });
    const betaDocs = (await betaDocsRes.json()) as { docs: unknown[] };
    expect(betaDocs.docs).toHaveLength(0);

    const betaAskRes = await fetch(`${srv.address()}/api/knowledge/playground`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenBeta}`
      },
      body: JSON.stringify({ question: 'כמה עולה מסלול Team ל-50 מושבים במחירון אלפא?' })
    });
    const betaAsk = (await betaAskRes.json()) as {
      ungroundedWarning: boolean;
      answerHe: string;
      retrievedChunks: unknown[];
    };
    expect(betaAsk.retrievedChunks).toHaveLength(0);
    expect(betaAsk.ungroundedWarning).toBe(true);
    expect(betaAsk.answerHe).not.toContain('149');

    const betaDelRes = await fetch(`${srv.address()}/api/knowledge/docs/${alphaDoc.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokenBeta}` }
    });
    expect(betaDelRes.status).toBe(404);

    // וידוא שמסמך Alpha עדיין שלם
    const alphaDocsAfter = await fetch(`${srv.address()}/api/knowledge/docs`, {
      headers: { authorization: `Bearer ${tokenAlpha}` }
    });
    const alphaList = (await alphaDocsAfter.json()) as { docs: { id: string }[] };
    expect(alphaList.docs.map((d) => d.id)).toContain(alphaDoc.id);
  });

  it('שיחה חיה ב-WebSocket שולפת אוטומטית מקטע RAG של הדייר ומצטטת מקור ועמוד בכרטיס doc_answer', async () => {
    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: '0',
      JWT_SECRET: 'rag-live-ws-test-secret-with-more-than-32-chars-01',
      STT_PROVIDER: 'mock',
      STT_FALLBACK_PROVIDER: 'none',
      LLM_PROVIDER: 'mock',
      KNOWLEDGE_STORE: 'memory'
    });

    const srv = await startGatewayServer({
      config,
      primaryStt: new ScriptedMockSTTProvider({
        script: {
          rep: ['שלום בוא נבדוק'],
          customer: ['איך מתקינים חבילת MSI על Windows דרך Intune?']
        },
        processingDelayMs: 25,
        msPerWord: 90,
        endpointSilenceMs: 200
      }),
      fallbackStt: null
    });
    servers.push(srv);

    const uploaded = await srv.knowledgeService.uploadDocument('tenant_live', {
      title: 'מדריך פריסת IT.txt',
      sourceType: 'txt',
      contentText:
        'עמוד 1: סקירה כללית.\fעמוד 2: התקנת חבילת MSI שקטה על Windows דרך Intune מתבצעת ללא הרשאות אדמין.'
    });

    const token = await srv.auth.issue({ sub: 'rep_live', tid: 'tenant_live', role: 'rep' });
    const ws = new WebSocket(srv.wsUrl(), { headers: { Authorization: `Bearer ${token}` } });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const messages: ServerMessage[] = [];
    ws.on('message', (raw) => {
      messages.push(ServerMessageSchema.parse(JSON.parse(raw.toString())));
    });

    ws.send(
      JSON.stringify({
        type: 'session.start',
        sessionId: 'call_rag_live_01',
        language: 'he',
        keyterms: ['MSI', 'Intune'],
        consentConfirmed: true,
        clientPlatform: 'win32'
      })
    );
    await new Promise((r) => setTimeout(r, 60));

    const voice = makeVoicePcm16(20, 0.25);
    const silence = makeVoicePcm16(20, 0);
    for (let i = 0; i < 40; i++) {
      ws.send(encodeAudioFrame('customer', Date.now(), voice), { binary: true });
    }
    for (let i = 0; i < 15; i++) {
      ws.send(encodeAudioFrame('customer', Date.now(), silence), { binary: true });
    }

    await new Promise((r) => setTimeout(r, 260));
    ws.close(1000);

    const suggestionMsg = messages.find((m) => m.type === 'suggestion');
    expect(suggestionMsg?.type).toBe('suggestion');
    if (suggestionMsg?.type === 'suggestion') {
      expect(suggestionMsg.card.type).toBe('doc_answer');
      expect(suggestionMsg.card.ungrounded_warning).toBe(false);
      expect(suggestionMsg.card.sources[0]?.doc_id).toBe(uploaded.id);
      expect(suggestionMsg.card.sources[0]?.page).toBe(2);
    }
  });

  it('מיגרציית ה-SQL של PostgreSQL אוכפת ENABLE + FORCE ROW LEVEL SECURITY ואינדקס HNSW pgvector', () => {
    const sqlPath = path.resolve(process.cwd(), 'docker/postgres/02-knowledge-rag-rls.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain("current_setting('app.current_tenant_id', true)");
    expect(sql).toContain('NOBYPASSRLS');
    expect(sql).toContain('vector(384)');
    expect(sql).toContain('USING hnsw (embedding vector_cosine_ops)');
    expect(sql).toContain('USING GIN (tsv)');
  });
});
