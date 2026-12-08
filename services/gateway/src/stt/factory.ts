import type { STTProvider } from '@shicha/shared';
import type { GatewayConfig } from '../config.js';
import { DeepgramSTTProvider } from './deepgramProvider.js';
import { ScriptedMockSTTProvider } from './scriptedMockProvider.js';
import { SonioxSTTProvider } from './sonioxProvider.js';

export interface SttProviderPair {
  readonly primary: STTProvider;
  readonly fallback: STTProvider | null;
}

function build(kind: 'mock' | 'soniox' | 'deepgram', config: GatewayConfig): STTProvider {
  switch (kind) {
    case 'soniox':
      return new SonioxSTTProvider({
        apiKey: config.SONIOX_API_KEY,
        wsUrl: config.SONIOX_WS_URL,
        model: config.SONIOX_MODEL,
        maxEndpointDelayMs: config.SONIOX_MAX_ENDPOINT_DELAY_MS
      });
    case 'deepgram':
      return new DeepgramSTTProvider({
        apiKey: config.DEEPGRAM_API_KEY,
        baseUrl: config.DEEPGRAM_WS_URL,
        model: config.DEEPGRAM_MODEL
      });
    case 'mock':
      return new ScriptedMockSTTProvider({
        processingDelayMs: config.MOCK_STT_PROCESSING_DELAY_MS
      });
  }
}

export function createSttProviders(config: GatewayConfig): SttProviderPair {
  const primary = build(config.STT_PROVIDER, config);
  const fallbackKind = config.STT_FALLBACK_PROVIDER;
  const fallback =
    fallbackKind === 'none' || fallbackKind === config.STT_PROVIDER
      ? null
      : build(fallbackKind, config);
  return { primary, fallback };
}
