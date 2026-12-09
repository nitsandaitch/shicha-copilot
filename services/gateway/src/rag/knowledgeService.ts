import crypto from 'node:crypto';
import {
  redactHebrewPII,
  type EmbeddingProvider,
  type KnowledgeDocumentSummary,
  type KnowledgeUploadRequest,
  type KnowledgeUrlImportRequest,
  type LLMProvider,
  type RagPlaygroundResponse,
  type RagRetrievedChunk,
  type RetrievedDocInput
} from '@shicha/shared';
import { applySuggestionGuardrails } from '../orchestrator/guardrails.js';
import { MultilingualMockEmbeddingProvider } from './embeddings.js';
import {
  extractPagesFromPdf,
  extractPagesFromTxtOrMd,
  extractPagesFromUrl,
  type ExtractedPage
} from './extractors.js';
import { chunkHebrewPages } from './hebrewChunker.js';
import {
  InMemoryRlsKnowledgeStore,
  type KnowledgeStore,
  type StoredKnowledgeChunk,
  type StoredKnowledgeDocument
} from './knowledgeStore.js';

export interface KnowledgeBaseServiceOptions {
  readonly store?: KnowledgeStore;
  readonly embeddings?: EmbeddingProvider;
  readonly allowPrivateUrlImport?: boolean;
  readonly fetchImpl?: typeof fetch;
}

/**
 * שירות ניהול מאגר הידע ו-RAG ההיברידי (שלב 5):
 * - העלאת PDF / TXT / MD וייבוא URL מאובטח (SSRF guard)
 * - סינון PII לפני אינדוקס, Chunking עברי עם מספרי עמודים, Embeddings רב-לשוניים
 * - בידוד דיירים קשיח (`tenantId` חובה מה-JWT בכל קריאה, RLS ב-Postgres)
 * - RAG Playground ("בדיקת שאלה") עם אכיפת Guardrails של AC-15 (0 המצאת מחירים/תנאים)
 */
export class KnowledgeBaseService {
  public readonly store: KnowledgeStore;
  public readonly embeddings: EmbeddingProvider;
  private readonly allowPrivateUrlImport: boolean;
  private readonly fetchImpl?: typeof fetch;

  public constructor(options: KnowledgeBaseServiceOptions = {}) {
    this.store = options.store ?? new InMemoryRlsKnowledgeStore();
    this.embeddings = options.embeddings ?? new MultilingualMockEmbeddingProvider();
    this.allowPrivateUrlImport = options.allowPrivateUrlImport ?? false;
    this.fetchImpl = options.fetchImpl;
  }

  public async uploadDocument(
    tenantId: string,
    req: KnowledgeUploadRequest
  ): Promise<KnowledgeDocumentSummary> {
    let pages: ExtractedPage[];
    let rawForHash: Uint8Array;

    if (req.sourceType === 'pdf') {
      if (!req.contentBase64) {
        throw new Error('העלאת PDF מחייבת contentBase64');
      }
      const pdfBytes = Buffer.from(req.contentBase64, 'base64');
      rawForHash = pdfBytes;
      pages = await extractPagesFromPdf(pdfBytes);
    } else {
      const text =
        req.contentText ??
        (req.contentBase64 ? Buffer.from(req.contentBase64, 'base64').toString('utf8') : '');
      rawForHash = Buffer.from(text, 'utf8');
      pages = extractPagesFromTxtOrMd(text, req.sourceType);
    }

    if (pages.length === 0) {
      throw new Error('לא נמצא טקסט בר-אינדוקס במסמך שהועלה');
    }

    return this.indexPages(tenantId, {
      title: req.title.trim(),
      sourceType: req.sourceType,
      pages,
      sha256: crypto.createHash('sha256').update(rawForHash).digest('hex')
    });
  }

  public async importUrl(
    tenantId: string,
    req: KnowledgeUrlImportRequest
  ): Promise<KnowledgeDocumentSummary> {
    const extracted = await extractPagesFromUrl(req.url, {
      allowPrivateNetwork: this.allowPrivateUrlImport,
      fetchImpl: this.fetchImpl
    });
    if (extracted.pages.length === 0) {
      throw new Error('לא נמצא טקסט בר-אינדוקס בעמוד ה-URL');
    }
    const sha256 = crypto
      .createHash('sha256')
      .update(extracted.pages.map((p) => p.text).join('\n'))
      .digest('hex');

    return this.indexPages(tenantId, {
      title: (req.title ?? extracted.title).trim().slice(0, 200) || req.url,
      sourceType: 'url',
      sourceUrl: req.url,
      pages: extracted.pages,
      sha256
    });
  }

  public async listDocuments(tenantId: string): Promise<KnowledgeDocumentSummary[]> {
    return this.store.listDocuments(tenantId);
  }

  public async deleteDocument(tenantId: string, docId: string): Promise<boolean> {
    return this.store.deleteDocument(tenantId, docId);
  }

