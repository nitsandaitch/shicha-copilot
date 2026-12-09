import crypto from 'node:crypto';
import type {
  AnalyticsSummary,
  AuditAction,
  AuditLogEntry,
  CreateOrgCueRequest,
  CreateWebhookRequest,
  CrmSyncAttempt,
  InviteUserRequest,
  OrgCue,
  OrgUser,
  PostCallWrapUpResult,
  PrivacySettings,
  UpdatePrivacySettingsRequest,
  UserRole,
  WebhookDelivery,
  WebhookSubscription
} from '@shicha/shared';

interface StoredWebhookRecord {
  readonly subscription: WebhookSubscription;
  readonly secret: string;
}

/**
 * מאגר ארגוני מבודד-דיירים (Tenant-isolated) לשלב 7:
 * משתמשים ו-RBAC, שליפים (Cues), הגדרות פרטיות/הסכמה/שמירה, Audit Log בלתי ניתן לעריכה (AC-29),
 * מנויי Webhook + היסטוריית מסירות, וניסיונות סנכרון CRM (AC-21).
 */
export class EnterpriseTenantStore {
  private readonly usersByTenant = new Map<string, OrgUser[]>();
  private readonly cuesByTenant = new Map<string, OrgCue[]>();
  private readonly privacyByTenant = new Map<string, PrivacySettings>();
  private readonly auditByTenant = new Map<string, AuditLogEntry[]>();
  private readonly webhooksByTenant = new Map<string, StoredWebhookRecord[]>();
  private readonly webhookDeliveriesByTenant = new Map<string, WebhookDelivery[]>();
  private readonly crmAttemptsByTenant = new Map<string, CrmSyncAttempt[]>();

  // --------------------------------------------------------------------------
  // משתמשים ו-RBAC
  // --------------------------------------------------------------------------
  public listUsers(tenantId: string): OrgUser[] {
    const existing = this.usersByTenant.get(tenantId);
    if (existing) {
      return [...existing];
    }
    const seeded: OrgUser[] = [
      {
        id: `usr_admin_${tenantId.slice(0, 6)}`,
        tenantId,
        email: 'admin@org.co.il',
        displayNameHe: 'מנהל מערכת ראשי',
        role: 'admin',
        active: true,
        createdAtIso: new Date().toISOString()
      },
      {
        id: `usr_rep_${tenantId.slice(0, 6)}`,
        tenantId,
        email: 'rep@org.co.il',
        displayNameHe: 'נציג מכירות בכיר',
        role: 'rep',
        active: true,
        createdAtIso: new Date().toISOString()
      }
    ];
    this.usersByTenant.set(tenantId, seeded);
    return [...seeded];
  }

  public inviteUser(tenantId: string, req: InviteUserRequest): OrgUser {
    const list = this.listUsers(tenantId);
    const created: OrgUser = {
      id: `usr_${crypto.randomBytes(5).toString('hex')}`,
      tenantId,
      email: req.email.toLowerCase(),
      displayNameHe: req.displayNameHe,
      role: req.role,
      active: true,
      createdAtIso: new Date().toISOString()
    };
    this.usersByTenant.set(tenantId, [created, ...list]);
    return created;
  }

  public updateUserRole(tenantId: string, userId: string, role: UserRole): OrgUser | null {
    const list = this.listUsers(tenantId);
    const idx = list.findIndex((u) => u.id === userId);
    if (idx === -1) {
      return null;
    }
    const updated: OrgUser = { ...list[idx]!, role };
    const next = [...list];
    next[idx] = updated;
    this.usersByTenant.set(tenantId, next);
    return updated;
  }

  // --------------------------------------------------------------------------
  // שליפים (Org / Personal Cues)
  // --------------------------------------------------------------------------
  public listCues(tenantId: string): OrgCue[] {
    const existing = this.cuesByTenant.get(tenantId);
    if (existing) {
      return [...existing];
    }
    const nowIso = new Date().toISOString();
    const seeded: OrgCue[] = [
      {
        id: 'cue_default_price',
        tenantId,
        scope: 'team',
        tag: 'התנגדות מחיר',
        when: 'הלקוח אומר שזה יקר או מעל התקציב',
        thenSay: 'האם זה מעל התקציב לרבעון או מעל הערך שאתם רואים בפתרון?',
        createdBy: 'system',
        createdAtIso: nowIso
      },
      {
        id: 'cue_default_privacy',
        tenantId,
        scope: 'team',
        tag: 'אבטחת מידע',
        when: 'הלקוח שואל על הקלטות ואחסון אודיו',
        thenSay: 'שיחה אינה שומרת הקלטת אודיו כברירת מחדל ומספקת בידוד דיירים ומחיקה מיידית.',
        createdBy: 'system',
        createdAtIso: nowIso
      }
    ];
    this.cuesByTenant.set(tenantId, seeded);
    return [...seeded];
  }

