import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import {
  CreatePlaybookRequestSchema,
  KnowledgeUploadRequestSchema,
  KnowledgeUrlImportRequestSchema,
  LIVE_WS_PATH,
  RagPlaygroundRequestSchema,
  TranscriptEventSchema,
  type LLMProvider,
  type STTProvider
} from '@shicha/shared';
import {
  PostCallJobQueue,
  type CalendarProvider,
  type HubSpotCRMProvider,
  type MondayCRMProvider,
  type WebhookDispatcher
} from '@shicha/worker';
import { z } from 'zod';
import { extractBearerToken, GatewayAuth, type AuthClaims } from './auth.js';
import type { GatewayConfig } from './config.js';
import { registerEnterpriseRoutes } from './enterprise/routes.js';
import { EnterpriseTenantStore } from './enterprise/tenantStore.js';
import { LiveGatewaySession } from './liveSession.js';
import { createLlmProvider } from './llm/factory.js';
import {
  LivePlaybookTracker,
  TenantPlaybookRegistry
} from './orchestrator/playbookTracker.js';
import { createKnowledgeBaseService } from './rag/factory.js';
import type { KnowledgeBaseService } from './rag/knowledgeService.js';
import { createSttProviders } from './stt/factory.js';

export interface GatewayServerOptions {
  readonly config: GatewayConfig;
  readonly primaryStt?: STTProvider;
  readonly fallbackStt?: STTProvider | null;
  readonly llmProvider?: LLMProvider;
  readonly knowledgeService?: KnowledgeBaseService;
  readonly postCallQueue?: PostCallJobQueue;
  readonly playbookRegistry?: TenantPlaybookRegistry;
  readonly enterpriseStore?: EnterpriseTenantStore;
  readonly hubspotProvider?: HubSpotCRMProvider | null;
  readonly mondayProvider?: MondayCRMProvider | null;
  readonly webhookDispatcher?: WebhookDispatcher;
  readonly calendarProvider?: CalendarProvider;
  readonly logger?: boolean;
}

export interface RunningGatewayServer {
  readonly app: FastifyInstance;
  readonly auth: GatewayAuth;
  readonly knowledgeService: KnowledgeBaseService;
  readonly postCallQueue: PostCallJobQueue;
  readonly playbookRegistry: TenantPlaybookRegistry;
  readonly enterpriseStore: EnterpriseTenantStore;
  readonly address: () => string;
  readonly wsUrl: () => string;
  readonly close: () => Promise<void>;
}

const DevTokenBodySchema = z.object({
  sub: z.string().min(1).max(80).default('rep_local_dev'),
  tid: z.string().min(1).max(80).default('tenant_local_dev'),
  role: z.enum(['rep', 'manager', 'admin']).default('rep')
});

