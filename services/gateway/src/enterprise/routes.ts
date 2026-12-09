import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AuditActionSchema,
  CreateOrgCueRequestSchema,
  CreateWebhookRequestSchema,
  CrmSyncRequestSchema,
  InviteUserRequestSchema,
  MockCRMProvider,
  UpdatePrivacySettingsRequestSchema,
  UpdateUserRoleRequestSchema,
  WebhookEventTypeSchema,
  type CrmSyncAttempt,
  type DsarExportBundle,
  type UserRole
} from '@shicha/shared';
import {
  CrmSyncError,
  GoogleCalendarProvider,
  HubSpotCRMProvider,
  MockCalendarProvider,
  MondayCRMProvider,
  WebhookDispatcher,
  type CalendarProvider,
  type PostCallJobQueue
} from '@shicha/worker';
import { z } from 'zod';
import type { GatewayConfig } from '../config.js';
import type { EnterpriseTenantStore } from './tenantStore.js';

export interface EnterpriseRoutesDeps {
  readonly app: FastifyInstance;
  readonly config: GatewayConfig;
  readonly requireHttpAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  readonly postCallQueue: PostCallJobQueue;
  readonly enterpriseStore: EnterpriseTenantStore;
  readonly hubspotProvider?: HubSpotCRMProvider | null;
  readonly mondayProvider?: MondayCRMProvider | null;
  readonly webhookDispatcher?: WebhookDispatcher;
  readonly calendarProvider?: CalendarProvider;
}

const ManualWebhookDispatchBodySchema = z.object({
  event: WebhookEventTypeSchema,
  callId: z.string().min(1).optional(),
  payload: z.record(z.unknown()).default({})
});

