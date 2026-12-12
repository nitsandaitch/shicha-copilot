import type { LLMProvider } from '@shicha/shared';
import type { GatewayConfig } from '../config.js';
import { ClaudeLLMProvider } from './claudeProvider.js';
import { GeminiLLMProvider } from './geminiProvider.js';
import { StreamingMockLLMProvider } from './mockLlmProvider.js';

export function createLlmProvider(config: GatewayConfig): LLMProvider {
  if (config.LLM_PROVIDER === 'gemini') {
    return new GeminiLLMProvider({
      apiKey: config.GEMINI_API_KEY,
      liveModel: config.GEMINI_LIVE_MODEL,
      deepModel: config.GEMINI_DEEP_MODEL,
      baseUrl: config.GEMINI_BASE_URL
    });
  }
  if (config.LLM_PROVIDER === 'anthropic') {
    return new ClaudeLLMProvider({
      apiKey: config.ANTHROPIC_API_KEY,
      liveModel: config.LLM_LIVE_MODEL,
      deepModel: config.LLM_DEEP_MODEL,
      baseUrl: config.ANTHROPIC_BASE_URL
    });
  }
  return new StreamingMockLLMProvider({
    ttftMs: config.MOCK_LLM_TTFT_MS
  });
}
