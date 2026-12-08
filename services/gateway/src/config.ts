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
  GATEWAY_MAX_SESSIONS_PER_USER: z.coerce.number().int().min(1).max(10).default(2)
});

export type GatewayConfig = z.infer<typeof GatewayEnvSchema> & {
  readonly defaultKeyterms: readonly string[];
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
  return {
    ...parsed,
    defaultKeyterms: parsed.STT_DEFAULT_KEYTERMS.split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  };
}
