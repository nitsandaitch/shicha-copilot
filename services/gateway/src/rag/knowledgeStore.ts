import { Pool } from 'pg';
import type {
  KnowledgeDocumentSummary,
  KnowledgeSourceType,
  RagRetrievedChunk
} from '@shicha/shared';
import {
  cosineSimilarity,
  formatPgVector,
  tokenizeHebrewMultilingual
} from './embeddings.js';

export interface StoredKnowledgeDocument {
  readonly id: string;
  readonly tenantId: string;
  readonly title: string;
  readonly sourceType: KnowledgeSourceType;
  readonly sourceUrl?: string;
  readonly sha256: string;
  readonly chunkCount: number;
  readonly createdAtIso: string;
}

export interface StoredKnowledgeChunk {
  readonly id: string;
  readonly tenantId: string;
  readonly docId: string;
  readonly title: string;
  readonly page?: number;
  readonly chunkIndex: number;
  readonly content: string;
  readonly embedding: readonly number[];
}

export interface KnowledgeStore {
  readonly backendName: string;
  saveDocumentWithChunks(
    tenantId: string,
    doc: StoredKnowledgeDocument,
    chunks: readonly StoredKnowledgeChunk[]
  ): Promise<void>;
  listDocuments(tenantId: string): Promise<KnowledgeDocumentSummary[]>;
  deleteDocument(tenantId: string, docId: string): Promise<boolean>;
  hybridSearch(
    tenantId: string,
    query: string,
    queryEmbedding: readonly number[],
    topK: number
  ): Promise<RagRetrievedChunk[]>;
  close?(): Promise<void>;
}

function assertTenantId(tenantId: string): string {
  const clean = tenantId.trim();
  if (!clean) {
    throw new Error('RLS violation: חובה להעביר tenantId מאומת בכל פעולת מאגר ידע');
  }
  return clean;
}

/**
 * מאגר ידע בזיכרון עם אכיפת בידוד דיירים (RLS) וחיפוש היברידי אמיתי
 * (Cosine Vector + Okapi BM25 מאוחדים ב-Reciprocal Rank Fusion) לפיתוח ובדיקות אופליין.
 */
export class InMemoryRlsKnowledgeStore implements KnowledgeStore {
  public readonly backendName = 'memory-rls-hybrid';
  private readonly docs = new Map<string, StoredKnowledgeDocument>();
  private readonly chunks: StoredKnowledgeChunk[] = [];

  public async saveDocumentWithChunks(
    tenantId: string,
    doc: StoredKnowledgeDocument,
    chunks: readonly StoredKnowledgeChunk[]
  ): Promise<void> {
    const tid = assertTenantId(tenantId);
    if (doc.tenantId !== tid || chunks.some((c) => c.tenantId !== tid)) {
      throw new Error('RLS violation: אי-התאמה בין tenantId של ההקשר ל-tenantId של המסמך');
    }
    this.docs.set(doc.id, doc);
    for (const chunk of chunks) {
      this.chunks.push(chunk);
    }
  }

  public async listDocuments(tenantId: string): Promise<KnowledgeDocumentSummary[]> {
    const tid = assertTenantId(tenantId);
    const out: KnowledgeDocumentSummary[] = [];
    for (const doc of this.docs.values()) {
      if (doc.tenantId !== tid) {
        continue;
      }
      out.push({
        id: doc.id,
        tenantId: doc.tenantId,
        title: doc.title,
        sourceType: doc.sourceType,
        ...(doc.sourceUrl ? { sourceUrl: doc.sourceUrl } : {}),
        chunkCount: doc.chunkCount,
        createdAtIso: doc.createdAtIso
      });
    }
    return out.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  }