export function registerEnterpriseRoutes(deps: EnterpriseRoutesDeps): void {
  const { app, config, requireHttpAuth, postCallQueue, enterpriseStore } = deps;
  const mockCrm = new MockCRMProvider();
  const webhookDispatcher = deps.webhookDispatcher ?? new WebhookDispatcher();

  const resolveHubSpot = (): HubSpotCRMProvider | null => {
    if (deps.hubspotProvider !== undefined) {
      return deps.hubspotProvider;
    }
    if (!config.HUBSPOT_ACCESS_TOKEN) {
      return null;
    }
    return new HubSpotCRMProvider({
      accessToken: config.HUBSPOT_ACCESS_TOKEN,
      baseUrl: config.HUBSPOT_BASE_URL,
      apiVersion: config.HUBSPOT_API_VERSION
    });
  };

  const resolveMonday = (): MondayCRMProvider | null => {
    if (deps.mondayProvider !== undefined) {
      return deps.mondayProvider;
    }
    if (!config.MONDAY_API_TOKEN || !config.MONDAY_BOARD_ID) {
      return null;
    }
    return new MondayCRMProvider({
      apiToken: config.MONDAY_API_TOKEN,
      boardId: config.MONDAY_BOARD_ID,
      endpointUrl: config.MONDAY_ENDPOINT_URL,
      apiVersion: config.MONDAY_API_VERSION
    });
  };

  const calendarProvider: CalendarProvider =
    deps.calendarProvider ??
    (config.GOOGLE_CALENDAR_ACCESS_TOKEN
      ? new GoogleCalendarProvider({
          accessToken: config.GOOGLE_CALENDAR_ACCESS_TOKEN,
          calendarId: config.GOOGLE_CALENDAR_ID
        })
      : new MockCalendarProvider());

  const requireRoles =
    (allowed: readonly UserRole[]) =>
    async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      await requireHttpAuth(req, reply);
      if (reply.sent) {
        return;
      }
      const role = req.authClaims?.role;
      if (!role || !allowed.includes(role)) {
        await reply.code(403).send({
          error: 'FORBIDDEN',
          messageHe: 'אין לך הרשאת תפקיד (RBAC) לביצוע פעולה זו'
        });
      }
    };

  const dispatchTenantWebhooks = async (
    tenantId: string,
    event: 'call.completed' | 'summary.ready' | 'feedback.ready',
    payload: Record<string, unknown>,
    actorId: string,
    actorRole: UserRole
  ) => {
    const records = enterpriseStore
      .listWebhookRecords(tenantId)
      .filter((r) => r.subscription.active && r.subscription.events.includes(event));
    const deliveries = [];
    for (const rec of records) {
      const delivery = await webhookDispatcher.dispatch(
        {
          subscriptionId: rec.subscription.id,
          tenantId,
          targetUrl: rec.subscription.targetUrl,
          secret: rec.secret
        },
        event,
        payload
      );
      enterpriseStore.recordWebhookDelivery(delivery);
      deliveries.push(delivery);
    }
    if (deliveries.length > 0) {
      enterpriseStore.recordAudit({
        tenantId,
        actorId,
        actorRole,
        action: 'webhook.dispatched',
        targetType: 'webhook',
        targetId: event,
        summaryHe: `נשלחו ${deliveries.length} התראות Webhook עבור אירוע ${event}`
      });
    }
    return deliveries;
  };

  // ============================================================================
  // Public REST API (v1) + שיחות, מחיקה מיידית (AC-28), ייצוא DSAR ו-CRM Sync (AC-21)
  // ============================================================================
  app.get('/api/v1/conversations', { preHandler: requireHttpAuth }, async (req) => {
    const tenantId = req.authClaims!.tid;
    const conversations = postCallQueue.listWrapUpsForTenant(tenantId);
    const crmAttempts = enterpriseStore.listCrmAttempts(tenantId);
    return { conversations, crmAttempts };
  });

  app.get<{ Params: { callId: string } }>(
    '/api/v1/conversations/:callId',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const claims = req.authClaims!;
      const wrapUp = postCallQueue.getWrapUpForTenant(claims.tid, req.params.callId);
      if (!wrapUp) {
        return reply.code(404).send({
          error: 'CALL_NOT_FOUND',
          messageHe: 'השיחה לא נמצאה בארגון'
        });
      }
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'call.viewed',
        targetType: 'call',
        targetId: req.params.callId,
        summaryHe: `צפייה בסיכום ותמלול השיחה ${req.params.callId}`
      });
      const crmAttempts = enterpriseStore.listCrmAttempts(claims.tid, req.params.callId);
      return reply.code(200).send({ wrapUp, crmAttempts });
    }
  );

  app.delete<{ Params: { callId: string } }>(
    '/api/calls/:callId',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const claims = req.authClaims!;
      const deleted = postCallQueue.deleteWrapUpForTenant(claims.tid, req.params.callId);
      if (!deleted) {
        return reply.code(404).send({
          error: 'CALL_NOT_FOUND',
          messageHe: 'השיחה לא נמצאה למחיקה'
        });
      }
      enterpriseStore.deleteCrmAttemptsForCall(claims.tid, req.params.callId);
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'call.deleted',
        targetType: 'call',
        targetId: req.params.callId,
        summaryHe: `מחיקה מיידית של שיחה ${req.params.callId} ותוצרי אחרי-שיחה (AC-28)`
      });
      return reply.code(200).send({ deleted: true, callId: req.params.callId });
    }
  );

  app.post<{ Params: { callId: string } }>(
    '/api/calls/:callId/export',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const claims = req.authClaims!;
      const wrapUp = postCallQueue.getWrapUpForTenant(claims.tid, req.params.callId);
      if (!wrapUp) {
        return reply.code(404).send({
          error: 'CALL_NOT_FOUND',
          messageHe: 'השיחה לא נמצאה לייצוא DSAR'
        });
      }
      const bundle: DsarExportBundle = {
        exportedAtIso: new Date().toISOString(),
        tenantId: claims.tid,
        callId: req.params.callId,
        wrapUp,
        crmSyncAttempts: enterpriseStore.listCrmAttempts(claims.tid, req.params.callId)
      };
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'call.exported',
        targetType: 'call',
        targetId: req.params.callId,
        summaryHe: `ייצוא נתוני שיחה (DSAR JSON) עבור ${req.params.callId}`
      });
      return reply.code(200).send({ exportBundle: bundle });
    }
  );

  app.post<{ Params: { callId: string } }>(
    '/api/calls/:callId/sync',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const claims = req.authClaims!;
      const parsed = CrmSyncRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_CRM_SYNC_REQUEST',
          messageHe: 'נתוני סנכרון ה-CRM אינם תקינים',
          issues: parsed.error.issues
        });
      }

      const wrapUp = postCallQueue.getWrapUpForTenant(claims.tid, req.params.callId);
      if (!wrapUp) {
        return reply.code(404).send({
          error: 'CALL_NOT_FOUND',
          messageHe: 'לא נמצא סיכום שיחה לסנכרון'
        });
      }

      const attemptId = `sync_${crypto.randomBytes(5).toString('hex')}`;
      const attemptedAtIso = new Date().toISOString();
      const payload = {
        callId: wrapUp.callId,
        externalAccountName: parsed.data.externalAccountName,
        contactEmail: parsed.data.contactEmail,
        summaryBulletsHe: [
          ...wrapUp.summaryBulletsHe,
          ...wrapUp.keyPoints.decisionsHe
        ],
        actionItemsHe: wrapUp.actionItems.map((t) => ({
          title: t.titleHe,
          owner: t.owner
        }))
      };

      try {
        let matchedRecordId: string | undefined;
        let createdNoteId: string | undefined;
        let createdTaskIds: string[] = [];

        if (parsed.data.provider === 'hubspot') {
          const hs = resolveHubSpot();
          if (!hs) {
            throw new CrmSyncError(
              'חיבור HubSpot לא מוגדר בשרת (חסר HUBSPOT_ACCESS_TOKEN)',
              false
            );
          }
          const res = await hs.syncCallDetailed(payload);
          matchedRecordId = res.matchedRecordId;
          createdNoteId = res.createdNoteId;
          createdTaskIds = [...res.createdTaskIds];
        } else if (parsed.data.provider === 'monday') {
          const monday = resolveMonday();
          if (!monday) {
            throw new CrmSyncError(
              'חיבור Monday.com לא מוגדר בשרת (חסר MONDAY_API_TOKEN או MONDAY_BOARD_ID)',
              false
            );
          }
          const res = await monday.syncCallDetailed(payload);
          matchedRecordId = res.matchedRecordId;
          createdNoteId = res.createdNoteId;
          createdTaskIds = [...res.createdTaskIds];
        } else if (parsed.data.provider === 'webhook') {
          if (!parsed.data.webhookUrl) {
            throw new CrmSyncError('נדרשת כתובת webhookUrl לסנכרון דרך Webhook', false);
          }
          const delivery = await webhookDispatcher.dispatch(
            {
              subscriptionId: 'direct_crm_sync',
              tenantId: claims.tid,
              targetUrl: parsed.data.webhookUrl,
              secret: config.JWT_SECRET
            },
            'summary.ready',
            { ...payload }
          );
          enterpriseStore.recordWebhookDelivery(delivery);
          if (delivery.status !== 'delivered') {
            throw new CrmSyncError(delivery.errorHe ?? 'שליחת ה-Webhook נכשלה', true);
          }
          matchedRecordId = delivery.id;
        } else {
          const res = await mockCrm.syncCallWrapUp(payload);
          matchedRecordId = res.matchedRecordId;
          createdNoteId = `note_${wrapUp.callId}`;
          createdTaskIds = wrapUp.actionItems.map((t) => `task_${t.id}`);
        }

        const attempt: CrmSyncAttempt = {
          id: attemptId,
          callId: wrapUp.callId,
          tenantId: claims.tid,
          provider: parsed.data.provider,
          status: 'synced',
          matchedRecordId,
          createdNoteId,
          createdTaskIds,
          retriable: false,
          attemptedAtIso
        };
        enterpriseStore.recordCrmAttempt(attempt);
        enterpriseStore.recordAudit({
          tenantId: claims.tid,
          actorId: claims.sub,
          actorRole: claims.role,
          action: 'crm.synced',
          targetType: 'call',
          targetId: wrapUp.callId,
          summaryHe: `סנכרון שיחה ${wrapUp.callId} ל-${parsed.data.provider} הושלם (${matchedRecordId ?? 'ללא מזהה'})`
        });

        await dispatchTenantWebhooks(
          claims.tid,
          'summary.ready',
          { callId: wrapUp.callId, provider: parsed.data.provider, matchedRecordId },
          claims.sub,
          claims.role
        );

        return reply.code(200).send({ attempt });
      } catch (err) {
        const retriable = err instanceof CrmSyncError ? err.retriable : true;
        const errorHe =
          err instanceof Error
            ? err.message
            : 'שגיאה בסנכרון CRM — ניתן לבצע ניסיון חוזר';
        const attempt: CrmSyncAttempt = {
          id: attemptId,
          callId: wrapUp.callId,
          tenantId: claims.tid,
          provider: parsed.data.provider,
          status: 'failed',
          createdTaskIds: [],
          errorHe,
          retriable,
          attemptedAtIso
        };
        enterpriseStore.recordCrmAttempt(attempt);
        enterpriseStore.recordAudit({
          tenantId: claims.tid,
          actorId: claims.sub,
          actorRole: claims.role,
          action: 'crm.sync_failed',
          targetType: 'call',
          targetId: wrapUp.callId,
          summaryHe: `כשל בסנכרון שיחה ${wrapUp.callId} ל-${parsed.data.provider}: ${errorHe}`
        });
        return reply.code(502).send({ error: 'CRM_SYNC_FAILED', messageHe: errorHe, attempt });
      }
    }
  );

  // ============================================================================
  // שליפים ארגוניים ואישיים (Cues)
  // ============================================================================
  app.get('/api/cues', { preHandler: requireHttpAuth }, async (req) => {
    return { cues: enterpriseStore.listCues(req.authClaims!.tid) };
  });

  app.post('/api/cues', { preHandler: requireHttpAuth }, async (req, reply) => {
    const parsed = CreateOrgCueRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_CUE',
        messageHe: 'נתוני השליף אינם תקינים'
      });
    }
    const claims = req.authClaims!;
    if (parsed.data.scope === 'team' && claims.role === 'rep') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        messageHe: 'יצירת שליף צוותי מותרת למנהלים ומנהלי מערכת בלבד'
      });
    }
    const cue = enterpriseStore.createCue(claims.tid, claims.sub, parsed.data);
    enterpriseStore.recordAudit({
      tenantId: claims.tid,
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'cue.created',
      targetType: 'cue',
      targetId: cue.id,
      summaryHe: `נוצר שליף (${cue.scope}): ${cue.tag}`
    });
    return reply.code(201).send({ cue });
  });

  app.delete<{ Params: { cueId: string } }>(
    '/api/cues/:cueId',
    { preHandler: requireHttpAuth },
    async (req, reply) => {
      const claims = req.authClaims!;
      const deleted = enterpriseStore.deleteCue(claims.tid, req.params.cueId);
      if (!deleted) {
        return reply.code(404).send({
          error: 'CUE_NOT_FOUND',
          messageHe: 'השליף לא נמצא בארגון'
        });
      }
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'cue.deleted',
        targetType: 'cue',
        targetId: req.params.cueId,
        summaryHe: `נמחק שליף ${req.params.cueId}`
      });
      return reply.code(200).send({ deleted: true });
    }
  );

  // ============================================================================
  // צוות ו-RBAC (מנהלים ומנהלי מערכת בלבד)
  // ============================================================================
  app.get(
    '/api/users',
    { preHandler: requireRoles(['admin', 'manager']) },
    async (req) => {
      return { users: enterpriseStore.listUsers(req.authClaims!.tid) };
    }
  );

  app.post(
    '/api/users',
    { preHandler: requireRoles(['admin']) },
    async (req, reply) => {
      const parsed = InviteUserRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_USER_INVITE',
          messageHe: 'פרטי הזמנת המשתמש אינם תקינים'
        });
      }
      const claims = req.authClaims!;
      const user = enterpriseStore.inviteUser(claims.tid, parsed.data);
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'user.invited',
        targetType: 'user',
        targetId: user.id,
        summaryHe: `הוזמן משתמש חדש: ${user.email} (${user.role})`
      });
      return reply.code(201).send({ user });
    }
  );

  app.patch<{ Params: { userId: string } }>(
    '/api/users/:userId/role',
    { preHandler: requireRoles(['admin']) },
    async (req, reply) => {
      const parsed = UpdateUserRoleRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_ROLE_UPDATE',
          messageHe: 'תפקיד RBAC אינו תקין'
        });
      }
      const claims = req.authClaims!;
      const updated = enterpriseStore.updateUserRole(
        claims.tid,
        req.params.userId,
        parsed.data.role
      );
      if (!updated) {
        return reply.code(404).send({
          error: 'USER_NOT_FOUND',
          messageHe: 'המשתמש לא נמצא בארגון'
        });
      }
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'user.role_updated',
        targetType: 'user',
        targetId: updated.id,
        summaryHe: `עודכנה הרשאת ${updated.email} לתפקיד ${updated.role}`
      });
      return reply.code(200).send({ user: updated });
    }
  );

  // ============================================================================
  // פרטיות, הסכמה, מדיניות שמירה ו-Audit Log (AC-28, AC-29)
  // ============================================================================
  app.get('/api/privacy', { preHandler: requireHttpAuth }, async (req) => {
    return { settings: enterpriseStore.getPrivacySettings(req.authClaims!.tid) };
  });

  app.put(
    '/api/privacy',
    { preHandler: requireRoles(['admin']) },
    async (req, reply) => {
      const parsed = UpdatePrivacySettingsRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_PRIVACY_SETTINGS',
          messageHe: 'הגדרות הפרטיות אינן תקינות'
        });
      }
      const claims = req.authClaims!;
      const settings = enterpriseStore.updatePrivacySettings(claims.tid, parsed.data);
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'privacy.updated',
        targetType: 'privacy',
        targetId: claims.tid,
        summaryHe: `עודכנה מדיניות פרטיות: שמירה ${settings.transcriptRetentionDays} ימים, אזור ${settings.dataRegion.toUpperCase()}`
      });
      return reply.code(200).send({ settings });
    }
  );

  app.get<{ Querystring: { action?: string } }>(
    '/api/audit-logs',
    { preHandler: requireRoles(['admin', 'manager']) },
    async (req) => {
      const parsedAction = req.query.action
        ? AuditActionSchema.safeParse(req.query.action)
        : null;
      const entries = enterpriseStore.listAuditLogs(
        req.authClaims!.tid,
        parsedAction?.success ? parsedAction.data : undefined
      );
      return { entries };
    }
  );

  // ============================================================================
  // אנליטיקה ארגונית, Webhooks ויומן פגישות
  // ============================================================================
  app.get('/api/analytics/summary', { preHandler: requireHttpAuth }, async (req) => {
    const tenantId = req.authClaims!.tid;
    const wrapUps = postCallQueue.listWrapUpsForTenant(tenantId);
    const summary = enterpriseStore.computeAnalytics(tenantId, wrapUps);
    return { summary };
  });

  app.get(
    '/api/webhooks',
    { preHandler: requireRoles(['admin', 'manager']) },
    async (req) => {
      const tenantId = req.authClaims!.tid;
      return {
        webhooks: enterpriseStore.listWebhooks(tenantId),
        deliveries: enterpriseStore.listWebhookDeliveries(tenantId)
      };
    }
  );

  app.post(
    '/api/webhooks',
    { preHandler: requireRoles(['admin']) },
    async (req, reply) => {
      const parsed = CreateWebhookRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_WEBHOOK',
          messageHe: 'הגדרות ה-Webhook אינן תקינות (נדרש סוד באורך 16 תווים לפחות)'
        });
      }
      const claims = req.authClaims!;
      const webhook = enterpriseStore.createWebhook(claims.tid, parsed.data);
      enterpriseStore.recordAudit({
        tenantId: claims.tid,
        actorId: claims.sub,
        actorRole: claims.role,
        action: 'webhook.created',
        targetType: 'webhook',
        targetId: webhook.id,
        summaryHe: `נוצר מנוי Webhook חדש: ${webhook.nameHe}`
      });
      return reply.code(201).send({ webhook });
    }
  );

  app.delete<{ Params: { webhookId: string } }>(
    '/api/webhooks/:webhookId',
    { preHandler: requireRoles(['admin']) },
    async (req, reply) => {
      const deleted = enterpriseStore.deleteWebhook(
        req.authClaims!.tid,
        req.params.webhookId
      );
      if (!deleted) {
        return reply.code(404).send({
          error: 'WEBHOOK_NOT_FOUND',
          messageHe: 'מנוי ה-Webhook לא נמצא'
        });
      }
      return reply.code(200).send({ deleted: true });
    }
  );

  app.post(
    '/api/webhooks/dispatch',
    { preHandler: requireRoles(['admin', 'manager']) },
    async (req, reply) => {
      const parsed = ManualWebhookDispatchBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_DISPATCH_PAYLOAD',
          messageHe: 'אירוע Webhook לא תקין'
        });
      }
      const claims = req.authClaims!;
      const deliveries = await dispatchTenantWebhooks(
        claims.tid,
        parsed.data.event,
        { callId: parsed.data.callId, ...parsed.data.payload },
        claims.sub,
        claims.role
      );
      return reply.code(200).send({ deliveries });
    }
  );

  app.get('/api/calendar/upcoming', { preHandler: requireHttpAuth }, async (_req, reply) => {
    try {
      const events = await calendarProvider.listUpcomingEvents(10);
      return reply.code(200).send({ provider: calendarProvider.name, events });
    } catch (err) {
      return reply.code(502).send({
        error: 'CALENDAR_FETCH_FAILED',
        messageHe: err instanceof Error ? err.message : 'שגיאה בטעינת פגישות מהיומן'
      });
    }
  });
}