  public createCue(tenantId: string, actorId: string, req: CreateOrgCueRequest): OrgCue {
    const list = this.listCues(tenantId);
    const created: OrgCue = {
      id: `cue_${crypto.randomBytes(5).toString('hex')}`,
      tenantId,
      scope: req.scope,
      tag: req.tag,
      when: req.when,
      thenSay: req.thenSay,
      createdBy: actorId,
      createdAtIso: new Date().toISOString()
    };
    this.cuesByTenant.set(tenantId, [created, ...list]);
    return created;
  }

  public deleteCue(tenantId: string, cueId: string): boolean {
    const list = this.listCues(tenantId);
    const next = list.filter((c) => c.id !== cueId);
    if (next.length === list.length) {
      return false;
    }
    this.cuesByTenant.set(tenantId, next);
    return true;
  }

  // --------------------------------------------------------------------------
  // הגדרות פרטיות, הסכמה ומדיניות שמירה (AC-28)
  // --------------------------------------------------------------------------
  public getPrivacySettings(tenantId: string): PrivacySettings {
    const existing = this.privacyByTenant.get(tenantId);
    if (existing) {
      return existing;
    }
    const defaults: PrivacySettings = {
      tenantId,
      forceConsentBanner: true,
      consentMessageHe:
        'השיחה מלווה בעוזר תמלול חכם ללא שמירת הקלטת אודיו. יש ליידע את הלקוח בתחילת השיחה.',
      transcriptRetentionDays: 90,
      disableTranscriptStorage: false,
      dataRegion: 'il',
      updatedAtIso: new Date().toISOString()
    };
    this.privacyByTenant.set(tenantId, defaults);
    return defaults;
  }

  public updatePrivacySettings(
    tenantId: string,
    patch: UpdatePrivacySettingsRequest
  ): PrivacySettings {
    const current = this.getPrivacySettings(tenantId);
    const updated: PrivacySettings = {
      ...current,
      ...patch,
      tenantId,
      updatedAtIso: new Date().toISOString()
    };
    this.privacyByTenant.set(tenantId, updated);
    return updated;
  }

