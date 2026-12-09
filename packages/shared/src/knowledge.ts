import { z } from 'zod';
import { SourceCitationSchema } from './schemas.js';

export const KnowledgeSourceTypeSchema = z.enum(['pdf', 'txt', 'md', 'url']);
export type KnowledgeSourceType = z.infer<typeof KnowledgeSourceTypeSchema>;

export const KnowledgeDocumentSummarySchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  title: z.string().min(1).max(200),
  sourceType: KnowledgeSourceTypeSchema,
  sourceUrl: z.string().url().optional(),
  chunkCount: z.number().int().nonnegative(),
  createdAtIso: z.string().min(1)
});
export type KnowledgeDocumentSummary = z.infer<typeof KnowledgeDocumentSummarySchema>;

export const KnowledgeUploadRequestSchema = z
  .object({
    title: z.string().min(1).max(200),
    sourceType: z.enum(['pdf', 'txt', 'md']),
    /** טקסט גולמי לקובצי TXT / MD */
    contentText: z.string().max(2_000_000).optional(),
    /** תוכן בינארי בקידוד Base64 (חובה עבור PDF, אופציונלי עבור TXT/MD) */
    contentBase64: z.string().max(10_000_000).optional()
  })
  .refine((v) => Boolean(v.contentText || v.contentBase64), {
    message: 'חובה לספק contentText או contentBase64'
  });
export type KnowledgeUploadRequest = z.infer<typeof KnowledgeUploadRequestSchema>;

export const KnowledgeUrlImportRequestSchema = z.object({
  url: z.string().url().max(2048),
  title: z.string().min(1).max(200).optional()
});
export type KnowledgeUrlImportRequest = z.infer<typeof KnowledgeUrlImportRequestSchema>;

export const RagRetrievedChunkSchema = z.object({
  chunkId: z.string().min(1),
  docId: z.string().min(1),
  title: z.string().min(1),
  page: z.number().int().positive().optional(),
  snippet: z.string().min(1),
  vectorScore: z.number(),
  bm25Score: z.number(),
  hybridScore: z.number()
});
export type RagRetrievedChunk = z.infer<typeof RagRetrievedChunkSchema>;

export const RagPlaygroundRequestSchema = z.object({
  question: z.string().min(2).max(500),
  topK: z.number().int().min(1).max(10).default(5)
});
export type RagPlaygroundRequest = z.infer<typeof RagPlaygroundRequestSchema>;

export const RagPlaygroundResponseSchema = z.object({
  question: z.string(),
  titleHe: z.string(),
  answerHe: z.string(),
  rationaleHe: z.string(),
  ungroundedWarning: z.boolean(),
  sources: z.array(SourceCitationSchema),
  retrievedChunks: z.array(RagRetrievedChunkSchema),
  traceId: z.string(),
  latencyMs: z.number().nonnegative()
});
export type RagPlaygroundResponse = z.infer<typeof RagPlaygroundResponseSchema>;

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}
