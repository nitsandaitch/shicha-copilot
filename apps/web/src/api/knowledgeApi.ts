import {
  KnowledgeDocumentSummarySchema,
  RagPlaygroundResponseSchema,
  type KnowledgeDocumentSummary,
  type KnowledgeUploadRequest,
  type KnowledgeUrlImportRequest,
  type RagPlaygroundResponse
} from '@shicha/shared';
import { z } from 'zod';

export interface KnowledgeApiPort {
  listDocs(): Promise<KnowledgeDocumentSummary[]>;
  uploadDoc(req: KnowledgeUploadRequest): Promise<KnowledgeDocumentSummary>;
  importUrl(req: KnowledgeUrlImportRequest): Promise<KnowledgeDocumentSummary>;
  deleteDoc(docId: string): Promise<boolean>;
  askPlayground(question: string, topK?: number): Promise<RagPlaygroundResponse>;
}

const DocsListResponseSchema = z.object({
  docs: z.array(KnowledgeDocumentSummarySchema)
});

const SingleDocResponseSchema = z.object({
  doc: KnowledgeDocumentSummarySchema
});

/**
 * לקוח HTTP מאומת-JWT מול נתיבי מאגר הידע ב-Gateway (`/api/knowledge/*`).
 * בידוד הדיירים נאכף אך ורק בשרת לפי ה-JWT (RLS) — הלקוח לעולם אינו שולח tenantId.
 */
export class KnowledgeApiClient implements KnowledgeApiPort {
  private readonly baseUrl: string;
  private readonly getToken: (forceRefresh?: boolean) => Promise<string> | string;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: {
    readonly baseUrl: string;
    readonly getToken: (forceRefresh?: boolean) => Promise<string> | string;
    readonly fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.getToken = options.getToken;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async requestJson(path: string, init: RequestInit): Promise<unknown> {
    const doFetch = async (forceRefresh: boolean): Promise<Response> => {
      const token = await this.getToken(forceRefresh);
      return this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          ...(init.headers ?? {})
        }
      });
    };
    let res = await doFetch(false);
    if (res.status === 401) {
      res = await doFetch(true);
    }
    const body = (await res.json().catch(() => ({}))) as { messageHe?: string; error?: string };
    if (!res.ok) {
      throw new Error(body.messageHe ?? body.error ?? `שגיאת שרת (HTTP ${res.status})`);
    }
    return body;
  }

  public async listDocs(): Promise<KnowledgeDocumentSummary[]> {
    const raw = await this.requestJson('/api/knowledge/docs', { method: 'GET' });
    return DocsListResponseSchema.parse(raw).docs;
  }

  public async uploadDoc(req: KnowledgeUploadRequest): Promise<KnowledgeDocumentSummary> {
    const raw = await this.requestJson('/api/knowledge/upload', {
      method: 'POST',
      body: JSON.stringify(req)
    });
    return SingleDocResponseSchema.parse(raw).doc;
  }

  public async importUrl(req: KnowledgeUrlImportRequest): Promise<KnowledgeDocumentSummary> {
    const raw = await this.requestJson('/api/knowledge/url', {
      method: 'POST',
      body: JSON.stringify(req)
    });
    return SingleDocResponseSchema.parse(raw).doc;
  }

  public async deleteDoc(docId: string): Promise<boolean> {
    await this.requestJson(`/api/knowledge/docs/${encodeURIComponent(docId)}`, {
      method: 'DELETE'
    });
    return true;
  }

  public async askPlayground(question: string, topK = 5): Promise<RagPlaygroundResponse> {
    const raw = await this.requestJson('/api/knowledge/playground', {
      method: 'POST',
      body: JSON.stringify({ question, topK })
    });
    return RagPlaygroundResponseSchema.parse(raw);
  }
}