  public async deleteDocument(tenantId: string, docId: string): Promise<boolean> {
    const tid = assertTenantId(tenantId);
    const doc = this.docs.get(docId);
    if (!doc || doc.tenantId !== tid) {
      return false;
    }
    this.docs.delete(docId);
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      if (this.chunks[i]!.docId === docId && this.chunks[i]!.tenantId === tid) {
        this.chunks.splice(i, 1);
      }
    }
    return true;
  }

  public async hybridSearch(
    tenantId: string,
    query: string,
    queryEmbedding: readonly number[],
    topK: number
  ): Promise<RagRetrievedChunk[]> {
    const tid = assertTenantId(tenantId);
    // בידוד דיירים קשיח — סינון שורות הדייר בלבד לפני כל חישוב BM25/IDF או וקטור!
    const tenantChunks = this.chunks.filter((c) => c.tenantId === tid);
    if (tenantChunks.length === 0) {
      return [];
    }

    const qTokens = tokenizeHebrewMultilingual(query);
    if (qTokens.length === 0) {
      return [];
    }

    // חישוב Okapi BM25 על מקטעי הדייר בלבד (שום דליפת IDF בין ארגונים!)
    const docTokenLists = tenantChunks.map((c) => tokenizeHebrewMultilingual(`${c.title} ${c.content}`));
    const avgLen =
      docTokenLists.reduce((acc, list) => acc + list.length, 0) / Math.max(1, docTokenLists.length);
    const df = new Map<string, number>();
    for (const tokens of docTokenLists) {
      for (const tok of new Set(tokens)) {
        df.set(tok, (df.get(tok) ?? 0) + 1);
      }
    }

    const k1 = 1.2;
    const b = 0.75;
    const N = tenantChunks.length;

    const scored = tenantChunks.map((chunk, idx) => {
      const tokens = docTokenLists[idx]!;
      const tfMap = new Map<string, number>();
      for (const tok of tokens) {
        tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
      }

      let bm25 = 0;
      let matchedQueryTerms = 0;
      for (const qt of new Set(qTokens)) {
        const tf = tfMap.get(qt) ?? 0;
        if (tf > 0) {
          matchedQueryTerms += 1;
          const nq = df.get(qt) ?? 0;
          const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
          const denom = tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, avgLen));
          bm25 += idf * ((tf * (k1 + 1)) / denom);
        }
      }

      const vectorScore = Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding));
      return { chunk, bm25, vectorScore, matchedQueryTerms };
    });

    // דירוג Reciprocal Rank Fusion (RRF) בין וקטורי ל-BM25
    const byVec = [...scored].sort((a, b) => b.vectorScore - a.vectorScore);
    const byBm25 = [...scored].sort((a, b) => b.bm25 - a.bm25);
    const vecRank = new Map(byVec.map((s, i) => [s.chunk.id, i + 1]));
    const bm25Rank = new Map(byBm25.map((s, i) => [s.chunk.id, i + 1]));

    const rrfK = 60;
    const fused = scored
      .map((item) => {
        const rVec = vecRank.get(item.chunk.id) ?? N;
        const rBm = bm25Rank.get(item.chunk.id) ?? N;
        const rrf =
          (item.vectorScore > 0 ? 1 / (rrfK + rVec) : 0) +
          (item.bm25 > 0 ? 1 / (rrfK + rBm) : 0);
        // סף רלוונטיות למניעת false-positive במלכודות AC-15
        const isRelevant =
          (item.matchedQueryTerms >= 1 && item.vectorScore >= 0.24) ||
          item.vectorScore >= 0.34 ||
          item.bm25 >= 1.1;
        return { ...item, hybridScore: rrf, isRelevant };
      })
      .filter((item) => item.isRelevant)
      .sort((a, b) => b.hybridScore - a.hybridScore || b.vectorScore - a.vectorScore)
      .slice(0, topK);

    return fused.map((item) => ({
      chunkId: item.chunk.id,
      docId: item.chunk.docId,
      title: item.chunk.title,
      ...(item.chunk.page ? { page: item.chunk.page } : {}),
      snippet: item.chunk.content,
      vectorScore: Number(item.vectorScore.toFixed(4)),
      bm25Score: Number(item.bm25.toFixed(4)),
      hybridScore: Number(item.hybridScore.toFixed(5))
    }));
  }
}

/**
 * מאגר ידע ארגוני על PostgreSQL + pgvector + FTS/pg_trgm עם Row-Level Security (RLS):
 * כל פעולה מתבצעת בתוך טרנזקציה המגדירה `SELECT set_config('app.current_tenant_id', $1, true)`
 * כך שמדיניות ה-RLS ב-Postgres מבודדת את הדיירים ברמת מנוע בסיס הנתונים.
 */
export class PostgresKnowledgeStore implements KnowledgeStore {
  public readonly backendName = 'postgres-pgvector-rls';
  private readonly pool: Pool;

