// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeDocumentSummary, RagPlaygroundResponse } from '@shicha/shared';
import type { KnowledgeApiPort } from '../api/knowledgeApi.js';
import { RagPlayground } from '../components/RagPlayground.js';

afterEach(() => {
  cleanup();
});

describe('RagPlayground (מסך "בדיקת שאלה" ב-@shicha/web — RTL ו-AC-15)', () => {
  it('מרנדר ב-RTL בעברית, מעלה מסמך, מציג מקור ועמוד לתשובה מבוססת ואזהרת AC-15 לשאלה לא מכוסה', async () => {
    const docs: KnowledgeDocumentSummary[] = [];

    const mockApi: KnowledgeApiPort = {
      listDocs: vi.fn(async () => [...docs]),
      uploadDoc: vi.fn(async (req) => {
        const created: KnowledgeDocumentSummary = {
          id: 'doc_pricing_1',
          tenantId: 'tenant_acme',
          title: req.title,
          sourceType: req.sourceType,
          chunkCount: 2,
          createdAtIso: new Date().toISOString()
        };
        docs.unshift(created);
        return created;
      }),
      importUrl: vi.fn(),
      deleteDoc: vi.fn(async () => true),
      askPlayground: vi.fn(async (question): Promise<RagPlaygroundResponse> => {
        if (question.includes('HIPAA')) {
          return {
            question,
            titleHe: 'לא מופיע בחומר — אמת לפני התחייבות',
            answerHe: 'הנתון לא מופיע בחומר המאומת. בדוק וחזור עם תשובה מדויקת.',
            rationaleHe: 'אין מקור תואם (AC-15).',
            ungroundedWarning: true,
            sources: [],
            retrievedChunks: [],
            traceId: 'rag_trap_1',
            latencyMs: 18
          };
        }
        return {
          question,
          titleHe: 'תשובה מהחומר: מחירון 2026.md',
          answerHe: 'מסלול Team עולה 149 ש״ח למושב לחודש וכולל פיילוט 30 יום.',
          rationaleHe: 'תשובה מבוססת מקור מאומת.',
          ungroundedWarning: false,
          sources: [{ doc_id: 'doc_pricing_1', title: 'מחירון 2026.md', page: 1 }],
          retrievedChunks: [
            {
              chunkId: 'c1',
              docId: 'doc_pricing_1',
              title: 'מחירון 2026.md',
              page: 1,
              snippet: 'מסלול Team עולה 149 ש״ח למושב לחודש',
              vectorScore: 0.72,
              bm25Score: 3.1,
              hybridScore: 0.032
            }
          ],
          traceId: 'rag_ok_1',
          latencyMs: 24
        };
      })
    };

    render(<RagPlayground api={mockApi} orgNameHe="אקמי ישראל בע״מ" />);

    const root = screen.getByTestId('rag-playground-root');
    expect(root.getAttribute('dir')).toBe('rtl');
    expect(root.getAttribute('lang')).toBe('he');

    // העלאת מסמך
    fireEvent.change(screen.getByTestId('upload-title-input'), {
      target: { value: 'מחירון 2026.md' }
    });
    fireEvent.change(screen.getByTestId('upload-content-input'), {
      target: { value: 'מסלול Team עולה 149 ש״ח למושב לחודש.' }
    });
    fireEvent.click(screen.getByTestId('upload-doc-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('indexed-docs-list').textContent).toContain('מחירון 2026.md');
    });

    // בדיקת שאלה מבוססת מקור
    fireEvent.change(screen.getByTestId('rag-question-input'), {
      target: { value: 'כמה עולה מסלול Team?' }
    });
    fireEvent.click(screen.getByTestId('rag-ask-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('rag-sources-list').textContent).toContain('מחירון 2026.md');
      expect(screen.getByTestId('rag-sources-list').textContent).toContain('עמ׳ 1');
    });

    // בדיקת שאלת מלכודת (AC-15)
    fireEvent.change(screen.getByTestId('rag-question-input'), {
      target: { value: 'האם יש הסמכת HIPAA?' }
    });
    fireEvent.click(screen.getByTestId('rag-ask-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('rag-ungrounded-badge').textContent).toContain(
        'לא מופיע בחומר'
      );
    });
  });
});