const WrapUpGenerateBodySchema = z.object({
  repName: z.string().max(80).optional(),
  customerName: z.string().max(80).optional(),
  playbookId: z.string().max(64).optional(),
  durationSeconds: z.number().nonnegative().optional(),
  transcript: z.array(TranscriptEventSchema).min(1).max(5000)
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
  const knowledgeService = options.knowledgeService ?? createKnowledgeBaseService(config);
  const postCallQueue = options.postCallQueue ?? new PostCallJobQueue();
  const playbookRegistry = options.playbookRegistry ?? new TenantPlaybookRegistry();
  const enterpriseStore = options.enterpriseStore ?? new EnterpriseTenantStore();

  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 12 * 1024 * 1024 });
  await app.register(websocket, {
    options: { maxPayload: 128 * 1024 }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const reqOrigin = req.headers.origin;
    if (
      reqOrigin &&
      (reqOrigin === config.DASHBOARD_ORIGIN || config.NODE_ENV !== 'production')
    ) {
      reply.header('Access-Control-Allow-Origin', reqOrigin);
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    return payload;
  });

  app.options('/*', async (_req, reply) => {
    return reply.code(204).send();
  });

  const activeByUser = new Map<string, Set<LiveGatewaySession>>();
  const allSessions = new Set<LiveGatewaySession>();

  const requireHttpAuth = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      await reply.code(401).send({ error: 'UNAUTHORIZED', messageHe: 'חסר אסימון אימות (JWT)' });
      return;
    }
    try {
      req.authClaims = await auth.verify(token);
    } catch {
      await reply
        .code(401)
        .send({ error: 'INVALID_TOKEN', messageHe: 'אסימון אימות אינו תקף או פג תוקף' });
    }
  };

  app.get('/health', async () => ({
    status: 'ok' as const,
    service: 'gateway' as const,
    sttProvider: fallbackStt ? `${primaryStt.name}→${fallbackStt.name}` : primaryStt.name,
    llmProvider: llmProvider.name,
    knowledgeStore: knowledgeService.store.backendName,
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
      const token = await auth.issue(parsed.data, 86400);
      return reply.code(200).send({ token, claims: parsed.data });
    });
  }

  // ============================================================================
  // מאגר ידע ו-RAG Playground — כל נתיב מבודד לפי tenantId מתוך ה-JWT (RLS)
  // ============================================================================
  app.get('/api/knowledge/docs', { preHandler: requireHttpAuth }, async (req) => {
    const tenantId = req.authClaims!.tid;
    const docs = await knowledgeService.listDocuments(tenantId);
    return { docs };
  });

  app.post('/api/knowledge/upload', { preHandler: requireHttpAuth }, async (req, reply) => {
    const parsed = KnowledgeUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_UPLOAD_PAYLOAD',
        messageHe: 'נתוני העלאת המסמך אינם תקינים',
        issues: parsed.error.issues
      });
    }
    try {
      const claims = req.authClaims!;
      const doc = await knowledgeService.uploadDocument(claims.tid, parsed.data);
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'knowledge.uploaded',
        targetType: 'knowledge_doc',
        targetId: doc.id,
        summaryHe: `הועלה מסמך למאגר הידע: ${doc.title}`
      });
      return reply.code(201).send({ doc });
    } catch (err) {
      return reply.code(400).send({
        error: 'UPLOAD_FAILED',
        messageHe: err instanceof Error ? err.message : 'שגיאה בעיבוד המסמך'
      });
    }
  });

  app.post('/api/knowledge/url', { preHandler: requireHttpAuth }, async (req, reply) => {
    const parsed = KnowledgeUrlImportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_URL_PAYLOAD',
        messageHe: 'כתובת ה-URL אינה תקינה'
      });
    }
    try {
      const claims = req.authClaims!;
      const doc = await knowledgeService.importUrl(claims.tid, parsed.data);
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'knowledge.uploaded',
        targetType: 'knowledge_doc',
        targetId: doc.id,
        summaryHe: `יובא עמוד למאגר הידע: ${doc.title}`
      });
      return reply.code(201).send({ doc });
    } catch (err) {
      return reply.code(400).send({
        error: 'URL_IMPORT_FAILED',
        messageHe: err instanceof Error ? err.message : 'שגיאה בייבוא ה-URL'
      });
    }
  });

  app.delete<{ Params: { docId: string } }>(
    '/api/knowledge/docs/:docId',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const claims = req.authClaims!;
      const deleted = await knowledgeService.deleteDocument(
        claims.tid,
        req.params.docId
      );
      if (!deleted) {
        return reply.code(404).send({
          error: 'DOC_NOT_FOUND',
          messageHe: 'המסמך לא נמצא במאגר הארגון'
        });
      }
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'knowledge.deleted',
        targetType: 'knowledge_doc',
        targetId: req.params.docId,
        summaryHe: `נמחק מסמך ממאגר הידע: ${req.params.docId}`
      });
      return reply.code(200).send({ deleted: true });
    }
  );

  app.post('/api/knowledge/playground', { preHandler: requireHttpAuth }, async (req, reply) => {
    const parsed = RagPlaygroundRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_PLAYGROUND_REQUEST',
        messageHe: 'נא להזין שאלה תקינה (לפחות 2 תווים)'
      });
    }
    const result = await knowledgeService.runPlaygroundQuestion({
      tenantId: req.authClaims!.tid,
      question: parsed.data.question,
      topK: parsed.data.topK,
      llmProvider,
      forbiddenTerms: config.forbiddenTerms
    });
    return reply.code(200).send(result);
  });

  // ============================================================================
  // שלב 6 — פלייבוקים (BANT + מותאם) ותוצרי אחרי-שיחה (Wrap-Up)
  // ============================================================================
  app.get('/api/playbooks', { preHandler: requireHttpAuth }, async (req) => {
    return { playbooks: playbookRegistry.listForTenant(req.authClaims!.tid) };
  });

  app.post('/api/playbooks', { preHandler: requireHttpAuth }, async (req, reply) => {
    const parsed = CreatePlaybookRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_PLAYBOOK',
        messageHe: 'מבנה הפלייבוק אינו תקין',
        issues: parsed.error.issues
      });
    }
    const claims = req.authClaims!;
    const playbook = playbookRegistry.createForTenant(claims.tid, parsed.data);
    enterpriseStore.recordAudit({
      tenantId: claims.tid,
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'playbook.created',
      targetType: 'playbook',
      targetId: playbook.id,
      summaryHe: `נוצר פלייבוק חדש: ${playbook.nameHe}`
    });
    return reply.code(201).send({ playbook });
  });

  app.post<{ Params: { callId: string } }>(
    '/api/calls/:callId/wrapup',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const parsed = WrapUpGenerateBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_WRAPUP_INPUT',
          messageHe: 'נדרש תמלול תקין ליצירת סיכום ומשוב אחרי שיחה'
        });
      }
      const tenantId = req.authClaims!.tid;
      const template = parsed.data.playbookId
        ? (playbookRegistry.findForTenant(tenantId, parsed.data.playbookId) ?? undefined)
        : undefined;
      const tracker = new LivePlaybookTracker(template);
      for (const ev of parsed.data.transcript) {
        tracker.ingestTurn(ev);
      }

      const wrapUp = await postCallQueue.enqueueAndRun({
        callId: req.params.callId,
        tenantId,
        repName: parsed.data.repName ?? req.authClaims!.sub,
        customerName: parsed.data.customerName,
        durationSeconds: parsed.data.durationSeconds,
        transcript: parsed.data.transcript,
        playbookSummary: tracker.getWrapUpSummary()
      });
      return reply.code(200).send({ wrapUp });
    }
  );

  app.get<{ Params: { callId: string } }>(
    '/api/calls/:callId/wrapup',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const wrapUp = postCallQueue.getWrapUpForTenant(req.authClaims!.tid, req.params.callId);
      if (!wrapUp) {
        return reply.code(404).send({
          error: 'WRAPUP_NOT_FOUND',
          messageHe: 'לא נמצא סיכום שיחה לשיחה זו בארגון'
        });
      }
      return reply.code(200).send({ wrapUp });
    }
  );

  // ============================================================================
  // שלב 7 — דשבורד ארגוני, RBAC, פרטיות/DSAR, Audit Log, CRM Sync, Webhooks ויומן
  // ============================================================================
  registerEnterpriseRoutes({
    app,
    config,
    requireHttpAuth,
    postCallQueue,
    enterpriseStore,
    hubspotProvider: options.hubspotProvider,
    mondayProvider: options.mondayProvider,
    webhookDispatcher: options.webhookDispatcher,
    calendarProvider: options.calendarProvider
  });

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
        knowledgeService,
        postCallQueue,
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
    knowledgeService,
    postCallQueue,
    playbookRegistry,
    enterpriseStore,
    address: () => defaultHttpUrl,
    wsUrl: () => `${defaultHttpUrl.replace(/^http/, 'ws')}${LIVE_WS_PATH}`,
    async close(): Promise<void> {
      await Promise.allSettled([...allSessions].map((s) => s.cleanup()));
      await app.close();
      await knowledgeService.store.close?.();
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