  // --------------------------------------------------------------------------
  // Audit Log בלתי ניתן לעריכה — מבודד לפי דייר (AC-29)
  // --------------------------------------------------------------------------
  public recordAudit(input: {
    readonly tenantId: string;
    readonly actorId: string;
    readonly actorRole: UserRole;
    readonly action: AuditAction;
    readonly targetType: string;
    readonly targetId: string;
    readonly summaryHe: string;
  }): AuditLogEntry {
    const entry: AuditLogEntry = {
      id: `aud_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: input.tenantId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      summaryHe: input.summaryHe,
      createdAtIso: new Date().toISOString()
    };
    const existing = this.auditByTenant.get(input.tenantId) ?? [];
    this.auditByTenant.set(input.tenantId, [entry, ...existing]);
    return entry;
  }

  public listAuditLogs(tenantId: string, actionFilter?: AuditAction): AuditLogEntry[] {
    const list = this.auditByTenant.get(tenantId) ?? [];
    if (!actionFilter) {
      return [...list];
    }
    return list.filter((e) => e.action === actionFilter);
  }

  // --------------------------------------------------------------------------
  // Webhooks + היסטוריית משלוחים
  // --------------------------------------------------------------------------
  public listWebhooks(tenantId: string): WebhookSubscription[] {
    return (this.webhooksByTenant.get(tenantId) ?? []).map((r) => r.subscription);
  }

  public listWebhookRecords(tenantId: string): StoredWebhookRecord[] {
    return [...(this.webhooksByTenant.get(tenantId) ?? [])];
  }

  public createWebhook(tenantId: string, req: CreateWebhookRequest): WebhookSubscription {
    const subscription: WebhookSubscription = {
      id: `wh_${crypto.randomBytes(5).toString('hex')}`,
      tenantId,
      nameHe: req.nameHe,
      targetUrl: req.targetUrl,
      events: [...req.events],
      active: true,
      createdAtIso: new Date().toISOString()
    };
    const existing = this.webhooksByTenant.get(tenantId) ?? [];
    this.webhooksByTenant.set(tenantId, [{ subscription, secret: req.secret }, ...existing]);
    return subscription;
  }

  public deleteWebhook(tenantId: string, webhookId: string): boolean {
    const existing = this.webhooksByTenant.get(tenantId) ?? [];
    const next = existing.filter((r) => r.subscription.id !== webhookId);
    if (next.length === existing.length) {
      return false;
    }
    this.webhooksByTenant.set(tenantId, next);
    return true;
  }

  public recordWebhookDelivery(delivery: WebhookDelivery): void {
    const existing = this.webhookDeliveriesByTenant.get(delivery.tenantId) ?? [];
    this.webhookDeliveriesByTenant.set(delivery.tenantId, [delivery, ...existing].slice(0, 100));
  }

  public listWebhookDeliveries(tenantId: string): WebhookDelivery[] {
    return [...(this.webhookDeliveriesByTenant.get(tenantId) ?? [])];
  }

  // --------------------------------------------------------------------------
  // היסטוריית ניסיונות סנכרון CRM (AC-21)
  // --------------------------------------------------------------------------
  public recordCrmAttempt(attempt: CrmSyncAttempt): void {
    const existing = this.crmAttemptsByTenant.get(attempt.tenantId) ?? [];
    this.crmAttemptsByTenant.set(attempt.tenantId, [attempt, ...existing]);
  }

  public listCrmAttempts(tenantId: string, callId?: string): CrmSyncAttempt[] {
    const list = this.crmAttemptsByTenant.get(tenantId) ?? [];
    return callId ? list.filter((a) => a.callId === callId) : [...list];
  }

  public deleteCrmAttemptsForCall(tenantId: string, callId: string): void {
    const list = this.crmAttemptsByTenant.get(tenantId) ?? [];
    this.crmAttemptsByTenant.set(
      tenantId,
      list.filter((a) => a.callId !== callId)
    );
  }

  // --------------------------------------------------------------------------
  // אנליטיקה ארגונית מסוכמת
  // --------------------------------------------------------------------------
  public computeAnalytics(
    tenantId: string,
    wrapUps: readonly PostCallWrapUpResult[]
  ): AnalyticsSummary {
    const users = this.listUsers(tenantId).filter((u) => u.active);
    const totalCalls = wrapUps.length;
    if (totalCalls === 0) {
      return {
        tenantId,
        totalCalls: 0,
        activeUsersCount: users.length,
        avgOverallScore: null,
        avgRepTalkPct: 0,
        avgPlaybookCoveragePct: 0,
        avgCategoryScores: {},
        topTopicsHe: []
      };
    }

    const scored = wrapUps.filter((w) => w.feedback.eligible && w.feedback.overallScore !== null);
    const avgOverallScore =
      scored.length > 0
        ? Number(
            (
              scored.reduce((acc, w) => acc + (w.feedback.overallScore ?? 0), 0) /
              scored.length
            ).toFixed(1)
          )
        : null;

    const avgRepTalkPct = Math.round(
      wrapUps.reduce((acc, w) => acc + w.metrics.repTalkPct, 0) / totalCalls
    );
    const avgPlaybookCoveragePct = Math.round(
      wrapUps.reduce((acc, w) => acc + w.playbookCoveragePct, 0) / totalCalls
    );

    const catSums = new Map<string, { sum: number; count: number }>();
    for (const w of scored) {
      for (const cat of w.feedback.categories) {
        const cur = catSums.get(cat.labelHe) ?? { sum: 0, count: 0 };
        catSums.set(cat.labelHe, { sum: cur.sum + cat.score, count: cur.count + 1 });
      }
    }
    const avgCategoryScores: Record<string, number> = {};
    for (const [label, agg] of catSums.entries()) {
      avgCategoryScores[label] = Number((agg.sum / agg.count).toFixed(1));
    }

    const topicCounts = new Map<string, number>();
    for (const w of wrapUps) {
      for (const field of w.playbookSummary) {
        if (field.filled) {
          topicCounts.set(field.labelHe, (topicCounts.get(field.labelHe) ?? 0) + 1);
        }
      }
    }
    const topTopicsHe = [...topicCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([topicHe, count]) => ({ topicHe, count }));

    return {
      tenantId,
      totalCalls,
      activeUsersCount: users.length,
      avgOverallScore,
      avgRepTalkPct,
      avgPlaybookCoveragePct,
      avgCategoryScores,
      topTopicsHe
    };
  }
}