  public constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  private async withTenantTx<T>(
    tenantId: string,
    fn: (query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>) => Promise<T>
  ): Promise<T> {
    const tid = assertTenantId(tenantId);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tid]);
      const result = await fn((sql, params) => client.query(sql, params));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  public async saveDocumentWithChunks(
    tenantId: string,
    doc: StoredKnowledgeDocument,
    chunks: readonly StoredKnowledgeChunk[]
  ): Promise<void> {
    const tid = assertTenantId(tenantId);
    await this.withTenantTx(tid, async (query) => {
      await query(
        `INSERT INTO knowledge_documents (id, tenant_id, title, source_type, source_url, sha256, chunk_count, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          doc.id,
          tid,
          doc.title,
          doc.sourceType,
          doc.sourceUrl ?? null,
          doc.sha256,
          doc.chunkCount,
          doc.createdAtIso
        ]
      );

      for (const ch of chunks) {
        await query(
          `INSERT INTO knowledge_chunks (id, tenant_id, doc_id, title, page, chunk_index, content, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)`,
          [
            ch.id,
            tid,
            ch.docId,
            ch.title,
            ch.page ?? null,
            ch.chunkIndex,
            ch.content,
            formatPgVector(ch.embedding)
          ]
        );
      }
    });
  }

  public async listDocuments(tenantId: string): Promise<KnowledgeDocumentSummary[]> {
    return this.withTenantTx(tenantId, async (query) => {
      // RLS מסנן אוטומטית את שורות הדייר הפעיל בלבד
      const res = await query(
        `SELECT id, tenant_id, title, source_type, source_url, chunk_count, created_at
         FROM knowledge_documents
         ORDER BY created_at DESC`
      );
      return res.rows.map((r) => ({
        id: String(r['id']),
        tenantId: String(r['tenant_id']),
        title: String(r['title']),
        sourceType: r['source_type'] as KnowledgeSourceType,
        ...(r['source_url'] ? { sourceUrl: String(r['source_url']) } : {}),
        chunkCount: Number(r['chunk_count']),
        createdAtIso: new Date(String(r['created_at'])).toISOString()
      }));
    });
  }

  public async deleteDocument(tenantId: string, docId: string): Promise<boolean> {
    return this.withTenantTx(tenantId, async (query) => {
      const res = await query(`DELETE FROM knowledge_documents WHERE id = $1`, [docId]);
      return (res.rowCount ?? 0) > 0;
    });
  }

  public async hybridSearch(
    tenantId: string,
    queryText: string,
    queryEmbedding: readonly number[],
    topK: number
  ): Promise<RagRetrievedChunk[]> {
    const vecLiteral = formatPgVector(queryEmbedding);
    const normalizedQuery = tokenizeHebrewMultilingual(queryText).join(' ') || queryText;

    return this.withTenantTx(tenantId, async (query) => {
      const res = await query(
        `WITH vec AS (
           SELECT id, doc_id, title, page, content,
                  GREATEST(0, 1 - (embedding <=> $1::vector)) AS vec_score,
                  ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector ASC) AS vec_rank
           FROM knowledge_chunks
           ORDER BY embedding <=> $1::vector ASC
           LIMIT 30
         ),
         lex AS (
           SELECT id,
                  (ts_rank_cd(tsv, plainto_tsquery('simple', $2)) + similarity(content, $2)) AS bm25_score,
                  ROW_NUMBER() OVER (ORDER BY (ts_rank_cd(tsv, plainto_tsquery('simple', $2)) + similarity(content, $2)) DESC) AS lex_rank
           FROM knowledge_chunks
           WHERE tsv @@ plainto_tsquery('simple', $2) OR similarity(content, $2) > 0.08
           LIMIT 30
         )
         SELECT v.id, v.doc_id, v.title, v.page, v.content,
                v.vec_score,
                COALESCE(l.bm25_score, 0) AS bm25_score,
                (1.0 / (60 + v.vec_rank) + COALESCE(1.0 / (60 + l.lex_rank), 0)) AS hybrid_score
         FROM vec v
         LEFT JOIN lex l ON l.id = v.id
         WHERE v.vec_score >= 0.24 OR COALESCE(l.bm25_score, 0) >= 0.12
         ORDER BY hybrid_score DESC, v.vec_score DESC
         LIMIT $3`,
        [vecLiteral, normalizedQuery, topK]
      );

      return res.rows.map((r) => ({
        chunkId: String(r['id']),
        docId: String(r['doc_id']),
        title: String(r['title']),
        ...(r['page'] !== null && r['page'] !== undefined ? { page: Number(r['page']) } : {}),
        snippet: String(r['content']),
        vectorScore: Number(Number(r['vec_score']).toFixed(4)),
        bm25Score: Number(Number(r['bm25_score']).toFixed(4)),
        hybridScore: Number(Number(r['hybrid_score']).toFixed(5))
      }));
    });
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}
