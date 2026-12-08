import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import {
  LIVE_WS_PATH,
  type LLMProvider,
  type STTProvider
} from '@shicha/shared';
import { z } from 'zod';
import { extractBearerToken, GatewayAuth, type AuthClaims } from './auth.js';
import type { GatewayConfig } from './config.js';
import { LiveGatewaySession } from './liveSession.js';
import { createLlmProvider } from './llm/factory.js';
import { createSttProviders } from './stt/factory.js';

export interface GatewayServerOptions {
  readonly config: GatewayConfig;
  readonly primaryStt?: STTProvider;
  readonly fallbackStt?: STTProvider | null;
  readonly llmProvider?: LLMProvider;
  readonly logger?: boolean;
}

export interface RunningGatewayServer {
  readonly app: FastifyInstance;
  readonly auth: GatewayAuth;
  readonly address: () => string;
  readonly wsUrl: () => string;
  readonly close: () => Promise<void>;
}

const DevTokenBodySchema = z.object({
  sub: z.string().min(1).max(80).default('rep_local_dev'),
  tid: z.string().min(1).max(80).default('tenant_local_dev'),
  role: z.enum(['rep', 'manager', 'admin']).default('rep')
});

declare module 'fastify' {
  interface FastifyRequest {
    authClaims?: AuthClaims;
  }
}

export async function createGatewayServer(
  options: GatewayServerOptions
): Promise<RunningGatewayServer> {
  const { config } = options;
  const auth = new GatewayAuth(config.JWT_SECRET);
  const autoProviders = createSttProviders(config);
  const primaryStt = options.primaryStt ?? autoProviders.primary;
  const fallbackStt = options.fallbackStt !== undefined ? options.fallbackStt : autoProviders.fallback;
  const llmProvider = options.llmProvider ?? createLlmProvider(config);

  const app = Fastify({ logger: options.logger ?? false });
  await app.register(websocket, {
    options: { maxPayload: 128 * 1024 }
  });

  const activeByUser = new Map<string, Set<LiveGatewaySession>>();
  const allSessions = new Set<LiveGatewaySession>();

  app.get('/health', async () => ({
    status: 'ok' as const,
    service: 'gateway' as const,
    sttProvider: fallbackStt ? `${primaryStt.name}→${fallbackStt.name}` : primaryStt.name,
    llmProvider: llmProvider.name,
    storesAudioToDisk: false as const,
    activeSessions: allSessions.size
  }));

  // הנפקת JWT מקומית לפיתוח ובדיקות בלבד — מושבתת לחלוטין ב-production
  if (config.NODE_ENV !== 'production') {
    app.post('/auth/dev-token', async (req, reply) => {
      const parsed = DevTokenBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_DEV_TOKEN_REQUEST' });
      }
      const token = await auth.issue(parsed.data, 3600);
      return reply.code(200).send({ token, claims: parsed.data });
    });
  }

  app.get(
    LIVE_WS_PATH,
    {
      websocket: true,
      preValidation: async (req, reply) => {
        const headerToken = extractBearerToken(req.headers.authorization);
        // תמיכה משנית ב-Sec-WebSocket-Protocol (`shicha-jwt.<token>`) ללקוחות דפדפן
        let token = headerToken;
        if (!token && typeof req.headers['sec-websocket-protocol'] === 'string') {
          const proto = req.headers['sec-websocket-protocol']
            .split(',')
            .map((p) => p.trim())
            .find((p) => p.startsWith('shicha-jwt.'));
          if (proto) {
            token = proto.slice('shicha-jwt.'.length);
          }
        }
        if (!token) {
          return reply.code(401).send({ error: 'UNAUTHORIZED', messageHe: 'חסר אסימון אימות (JWT)' });
        }
        try {
          const claims = await auth.verify(token);
          const userSet = activeByUser.get(claims.sub);
          if (userSet && userSet.size >= config.GATEWAY_MAX_SESSIONS_PER_USER) {
            return reply
              .code(429)
              .send({ error: 'TOO_MANY_SESSIONS', messageHe: 'חריגה ממספר חיבורי שיחה מקבילים למשתמש' });
          }
          req.authClaims = claims;
        } catch {
          return reply
            .code(401)
            .send({ error: 'INVALID_TOKEN', messageHe: 'אסימון אימות אינו תקף או פג תוקף' });
        }
      }
    },
    (socket, req) => {
      const claims = req.authClaims;
      if (!claims) {
        socket.close(1008, 'Unauthorized');
        return;
      }

      let userSet = activeByUser.get(claims.sub);
      if (!userSet) {
        userSet = new Set();
        activeByUser.set(claims.sub, userSet);
      }

      const session = new LiveGatewaySession({
        socket,
        claims,
        primaryStt,
        fallbackStt,
        llmProvider,
        defaultKeyterms: config.defaultKeyterms,
        forbiddenTerms: config.forbiddenTerms,
        onClosed: () => {
          allSessions.delete(session);
          const set = activeByUser.get(claims.sub);
          set?.delete(session);
          if (set && set.size === 0) {
            activeByUser.delete(claims.sub);
          }
        }
      });

      userSet.add(session);
      allSessions.add(session);
    }
  );

  const defaultHttpUrl = `http://127.0.0.1:${config.GATEWAY_PORT}`;

  return {
    app,
    auth,
    address: () => defaultHttpUrl,
    wsUrl: () => `${defaultHttpUrl.replace(/^http/, 'ws')}${LIVE_WS_PATH}`,
    async close(): Promise<void> {
      await Promise.allSettled([...allSessions].map((s) => s.cleanup()));
      await app.close();
    }
  };
}

export async function startGatewayServer(
  options: GatewayServerOptions
): Promise<RunningGatewayServer> {
  const srv = await createGatewayServer(options);
  const addr = await srv.app.listen({
    host: options.config.GATEWAY_HOST,
    port: options.config.GATEWAY_PORT
  });
  return {
    ...srv,
    address: () => addr,
    wsUrl: () => `${addr.replace(/^http/, 'ws')}${LIVE_WS_PATH}`
  };
}
