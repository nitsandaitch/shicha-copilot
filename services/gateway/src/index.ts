import {
  MockLLMProvider,
  MockSTTProvider,
  type LLMProvider,
  type STTProvider
} from '@shicha/shared';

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
