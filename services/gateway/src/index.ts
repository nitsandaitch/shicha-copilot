import {
  MockLLMProvider,
  MockSTTProvider,
  type LLMProvider,
  type STTProvider
} from '@shicha/shared';

export * from './auth.js';
export * from './config.js';
export * from './liveSession.js';
export * from './server.js';
export * from './stt/sonioxProvider.js';
export * from './stt/deepgramProvider.js';
export * from './stt/scriptedMockProvider.js';
export * from './stt/failoverProvider.js';
export * from './stt/factory.js';
export * from './llm/claudeSchema.js';
export * from './llm/claudeProvider.js';
export * from './llm/geminiProvider.js';
export * from './llm/mockLlmProvider.js';
export * from './llm/factory.js';
export * from './orchestrator/turnDetector.js';
export * from './orchestrator/triggerEngine.js';
export * from './orchestrator/contextBuilder.js';
export * from './orchestrator/guardrails.js';
export * from './orchestrator/cardRanker.js';
export * from './orchestrator/orchestrator.js';
export * from './orchestrator/playbookTracker.js';
export * from './rag/extractors.js';
export * from './rag/hebrewChunker.js';
export * from './rag/embeddings.js';
export * from './rag/knowledgeStore.js';
export * from './rag/knowledgeService.js';
export * from './rag/factory.js';
export * from './eval/sttEval.js';
export * from './eval/suggestionEval.js';
export * from './enterprise/tenantStore.js';
export * from './enterprise/routes.js';

export interface GatewayHealthStatus {
  readonly status: 'ok';
  readonly service: 'gateway';
  readonly sttProvider: string;
  readonly llmProvider: string;
  readonly storesAudioToDisk: false;
}

export interface GatewayDependencies {
  readonly sttProvider: STTProvider;
  readonly llmProvider: LLMProvider;
}

export function createDefaultGatewayDependencies(): GatewayDependencies {
  return {
    sttProvider: new MockSTTProvider(),
    llmProvider: new MockLLMProvider()
  };
}

export function getGatewayHealth(
  deps: GatewayDependencies = createDefaultGatewayDependencies()
): GatewayHealthStatus {
  return {
    status: 'ok',
    service: 'gateway',
    sttProvider: deps.sttProvider.name,
    llmProvider: deps.llmProvider.name,
    storesAudioToDisk: false
  };
}
