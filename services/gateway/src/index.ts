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
export * from './eval/sttEval.js';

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
