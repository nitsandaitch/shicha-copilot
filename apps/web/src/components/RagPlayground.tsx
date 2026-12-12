'use client';

import React, { useEffect, useState } from 'react';
import type {
  KnowledgeDocumentSummary,
  RagPlaygroundResponse
} from '@shicha/shared';
import type { KnowledgeApiPort } from '../api/knowledgeApi.js';

export interface RagPlaygroundProps {
  readonly api: KnowledgeApiPort;
  readonly orgNameHe?: string;
}

/**
 * מסך "בדיקת שאלה" (RAG Playground) וניהול מאגר ידע ארגוני בעברית מלאה ו-RTL (שלב 5):
 * - העלאת TXT / MD / PDF וייבוא עמודי URL
 * - הצגת רשימת מסמכי הארגון בלבד (מבודד RLS)
 * - בדיקת שאלה חיה עם ציטוטי מקור ועמודים, שקיפות ציוני Vector/BM25/Hybrid,
 *   וחיווי בולט של "לא מופיע בחומר — אמת לפני התחייבות" (AC-15)
 */
export function RagPlayground({
  api,
  orgNameHe = 'הארגון שלי'
}: RagPlaygroundProps): React.JSX.Element {
  const [docs, setDocs] = useState<KnowledgeDocumentSummary[]>([]);
  const [title, setTitle] = useState('');
  const [sourceType, setSourceType] = useState<'txt' | 'md' | 'pdf'>('txt');
  const [contentText, setContentText] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<RagPlaygroundResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorHe, setErrorHe] = useState<string | null>(null);

  const [statusHe, setStatusHe] = useState<string | null>(null);

  useEffect(() => {
    void api
      .listDocs()
      .then(setDocs)
      .catch((err: unknown) => {
        setErrorHe(err instanceof Error ? err.message : 'שגיאה בטעינת מסמכים');
      });
  }, [api]);

  const handleUploadText = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const trimmedContent = contentText.trim();
    if (!trimmedContent) {
      setErrorHe('הדבק או הקלד תוכן מסמך לפני ההעלאה.');
      return;
    }
    const firstLine = trimmedContent
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find(Boolean);
    const resolvedTitle =
      title.trim() ||
      (firstLine ? `${firstLine.slice(0, 50)}.${sourceType}` : `מסמך ידע חדש.${sourceType}`);

    setBusy(true);
    setErrorHe(null);
    setStatusHe(null);
    try {
      const created = await api.uploadDoc({
        title: resolvedTitle,
        sourceType,
        contentText: trimmedContent
      });
      setDocs((prev) => [created, ...prev]);
      setTitle('');
      setContentText('');
      setStatusHe(`✓ המסמך "${created.title}" הועלה ואונדקס (${created.chunkCount} מקטעים) וזמין מיד לשיחה החיה.`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בהעלאת מסמך');
    } finally {
      setBusy(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }
    const lower = file.name.toLowerCase();
    const detectedType: 'pdf' | 'md' | 'txt' = lower.endsWith('.pdf')
      ? 'pdf'
      : lower.endsWith('.md')
        ? 'md'
        : 'txt';

    setBusy(true);
    setErrorHe(null);
    try {
      if (detectedType === 'pdf') {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i]!);
        }
        const created = await api.uploadDoc({
          title: file.name,
          sourceType: 'pdf',
          contentBase64: btoa(binary)
        });
        setDocs((prev) => [created, ...prev]);
      } else {
        const text = await file.text();
        const created = await api.uploadDoc({
          title: file.name,
          sourceType: detectedType,
          contentText: text
        });
        setDocs((prev) => [created, ...prev]);
      }
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בקריאת או העלאת הקובץ');
    } finally {
      setBusy(false);
    }
  };

  const handleImportUrl = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!importUrl.trim()) {
      return;
    }
    setBusy(true);
    setErrorHe(null);
    try {
      const created = await api.importUrl({ url: importUrl.trim() });
      setDocs((prev) => [created, ...prev]);
      setImportUrl('');
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בייבוא URL');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDoc = async (docId: string): Promise<void> => {
    setErrorHe(null);
    try {
      await api.deleteDoc(docId);
      setDocs((prev) => prev.filter((d) => d.id !== docId));
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה במחיקת מסמך');
    }
  };

  const handleAskQuestion = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (question.trim().length < 2) {
      return;
    }
    setBusy(true);
    setErrorHe(null);
    try {
      const res = await api.askPlayground(question.trim(), 5);
      setResult(res);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בבדיקת השאלה');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main
      dir="rtl"
      lang="he"
      data-testid="rag-playground-root"
      style={{
        fontFamily: "'Google Sans', system-ui, -apple-system, sans-serif",
        maxWidth: 920,
        marginInline: 'auto',
        padding: 20,
        display: 'grid',
        gap: 16
      }}
    >
      <header>
        <h1 style={{ margin: 0, fontSize: 22 }}>מאגר ידע ובדיקת שאלה (RAG Playground)</h1>
        <p style={{ marginBlockStart: 4, opacity: 0.75, fontSize: 13 }}>
          ארגון פעיל: <strong>{orgNameHe}</strong> · בידוד דיירים (RLS) פעיל · ללא המצאת מחירים או תנאים (AC-15)
        </p>
      </header>

      {statusHe ? (
        <div
          role="status"
          data-testid="rag-status"
          style={{
            padding: 10,
            borderRadius: 8,
            border: '1px solid #86efac',
            background: '#dcfce7',
            color: '#166534'
          }}
        >
          {statusHe}
        </div>
      ) : null}

      {errorHe ? (
        <div role="alert" data-testid="rag-error" style={{ padding: 10, border: '1px solid #dc2626', color: '#dc2626' }}>
          {errorHe}
        </div>
      ) : null}

      {/* טופס בדיקת שאלה */}
      <section aria-label="בדיקת שאלה" style={{ border: '1px solid #d4d4d8', borderRadius: 10, padding: 14 }}>
        <h2 style={{ marginBlockStart: 0, fontSize: 16 }}>בדיקת שאלה מול מאגר הידע</h2>
        <form onSubmit={(e) => void handleAskQuestion(e)} style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            aria-label="שאלת לקוח לבדיקה"
            data-testid="rag-question-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="לדוגמה: כמה עולה מסלול Team ל-50 מושבים? או מה מדיניות השמירה?"
            style={{ flex: 1, padding: '8px 12px' }}
          />
          <button type="submit" disabled={busy} data-testid="rag-ask-submit">
            {busy ? 'בודק...' : 'בדוק שאלה'}
          </button>
        </form>

        {result ? (
          <div
            data-testid="rag-answer-card"
            style={{
              marginBlockStart: 14,
              padding: 12,
              borderRadius: 8,
              border: result.ungroundedWarning ? '1px solid #d97706' : '1px solid #16a34a'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong data-testid="rag-answer-title">{result.titleHe}</strong>
              <span style={{ fontSize: 12, opacity: 0.7 }} dir="ltr">
                {result.traceId} · {result.latencyMs}ms
              </span>
            </div>
            <p data-testid="rag-answer-text" style={{ marginBlock: 8 }}>
              {result.answerHe}
            </p>
            {result.ungroundedWarning ? (
              <div data-testid="rag-ungrounded-badge" style={{ fontSize: 12, fontWeight: 700, color: '#b45309' }}>
                ⚠ לא מופיע בחומר — אמת לפני התחייבות
              </div>
            ) : (
              <div data-testid="rag-sources-list" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
                {result.sources.map((s) => (
                  <span key={`${s.doc_id}-${s.page ?? 0}`} style={{ padding: '2px 8px', border: '1px solid #94a3b8', borderRadius: 999 }}>
                    מקור: {s.title}
                    {s.page ? ` · עמ׳ ${s.page}` : ''}
                  </span>
                ))}
              </div>
            )}

            {result.retrievedChunks.length > 0 ? (
              <details style={{ marginBlockStart: 10 }}>
                <summary style={{ cursor: 'pointer', fontSize: 12 }}>
                  מקטעים שנשלפו בחיפוש היברידי ({result.retrievedChunks.length})
                </summary>
                <ul style={{ fontSize: 12, paddingInlineStart: 18 }}>
                  {result.retrievedChunks.map((ch) => (
                    <li key={ch.chunkId}>
                      <strong>{ch.title}</strong>
                      {ch.page ? ` (עמ׳ ${ch.page})` : ''} — {ch.snippet}{' '}
                      <span dir="ltr" style={{ opacity: 0.7 }}>
                        [vec={ch.vectorScore} bm25={ch.bm25Score} rrf={ch.hybridScore}]
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* העלאת מסמך וייבוא URL */}
      <section style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <form
          onSubmit={(e) => void handleUploadText(e)}
          style={{ border: '1px solid #d4d4d8', borderRadius: 10, padding: 14, display: 'grid', gap: 8 }}
        >
          <h2 style={{ margin: 0, fontSize: 15 }}>העלאת מסמך חברה (PDF / TXT / MD)</h2>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px dashed #2563eb',
              background: '#eff6ff',
              fontSize: 12.5,
              cursor: 'pointer'
            }}
          >
            <span>בחר קובץ PDF / TXT / MD מהמחשב להעלאה מיידית</span>
            <input
              type="file"
              accept=".pdf,.txt,.md,text/plain,text/markdown,application/pdf"
              disabled={busy}
              onChange={(e) => void handleFilePick(e)}
              style={{ maxWidth: 180, fontSize: 12 }}
            />
          </label>
          <input
            type="text"
            aria-label="שם המסמך"
            data-testid="upload-title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="שם המסמך (למשל: מחירון ארגוני 2026.md)"
          />
          <select
            aria-label="סוג מסמך"
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value as 'txt' | 'md' | 'pdf')}
          >
            <option value="txt">TXT</option>
            <option value="md">Markdown (MD)</option>
            <option value="pdf">PDF</option>
          </select>
          <textarea
            aria-label="תוכן המסמך"
            data-testid="upload-content-input"
            rows={4}
            value={contentText}
            onChange={(e) => setContentText(e.target.value)}
            placeholder="הדבק תוכן מסמך בעברית לאינדוקס..."
          />
          <button type="submit" disabled={busy} data-testid="upload-doc-submit">
            העלה ואנדקס
          </button>
        </form>

        <form
          onSubmit={(e) => void handleImportUrl(e)}
          style={{ border: '1px solid #d4d4d8', borderRadius: 10, padding: 14, display: 'grid', gap: 8, alignContent: 'start' }}
        >
          <h2 style={{ margin: 0, fontSize: 15 }}>ייבוא מכתובת אינטרנט (URL)</h2>
          <input
            type="url"
            aria-label="כתובת URL לייבוא"
            data-testid="import-url-input"
            value={importUrl}
            onChange={(e) => setImportUrl(e.target.value)}
            placeholder="https://example.co.il/pricing"
            dir="ltr"
          />
          <button type="submit" disabled={busy} data-testid="import-url-submit">
            ייבא עמוד
          </button>
        </form>
      </section>

      {/* רשימת מסמכי הארגון */}
      <section style={{ border: '1px solid #d4d4d8', borderRadius: 10, padding: 14 }}>
        <h2 style={{ marginBlockStart: 0, fontSize: 15 }}>
          מסמכים מאונדקסים בארגון ({docs.length})
        </h2>
        {docs.length === 0 ? (
          <p style={{ fontSize: 13, opacity: 0.7 }}>אין עדיין מסמכים במאגר הארגון.</p>
        ) : (
          <ul data-testid="indexed-docs-list" style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 8 }}>
            {docs.map((doc) => (
              <li
                key={doc.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  borderBottom: '1px solid #e4e4e7',
                  paddingBlockEnd: 6
                }}
              >
                <span>
                  <strong>{doc.title}</strong> · {doc.sourceType.toUpperCase()} · {doc.chunkCount} מקטעים
                </span>
                <button
                  type="button"
                  onClick={() => void handleDeleteDoc(doc.id)}
                  aria-label={`מחק ${doc.title}`}
                >
                  מחק
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
