import type { GatewayConfig } from '../config.js';
import {
  HttpEmbeddingProvider,
  MultilingualMockEmbeddingProvider
} from './embeddings.js';
import { KnowledgeBaseService } from './knowledgeService.js';
import {
  InMemoryRlsKnowledgeStore,
  PostgresKnowledgeStore
} from './knowledgeStore.js';

export function createKnowledgeBaseService(config: GatewayConfig): KnowledgeBaseService {
  const store =
    config.KNOWLEDGE_STORE === 'postgres'
      ? new PostgresKnowledgeStore(config.DATABASE_URL)
      : new InMemoryRlsKnowledgeStore();

  const embeddings =
    config.EMBEDDING_PROVIDER === 'http'
      ? new HttpEmbeddingProvider({
          apiKey: config.EMBEDDING_API_KEY,
          baseUrl: config.EMBEDDING_BASE_URL,
          model: config.EMBEDDING_MODEL
        })
      : new MultilingualMockEmbeddingProvider();

  return new KnowledgeBaseService({ store, embeddings });
}
