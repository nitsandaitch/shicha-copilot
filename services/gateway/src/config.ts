import { z } from 'zod';

/** תצורת ה-Gateway — כל המפתחות בצד שרת בלבד (כלל 6) */
const GatewayEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  GATEWAY_HOST: z.string().default('0.0.0.0'),
  GATEWAY_PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET חייב להיות באורך 32 תווים לפחות'),
  STT_PROVIDER: z.enum(['mock', 'soniox', 'deepgram']).default('mock'),
  STT_FALLBACK_PROVIDER: z.enum(['none', 'mock', 'soniox', 'deepgram']).default('mock'),
  SONIOX_API_KEY: z.string().default(''),
  SONIOX_WS_URL: z.string().url().default('wss://stt-rt.soniox.com/transcribe-websocket'),
  SONIOX_MODEL: z.string().default('stt-rt-v6'),
  SONIOX_MAX_ENDPOINT_DELAY_MS: z.coerce.number().int().min(500).max(3000).default(1200),
  DEEPGRAM_API_KEY: z.string().default(''),
  DEEPGRAM_WS_URL: z.string().url().default('wss://api.deepgram.com/v1/listen'),
  DEEPGRAM_MODEL: z.string().default('nova-3'),
  STT_DEFAULT_KEYTERMS: z.string().default(''),
  MOCK_STT_PROCESSING_DELAY_MS: z.coerce.number().int().min(0).max(5000).default(180),
  LLM_PROVIDER: z.enum(['mock', 'anthropic', 'gemini']).default('mock'),
  ANTHROPIC_API_KEY: z.string().default(''),
  ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  LLM_LIVE_MODEL: z.string().min(1).default('claude-haiku-4-5'),
  LLM_DEEP_MODEL: z.string().min(1).default('claude-sonnet-4-5'),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com'),
  GEMINI_LIVE_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_DEEP_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  MOCK_LLM_TTFT_MS: z.coerce.number().int().min(0).max(5000).default(45),
  LLM_FORBIDDEN_TERMS: z.string().default('התחייבות משפטית,הנחה של 50%,בחינם לתמיד'),
  KNOWLEDGE_STORE: z.enum(['memory', 'postgres']).default('memory'),
  DATABASE_URL: z
    .string()
    .default('postgresql://shicha_app:shicha_app_local_dev@localhost:5432/shicha'),
  EMBEDDING_PROVIDER: z.enum(['mock', 'http']).default('mock'),
  EMBEDDING_API_KEY: z.string().default(''),
  EMBEDDING_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  GATEWAY_MAX_SESSIONS_PER_USER: z.coerce.number().int().min(1).max(10).default(2),
  DASHBOARD_ORIGIN: z.string().default('http://localhost:3000'),
  HUBSPOT_ACCESS_TOKEN: z.string().default(''),
  HUBSPOT_BASE_URL: z.string().url().default('https://api.hubapi.com'),
  HUBSPOT_API_VERSION: z.string().default('2026-09'),
  MONDAY_API_TOKEN: z.string().default(''),
  MONDAY_BOARD_ID: z.string().default(''),
  MONDAY_ENDPOINT_URL: z.string().url().default('https://api.monday.com/v2'),
  MONDAY_API_VERSION: z.string().default('2026-10'),
  GOOGLE_CALENDAR_ACCESS_TOKEN: z.string().default(''),
  GOOGLE_CALENDAR_ID: z.string().default('primary')
});

export type GatewayConfig = z.infer<typeof GatewayEnvSchema> & {
  readonly defaultKeyterms: readonly string[];
  readonly forbiddenTerms: readonly string[];
};

const INSECURE_SECRET_MARKERS = ['replace-with', 'changeme', 'dev-only'];

export function loadGatewayConfig(env: NodeJS.ProcessEnv | Record<string, string | undefined>): GatewayConfig {
  const parsed = GatewayEnvSchema.parse(env);
  if (
    parsed.NODE_ENV === 'production' &&
    INSECURE_SECRET_MARKERS.some((m) => parsed.JWT_SECRET.includes(m))
  ) {
    throw new Error('JWT_SECRET לדוגמה אסור בסביבת production');
  }
  if (parsed.NODE_ENV === 'production' && parsed.STT_PROVIDER === 'mock') {
    throw new Error('STT_PROVIDER=mock אסור בסביבת production');
  }
  if (parsed.NODE_ENV === 'production' && parsed.LLM_PROVIDER === 'mock') {
    throw new Error('LLM_PROVIDER=mock אסור בסביבת production');
  }
  return {
    ...parsed,
    defaultKeyterms: parsed.STT_DEFAULT_KEYTERMS.split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    forbiddenTerms: parsed.LLM_FORBIDDEN_TERMS.split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  };
}