  public async search(
    tenantId: string,
    query: string,
    topK = 5
  ): Promise<RagRetrievedChunk[]> {
    const cleanQuery = redactHebrewPII(query).trim();
    if (!cleanQuery) {
      return [];
    }
    const [qVec] = await this.embeddings.embed([cleanQuery]);
    if (!qVec) {
      return [];
    }
    return this.store.hybridSearch(tenantId, cleanQuery, qVec, topK);
  }

  /** מתאם לשליפת מקטעים ישירות ל-SuggestionOrchestrator בשיחה חיה (AC-15) */
  public async retrieveForOrchestrator(
    tenantId: string,
    query: string,
    topK = 5
  ): Promise<RetrievedDocInput[]> {
    const hits = await this.search(tenantId, query, topK);
    return hits.map((h) => ({
      docId: h.docId,
      title: h.title,
      ...(h.page ? { page: h.page } : {}),
      snippet: h.snippet
    }));
  }

  /**
   * "בדיקת שאלה" (RAG Playground):
   * שולף מקטעים היברידיים לדייר בלבד, מפעיל LLM + Guardrails (AC-15) ומחזיר תשובה עם ציטוטים
   * או אזהרת "לא מופיע בחומר — אמת לפני התחייבות" כשהחומר אינו מכסה את השאלה.
   */
  public async runPlaygroundQuestion(input: {
    readonly tenantId: string;
    readonly question: string;
    readonly topK?: number;
    readonly llmProvider: LLMProvider;
    readonly forbiddenTerms?: readonly string[];
  }): Promise<RagPlaygroundResponse> {
    const startedAt = Date.now();
    const traceId = `rag_${crypto.randomBytes(5).toString('hex')}`;
    const cleanQuestion = redactHebrewPII(input.question.trim());

    const retrievedChunks = await this.search(input.tenantId, cleanQuestion, input.topK ?? 5);
    const retrievedDocs: RetrievedDocInput[] = retrievedChunks.map((c) => ({
      docId: c.docId,
      title: c.title,
      ...(c.page ? { page: c.page } : {}),
      snippet: c.snippet
    }));

    const rawCard = await input.llmProvider.generateSuggestion({
      traceId,
      triggerKind: 'doc_answer',
      modelTier: 'deep',
      recentTranscript: [
        {
          channel: 'customer',
          speakerIndex: 0,
          text: cleanQuestion,
          isFinal: true,
          timestampMs: startedAt,
          traceId
        }
      ],
      retrievedDocs,
      forbiddenTerms: input.forbiddenTerms
    });

    const guarded = applySuggestionGuardrails({
      card: { ...rawCard, type: 'doc_answer', trace_id: traceId },
      retrievedDocs,
      forbiddenTerms: input.forbiddenTerms,
      isAskAi: true
    });

    return {
      question: cleanQuestion,
      titleHe: guarded.card.title_he,
      answerHe: guarded.card.text_he,
      rationaleHe: guarded.card.rationale_he,
      ungroundedWarning: guarded.card.ungrounded_warning,
      sources: guarded.card.sources,
      retrievedChunks,
      traceId,
      latencyMs: Math.max(0, Date.now() - startedAt)
    };
  }

  private async indexPages(
    tenantId: string,
    input: {
      readonly title: string;
      readonly sourceType: 'pdf' | 'txt' | 'md' | 'url';
      readonly sourceUrl?: string;
      readonly pages: readonly ExtractedPage[];
      readonly sha256: string;
    }
  ): Promise<KnowledgeDocumentSummary> {
    const sanitizedPages = input.pages.map((p) => ({
      page: p.page,
      text: redactHebrewPII(p.text)
    }));

    const drafts = chunkHebrewPages(sanitizedPages);
    if (drafts.length === 0) {
      throw new Error('לא נוצרו מקטעים לאינדוקס מהמסמך');
    }

    const vectors = await this.embeddings.embed(
      drafts.map((d) => `${input.title}\n${d.content}`)
    );

    const docId = `doc_${crypto.randomBytes(6).toString('hex')}`;
    const createdAtIso = new Date().toISOString();

    const doc: StoredKnowledgeDocument = {
      id: docId,
      tenantId,
      title: input.title,
      sourceType: input.sourceType,
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      sha256: input.sha256,
      chunkCount: drafts.length,
      createdAtIso
    };

    const chunks: StoredKnowledgeChunk[] = drafts.map((d, i) => ({
      id: `${docId}_c${d.chunkIndex}`,
      tenantId,
      docId,
      title: input.title,
      page: d.page,
      chunkIndex: d.chunkIndex,
      content: d.content,
      embedding: vectors[i] ?? []
    }));

    await this.store.saveDocumentWithChunks(tenantId, doc, chunks);

    return {
      id: doc.id,
      tenantId: doc.tenantId,
      title: doc.title,
      sourceType: doc.sourceType,
      ...(doc.sourceUrl ? { sourceUrl: doc.sourceUrl } : {}),
      chunkCount: doc.chunkCount,
      createdAtIso: doc.createdAtIso
    };
  }
}
