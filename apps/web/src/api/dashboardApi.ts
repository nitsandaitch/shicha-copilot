import {
  AnalyticsSummarySchema,
  AuditLogEntrySchema,
  CalendarEventSummarySchema,
  CrmSyncAttemptSchema,
  DsarExportBundleSchema,
  OrgCueSchema,
  OrgUserSchema,
  PlaybookTemplateSchema,
  PostCallWrapUpResultSchema,
  PrivacySettingsSchema,
  WebhookDeliverySchema,
  WebhookSubscriptionSchema,
  type AnalyticsSummary,
  type AuditAction,
  type AuditLogEntry,
  type CalendarEventSummary,
  type CreateOrgCueRequest,
  type CreatePlaybookRequest,
  type CreateWebhookRequest,
  type CrmSyncAttempt,
  type CrmSyncRequest,
  type DsarExportBundle,
  type InviteUserRequest,
  type KnowledgeDocumentSummary,
  type KnowledgeUploadRequest,
  type KnowledgeUrlImportRequest,
  type OrgCue,
  type OrgUser,
  type PlaybookTemplate,
  type PostCallWrapUpResult,
  type PrivacySettings,
  type RagPlaygroundResponse,
  type UpdatePrivacySettingsRequest,
  type UserRole,
  type WebhookDelivery,
  type WebhookEventType,
  type WebhookSubscription
} from '@shicha/shared';
import { z } from 'zod';
import { KnowledgeApiClient, type KnowledgeApiPort } from './knowledgeApi.js';

export interface DashboardApiPort {
  readonly mode: 'live' | 'demo';
  readonly knowledge: KnowledgeApiPort;
  listConversations(): Promise<{
    conversations: PostCallWrapUpResult[];
    crmAttempts: CrmSyncAttempt[];
  }>;
  getConversation(callId: string): Promise<{
    wrapUp: PostCallWrapUpResult;
    crmAttempts: CrmSyncAttempt[];
  }>;
  deleteConversation(callId: string): Promise<boolean>;
  exportConversation(callId: string): Promise<DsarExportBundle>;
  syncCallToCrm(callId: string, req: CrmSyncRequest): Promise<CrmSyncAttempt>;
  listCues(): Promise<OrgCue[]>;
  createCue(req: CreateOrgCueRequest): Promise<OrgCue>;
  deleteCue(cueId: string): Promise<boolean>;
  listPlaybooks(): Promise<PlaybookTemplate[]>;
  createPlaybook(req: CreatePlaybookRequest): Promise<PlaybookTemplate>;
  getAnalytics(): Promise<AnalyticsSummary>;
  listUsers(): Promise<OrgUser[]>;
  inviteUser(req: InviteUserRequest): Promise<OrgUser>;
  updateUserRole(userId: string, role: UserRole): Promise<OrgUser>;
  getPrivacySettings(): Promise<PrivacySettings>;
  updatePrivacySettings(patch: UpdatePrivacySettingsRequest): Promise<PrivacySettings>;
  listAuditLogs(action?: AuditAction): Promise<AuditLogEntry[]>;
  listWebhooks(): Promise<{
    webhooks: WebhookSubscription[];
    deliveries: WebhookDelivery[];
  }>;
  createWebhook(req: CreateWebhookRequest): Promise<WebhookSubscription>;
  deleteWebhook(webhookId: string): Promise<boolean>;
  dispatchWebhookEvent(
    event: WebhookEventType,
    callId?: string
  ): Promise<WebhookDelivery[]>;
  listUpcomingCalendar(): Promise<{
    provider: string;
    events: CalendarEventSummary[];
  }>;
}

/**
 * לקוח REST מאומת-JWT מול כל נתיבי הדשבורד ב-Gateway (שלבים 5–7).
 * אינו שומר מפתחות ספקים בלקוח (כלל 6).
 */
export class DashboardApiClient implements DashboardApiPort {
  public readonly mode = 'live' as const;
  public readonly knowledge: KnowledgeApiPort;
  private readonly baseUrl: string;
  private readonly getToken: (forceRefresh?: boolean) => Promise<string> | string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    readonly baseUrl: string;
    readonly getToken: (forceRefresh?: boolean) => Promise<string> | string;
    readonly fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.getToken = options.getToken;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.knowledge = new KnowledgeApiClient(options);
  }

  private async requestJson(path: string, init: RequestInit): Promise<unknown> {
    const doFetch = async (forceRefresh: boolean): Promise<Response> => {
      const token = await this.getToken(forceRefresh);
      return this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          ...(init.headers ?? {})
        }
      });
    };
    let res = await doFetch(false);
    if (res.status === 401) {
      res = await doFetch(true);
    }
    const body = (await res.json().catch(() => ({}))) as {
      messageHe?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(body.messageHe ?? body.error ?? `שגיאת שרת (HTTP ${res.status})`);
    }
    return body;
  }

  public async listConversations() {
    const raw = await this.requestJson('/api/v1/conversations', { method: 'GET' });
    return z
      .object({
        conversations: z.array(PostCallWrapUpResultSchema),
        crmAttempts: z.array(CrmSyncAttemptSchema)
      })
      .parse(raw);
  }

  public async getConversation(callId: string) {
    const raw = await this.requestJson(
      `/api/v1/conversations/${encodeURIComponent(callId)}`,
      { method: 'GET' }
    );
    return z
      .object({
        wrapUp: PostCallWrapUpResultSchema,
        crmAttempts: z.array(CrmSyncAttemptSchema)
      })
      .parse(raw);
  }

  public async deleteConversation(callId: string): Promise<boolean> {
    await this.requestJson(`/api/calls/${encodeURIComponent(callId)}`, {
      method: 'DELETE'
    });
    return true;
  }

  public async exportConversation(callId: string): Promise<DsarExportBundle> {
    const raw = await this.requestJson(
      `/api/calls/${encodeURIComponent(callId)}/export`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    return z.object({ exportBundle: DsarExportBundleSchema }).parse(raw).exportBundle;
  }

  public async syncCallToCrm(callId: string, req: CrmSyncRequest): Promise<CrmSyncAttempt> {
    const raw = await this.requestJson(
      `/api/calls/${encodeURIComponent(callId)}/sync`,
      { method: 'POST', body: JSON.stringify(req) }
    );
    return z.object({ attempt: CrmSyncAttemptSchema }).parse(raw).attempt;
  }

  public async listCues(): Promise<OrgCue[]> {
    const raw = await this.requestJson('/api/cues', { method: 'GET' });
    return z.object({ cues: z.array(OrgCueSchema) }).parse(raw).cues;
  }

  public async createCue(req: CreateOrgCueRequest): Promise<OrgCue> {
    const raw = await this.requestJson('/api/cues', {
      method: 'POST',
      body: JSON.stringify(req)
    });
    return z.object({ cue: OrgCueSchema }).parse(raw).cue;
  }

  public async deleteCue(cueId: string): Promise<boolean> {
    await this.requestJson(`/api/cues/${encodeURIComponent(cueId)}`, {
      method: 'DELETE'
    });
    return true;
  }

  public async listPlaybooks(): Promise<PlaybookTemplate[]> {
    const raw = await this.requestJson('/api/playbooks', { method: 'GET' });
    return z.object({ playbooks: z.array(PlaybookTemplateSchema) }).parse(raw).playbooks;
  }

  public async createPlaybook(req: CreatePlaybookRequest): Promise<PlaybookTemplate> {
    const raw = await this.requestJson('/api/playbooks', {
      method: 'POST',
      body: JSON.stringify(req)
    });
    return z.object({ playbook: PlaybookTemplateSchema }).parse(raw).playbook;
  }

  public async getAnalytics(): Promise<AnalyticsSummary> {
    const raw = await this.requestJson('/api/analytics/summary', { method: 'GET' });
    return z.object({ summary: AnalyticsSummarySchema }).parse(raw).summary;
  }

  public async listUsers(): Promise<OrgUser[]> {
    const raw = await this.requestJson('/api/users', { method: 'GET' });
    return z.object({ users: z.array(OrgUserSchema) }).parse(raw).users;
  }

  public async inviteUser(req: InviteUserRequest): Promise<OrgUser> {
    const raw = await this.requestJson('/api/users', {
      method: 'POST',
      body: JSON.stringify(req)
    });
    return z.object({ user: OrgUserSchema }).parse(raw).user;
  }

  public async updateUserRole(userId: string, role: UserRole): Promise<OrgUser> {
    const raw = await this.requestJson(
      `/api/users/${encodeURIComponent(userId)}/role`,
      { method: 'PATCH', body: JSON.stringify({ role }) }
    );
    return z.object({ user: OrgUserSchema }).parse(raw).user;
  }

  public async getPrivacySettings(): Promise<PrivacySettings> {
    const raw = await this.requestJson('/api/privacy', { method: 'GET' });
    return z.object({ settings: PrivacySettingsSchema }).parse(raw).settings;
  }

  public async updatePrivacySettings(
    patch: UpdatePrivacySettingsRequest
  ): Promise<PrivacySettings> {
    const raw = await this.requestJson('/api/privacy', {
      method: 'PUT',
      body: JSON.stringify(patch)
    });
    return z.object({ settings: PrivacySettingsSchema }).parse(raw).settings;
  }

  public async listAuditLogs(action?: AuditAction): Promise<AuditLogEntry[]> {
    const qs = action ? `?action=${encodeURIComponent(action)}` : '';
    const raw = await this.requestJson(`/api/audit-logs${qs}`, { method: 'GET' });
    return z.object({ entries: z.array(AuditLogEntrySchema) }).parse(raw).entries;
  }

  public async listWebhooks() {
    const raw = await this.requestJson('/api/webhooks', { method: 'GET' });
    return z
      .object({
        webhooks: z.array(WebhookSubscriptionSchema),
        deliveries: z.array(WebhookDeliverySchema)
      })
      .parse(raw);
  }

  public async createWebhook(req: CreateWebhookRequest): Promise<WebhookSubscription> {
    const raw = await this.requestJson('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify(req)
    });
    return z.object({ webhook: WebhookSubscriptionSchema }).parse(raw).webhook;
  }

  public async deleteWebhook(webhookId: string): Promise<boolean> {
    await this.requestJson(`/api/webhooks/${encodeURIComponent(webhookId)}`, {
      method: 'DELETE'
    });
    return true;
  }

  public async dispatchWebhookEvent(
    event: WebhookEventType,
    callId?: string
  ): Promise<WebhookDelivery[]> {
    const raw = await this.requestJson('/api/webhooks/dispatch', {
      method: 'POST',
      body: JSON.stringify({ event, callId })
    });
    return z.object({ deliveries: z.array(WebhookDeliverySchema) }).parse(raw).deliveries;
  }

  public async listUpcomingCalendar() {
    const raw = await this.requestJson('/api/calendar/upcoming', { method: 'GET' });
    return z
      .object({
        provider: z.string(),
        events: z.array(CalendarEventSummarySchema)
      })
      .parse(raw);
  }
}

/**
 * מתאם הדגמה מקומי בעברית (ללא מפתחות חיצוניים) — מאפשר הפעלת הדשבורד
 * גם לפני חיבור Gateway חי, ומציג את כל 8 מסכי ה-PRD.
 */
export function createDemoDashboardApi(): DashboardApiPort {
  const nowIso = new Date().toISOString();

  let docs: KnowledgeDocumentSummary[] = [
    {
      id: 'doc_pricing_2026',
      tenantId: 'tenant_demo',
      title: 'מחירון ארגוני 2026.md',
      sourceType: 'md',
      chunkCount: 6,
      createdAtIso: nowIso
    }
  ];

  let conversations: PostCallWrapUpResult[] = [
    {
      callId: 'call_demo_101',
      tenantId: 'tenant_demo',
      generatedAtIso: nowIso,
      generationLatencyMs: 42,
      traceId: 'trace_demo_101',
      summaryBulletsHe: [
        'שיחת הדגמה עם אלפא טכנולוגיות (35 מושבים) — הלקוח אישר תקציב רבעוני וביקש פיילוט ל-14 יום.',
        'מנהל אבטחת המידע ביקש אישור בידוד דיירים (RLS) ומחיקה מיידית (DSAR) ללא שמירת אודיו.',
        'הוסכם על פגישת המשך ביום חמישי בשעה 11:00.'
      ],
      keyPoints: {
        topicsHe: ['עברית מלאה ותמלול דו-ערוצי', 'אבטחת מידע ובידוד דיירים (RLS)', 'פיילוט ל-35 מושבים'],
        decisionsHe: ['שליחת מסמך אבטחת מידע היום', 'פגישת סקירה עם CISO ביום חמישי'],
        datesHe: ['יום חמישי 11:00']
      },
      actionItems: [
        {
          id: 't1',
          titleHe: 'שליחת מסמך אבטחת מידע וטופס פיילוט ל-35 מושבים',
          owner: 'יעל (נציג)',
          priority: 'high',
          dueHintHe: 'היום עד 17:00'
        },
        {
          id: 't2',
          titleHe: 'תיאום סקירה קצרה עם CISO של אלפא טכנולוגיות',
          owner: 'דן כהן (לקוח)',
          priority: 'medium',
          dueHintHe: 'עד יום חמישי'
        }
      ],
      metrics: {
        totalSegments: 24,
        durationSeconds: 1140,
        repTalkPct: 44,
        customerTalkPct: 56,
        longestMonologueSeconds: 32,
        repWpm: 128
      },
      playbookCoveragePct: 75,
      playbookSummary: [
        {
          key: 'budget',
          labelHe: 'תקציב (Budget)',
          filled: true,
          value: 'תקציב מאושר ל-35 מושבים ברבעון הקרוב'
        },
        {
          key: 'authority',
          labelHe: 'סמכות (Authority)',
          filled: true,
          value: 'סמנכ״ל מכירות ומנהל אבטחת מידע'
        },
        {
          key: 'need',
          labelHe: 'צורך (Need)',
          filled: true,
          value: 'שיפור יחס סגירה וחיסכון בזמן סיכום שיחות'
        },
        {
          key: 'timing',
          labelHe: 'לו״ז (Timing)',
          filled: false,
          value: ''
        }
      ],
      feedback: {
        eligible: true,
        overallScore: 8.4,
        categories: [
          {
            key: 'clarity',
            labelHe: 'בהירות ומיקוד',
            score: 8.5,
            noteHe: 'פתיחה תמציתית עם תיאום ציפיות ברור.'
          },
          {
            key: 'listening',
            labelHe: 'הקשבה ויחס דיבור',
            score: 9.0,
            noteHe: 'יחס דיבור מאוזן (44% נציג / 56% לקוח).'
          },
          {
            key: 'time_management',
            labelHe: 'ניהול זמן וקצב',
            score: 8.2,
            noteHe: 'קצב דיבור יציב (128 מילים לדקה).'
          },
          {
            key: 'collaboration',
            labelHe: 'שיתוף פעולה ושאלות גילוי',
            score: 8.6,
            noteHe: 'מענה מבוסס-מסמך לנושא הפרטיות ללא הבטחות לא מאומתות.'
          },
          {
            key: 'decision_making',
            labelHe: 'הנעה להחלטה וצעדים הבאים',
            score: 7.7,
            noteHe: 'נקבע מועד להמשך — מומלץ לאשר תאריך עלייה לפיילוט.'
          }
        ],
        coachingMoment: {
          quoteHe: '״בוא נבדוק מתי נוח לכם להתחיל״',
          speaker: 'rep',
          betterAlternativeHe:
            '״אם הפיילוט יתחיל ביום ראשון, מה יגדיר עבורכם הצלחה בתוך 14 יום?״',
          suggestedCue: {
            tag: 'קביעת לו״ז פיילוט',
            when: 'הלקוח מסיים שיחת הדגמה ללא תאריך יעד',
            thenSay: 'אם הפיילוט מתחיל ביום ראשון, איזה מדד אחד יוכיח לכם הצלחה תוך 14 יום?'
          }
        },
        nextCallFocusHe: 'לסגור תאריך עלייה מדויק לפיילוט כבר בחצי הראשון של השיחה.'
      },
      followUpDrafts: {
        email: [
          {
            tone: 'professional',
            toneLabelHe: 'רשמי ומקצועי',
            subjectHe: 'סיכום שיחת הדגמה וצעדים הבאים — אלפא טכנולוגיות',
            bodyHe:
              'שלום דן,\nתודה על השיחה היום. מצורף מסמך אבטחת המידע והצעת הפיילוט ל-35 מושבים.\nבברכה,\nצוות שיחה'
          },
          {
            tone: 'friendly',
            toneLabelHe: 'ידידותי וזורם',
            subjectHe: 'היה מעולה לדבר היום! סיכום קצר וצעדים הבאים',
            bodyHe:
              'היי דן,\nכיף גדול לדבר! שולח כאן את מסמך האבטחה והסיכום הקצר לקראת פגישת ההמשך בחמישי.'
          },
          {
            tone: 'concise',
            toneLabelHe: 'קצר ותכליתי',
            subjectHe: 'סיכום שיחה — אלפא טכנולוגיות',
            bodyHe: 'היי דן, מצורף מסמך האבטחה לפיילוט (35 מושבים). נתראה בחמישי ב-11:00.'
          }
        ],
        whatsapp: [
          {
            tone: 'professional',
            toneLabelHe: 'רשמי ומקצועי',
            bodyHe:
              'שלום דן, תודה על השיחה. שלחתי למייל את מסמך אבטחת המידע לקראת חמישי ב-11:00.',
            waMeUrl: 'https://wa.me/?text=%D7%A9%D7%9C%D7%95%D7%9D'
          },
          {
            tone: 'friendly',
            toneLabelHe: 'ידידותי וזורם',
            bodyHe: 'היי דן! שלחתי לך למייל את המסמכים שדיברנו עליהם. נדבר בחמישי ב-11:00',
            waMeUrl: 'https://wa.me/?text=%D7%94%D7%99%D7%99'
          },
          {
            tone: 'concise',
            toneLabelHe: 'קצר ותכליתי',
            bodyHe: 'היי דן, המסמך אצלך במייל — נתראה בחמישי ב-11:00.',
            waMeUrl: 'https://wa.me/?text=%D7%94%D7%9E%D7%A1%D7%9E%D7%9A'
          }
        ]
      }
    }
  ];

  let crmAttempts: CrmSyncAttempt[] = [];
  let cues: OrgCue[] = [
    {
      id: 'cue_1',
      tenantId: 'tenant_demo',
      scope: 'team',
      tag: 'התנגדות מחיר',
      when: 'הלקוח מציין שהפתרון יקר מעבר לתקציב',
      thenSay: 'האם זה מעל התקציב לרבעון או מעל הערך שאתם מצפים לראות?',
      createdBy: 'admin_demo',
      createdAtIso: nowIso
    }
  ];

  let playbooks: PlaybookTemplate[] = [
    {
      id: 'pb_bant_default',
      tenantId: 'global',
      nameHe: 'פלייבוק מכירות BANT (ברירת מחדל)',
      kind: 'bant',
      fields: [
        {
          key: 'budget',
          labelHe: 'תקציב (Budget)',
          labelEn: 'Budget',
          descriptionHe: 'מסגרת תקציב מאושרת',
          recommendedQuestionHe: 'מה מסגרת התקציב לרבעון הקרוב?',
          keywordsHe: ['תקציב', 'מחיר'],
          weight: 2.5
        },
        {
          key: 'authority',
          labelHe: 'סמכות (Authority)',
          labelEn: 'Authority',
          descriptionHe: 'מקבלי החלטות ואישור IT',
          recommendedQuestionHe: 'מי שותף לאישור?',
          keywordsHe: ['מנכ״ל', 'סמנכ״ל'],
          weight: 2.5
        },
        {
          key: 'need',
          labelHe: 'צורך (Need)',
          labelEn: 'Need',
          descriptionHe: 'כאב עסקי מרכזי',
          recommendedQuestionHe: 'מה האתגר המרכזי?',
          keywordsHe: ['אתגר', 'בעיה'],
          weight: 2.5
        },
        {
          key: 'timing',
          labelHe: 'לו״ז (Timing)',
          labelEn: 'Timing',
          descriptionHe: 'תאריך עלייה לפיילוט',
          recommendedQuestionHe: 'מתי תרצו להתחיל?',
          keywordsHe: ['רבעון', 'חודש'],
          weight: 2.5
        }
      ]
    }
  ];

  let users: OrgUser[] = [
    {
      id: 'usr_1',
      tenantId: 'tenant_demo',
      email: 'yael@org.co.il',
      displayNameHe: 'יעל ברק (מנהלת מערכת)',
      role: 'admin',
      active: true,
      createdAtIso: nowIso
    },
    {
      id: 'usr_2',
      tenantId: 'tenant_demo',
      email: 'omer@org.co.il',
      displayNameHe: 'עומר לוי (נציג מכירות)',
      role: 'rep',
      active: true,
      createdAtIso: nowIso
    }
  ];

  let privacy: PrivacySettings = {
    tenantId: 'tenant_demo',
    forceConsentBanner: true,
    consentMessageHe:
      'השיחה מלווה בעוזר תמלול חכם ללא שמירת הקלטת אודיו. יש ליידע את הלקוח בתחילת השיחה.',
    transcriptRetentionDays: 90,
    disableTranscriptStorage: false,
    dataRegion: 'il',
    updatedAtIso: nowIso
  };

  let auditLogs: AuditLogEntry[] = [
    {
      id: 'aud_init_1',
      tenantId: 'tenant_demo',
      actorId: 'usr_1',
      actorRole: 'admin',
      action: 'privacy.updated',
      targetType: 'privacy',
      targetId: 'tenant_demo',
      summaryHe: 'מדיניות פרטיות ארגונית הופעלה: שמירה 90 ימים, אזור IL',
      createdAtIso: nowIso
    }
  ];

  let webhooks: WebhookSubscription[] = [];
  let deliveries: WebhookDelivery[] = [];

  const pushAudit = (action: AuditAction, targetType: string, targetId: string, summaryHe: string) => {
    auditLogs = [
      {
        id: `aud_${auditLogs.length + 1}`,
        tenantId: 'tenant_demo',
        actorId: 'usr_1',
        actorRole: 'admin',
        action,
        targetType,
        targetId,
        summaryHe,
        createdAtIso: new Date().toISOString()
      },
      ...auditLogs
    ];
  };

  const knowledge: KnowledgeApiPort = {
    async listDocs() {
      return [...docs];
    },
    async uploadDoc(req: KnowledgeUploadRequest) {
      const created: KnowledgeDocumentSummary = {
        id: `doc_${docs.length + 1}`,
        tenantId: 'tenant_demo',
        title: req.title,
        sourceType: req.sourceType,
        chunkCount: Math.max(1, Math.ceil((req.contentText?.length ?? 120) / 300)),
        createdAtIso: new Date().toISOString()
      };
      docs = [created, ...docs];
      pushAudit('knowledge.uploaded', 'knowledge_doc', created.id, `הועלה מסמך: ${created.title}`);
      return created;
    },
    async importUrl(req: KnowledgeUrlImportRequest) {
      const created: KnowledgeDocumentSummary = {
        id: `doc_url_${docs.length + 1}`,
        tenantId: 'tenant_demo',
        title: req.title ?? req.url,
        sourceType: 'url',
        sourceUrl: req.url,
        chunkCount: 3,
        createdAtIso: new Date().toISOString()
      };
      docs = [created, ...docs];
      pushAudit('knowledge.uploaded', 'knowledge_doc', created.id, `יובא URL: ${req.url}`);
      return created;
    },
    async deleteDoc(docId: string) {
      docs = docs.filter((d) => d.id !== docId);
      pushAudit('knowledge.deleted', 'knowledge_doc', docId, `נמחק מסמך ${docId}`);
      return true;
    },
    async askPlayground(question: string): Promise<RagPlaygroundResponse> {
      const hasMatch = question.includes('מחיר') || question.includes('מושבים') || docs.length > 0;
      return {
        question,
        titleHe: hasMatch ? 'תשובה מבוססת מאגר ידע' : 'לא מופיע בחומר — אמת לפני התחייבות',
        answerHe: hasMatch
          ? 'לפי מחירון ארגוני 2026: מסלול Team החל מ-25 מושבים כולל תמלול בעברית, RAG ארגוני וסנכרון CRM.'
          : 'לא מופיע בחומר — אמת לפני התחייבות.',
        rationaleHe: hasMatch
          ? 'תשובה מבוססת מקור מאומת במחירון הארגוני (מצב הדגמה מקומי).'
          : 'לא נמצא מקור מאומת במאגר הידע (AC-15).',
        ungroundedWarning: !hasMatch,
        sources: hasMatch ? [{ doc_id: 'doc_pricing_2026', title: 'מחירון ארגוני 2026.md', page: 1 }] : [],
        retrievedChunks: hasMatch
          ? [
              {
                chunkId: 'ch_1',
                docId: 'doc_pricing_2026',
                title: 'מחירון ארגוני 2026.md',
                page: 1,
                snippet: 'מסלול Team מיועד לצוותי מכירות החל מ-25 מושבים...',
                vectorScore: 0.89,
                bm25Score: 0.82,
                hybridScore: 0.86
              }
            ]
          : [],
        latencyMs: 38,
        traceId: 'demo_rag_trace'
      };
    }
  };

  return {
    mode: 'demo',
    knowledge,
    async listConversations() {
      return { conversations: [...conversations], crmAttempts: [...crmAttempts] };
    },
    async getConversation(callId: string) {
      const found = conversations.find((c) => c.callId === callId);
      if (!found) {
        throw new Error('השיחה לא נמצאה');
      }
      pushAudit('call.viewed', 'call', callId, `צפייה בשיחה ${callId}`);
      return {
        wrapUp: found,
        crmAttempts: crmAttempts.filter((a) => a.callId === callId)
      };
    },
    async deleteConversation(callId: string) {
      conversations = conversations.filter((c) => c.callId !== callId);
      crmAttempts = crmAttempts.filter((a) => a.callId !== callId);
      pushAudit('call.deleted', 'call', callId, `מחיקה מיידית של שיחה ${callId} (AC-28)`);
      return true;
    },
    async exportConversation(callId: string) {
      const found = conversations.find((c) => c.callId === callId);
      if (!found) {
        throw new Error('השיחה לא נמצאה לייצוא');
      }
      pushAudit('call.exported', 'call', callId, `ייצוא DSAR JSON לשיחה ${callId}`);
      return {
        exportedAtIso: new Date().toISOString(),
        tenantId: 'tenant_demo',
        callId,
        wrapUp: found,
        crmSyncAttempts: crmAttempts.filter((a) => a.callId === callId)
      };
    },
    async syncCallToCrm(callId: string, req: CrmSyncRequest) {
      const attempt: CrmSyncAttempt = {
        id: `sync_${crmAttempts.length + 1}`,
        callId,
        tenantId: 'tenant_demo',
        provider: req.provider,
        status: 'synced',
        matchedRecordId: `${req.provider}_${req.externalAccountName}`,
        createdNoteId: `note_${callId}`,
        createdTaskIds: ['task_1', 'task_2'],
        retriable: false,
        attemptedAtIso: new Date().toISOString()
      };
      crmAttempts = [attempt, ...crmAttempts];
      pushAudit('crm.synced', 'call', callId, `סנכרון ${callId} ל-${req.provider} הושלם`);
      return attempt;
    },
    async listCues() {
      return [...cues];
    },
    async createCue(req: CreateOrgCueRequest) {
      const created: OrgCue = {
        id: `cue_${cues.length + 1}`,
        tenantId: 'tenant_demo',
        scope: req.scope,
        tag: req.tag,
        when: req.when,
        thenSay: req.thenSay,
        createdBy: 'usr_1',
        createdAtIso: new Date().toISOString()
      };
      cues = [created, ...cues];
      pushAudit('cue.created', 'cue', created.id, `נוצר שליף חדש: ${created.tag}`);
      return created;
    },
    async deleteCue(cueId: string) {
      cues = cues.filter((c) => c.id !== cueId);
      pushAudit('cue.deleted', 'cue', cueId, `נמחק שליף ${cueId}`);
      return true;
    },
    async listPlaybooks() {
      return [...playbooks];
    },
    async createPlaybook(req: CreatePlaybookRequest) {
      const created: PlaybookTemplate = {
        id: `pb_${playbooks.length + 1}`,
        tenantId: 'tenant_demo',
        nameHe: req.nameHe,
        kind: req.kind,
        fields: req.fields
      };
      playbooks = [...playbooks, created];
      pushAudit('playbook.created', 'playbook', created.id, `נוצר פלייבוק: ${created.nameHe}`);
      return created;
    },
    async getAnalytics(): Promise<AnalyticsSummary> {
      return {
        tenantId: 'tenant_demo',
        totalCalls: conversations.length,
        activeUsersCount: users.filter((u) => u.active).length,
        avgOverallScore: conversations.length > 0 ? 8.4 : null,
        avgRepTalkPct: conversations.length > 0 ? 44 : 0,
        avgPlaybookCoveragePct: conversations.length > 0 ? 75 : 0,
        avgCategoryScores: {
          'פתיחה ובניית אמון': 8.5,
          'בירור צרכים (Discovery)': 8.8,
          'טיפול בהתנגדויות': 8.2,
          'הקשבה ויחס דיבור': 9.0,
          'סגירה וצעדים הבאים': 7.5
        },
        topTopicsHe: [
          { topicHe: 'תקציב (Budget)', count: 4 },
          { topicHe: 'צורך עסקי (Need)', count: 4 },
          { topicHe: 'מקבל החלטות (Authority)', count: 3 }
        ]
      };
    },
    async listUsers() {
      return [...users];
    },
    async inviteUser(req: InviteUserRequest) {
      const created: OrgUser = {
        id: `usr_${users.length + 1}`,
        tenantId: 'tenant_demo',
        email: req.email,
        displayNameHe: req.displayNameHe,
        role: req.role,
        active: true,
        createdAtIso: new Date().toISOString()
      };
      users = [created, ...users];
      pushAudit('user.invited', 'user', created.id, `הוזמן משתמש: ${created.email}`);
      return created;
    },
    async updateUserRole(userId: string, role: UserRole) {
      users = users.map((u) => (u.id === userId ? { ...u, role } : u));
      const updated = users.find((u) => u.id === userId)!;
      pushAudit('user.role_updated', 'user', userId, `עודכנה הרשאת ${updated.email} ל-${role}`);
      return updated;
    },
    async getPrivacySettings() {
      return privacy;
    },
    async updatePrivacySettings(patch: UpdatePrivacySettingsRequest) {
      privacy = { ...privacy, ...patch, updatedAtIso: new Date().toISOString() };
      pushAudit(
        'privacy.updated',
        'privacy',
        'tenant_demo',
        `עודכנה מדיניות פרטיות (${privacy.transcriptRetentionDays} ימים, ${privacy.dataRegion.toUpperCase()})`
      );
      return privacy;
    },
    async listAuditLogs(action?: AuditAction) {
      return action ? auditLogs.filter((e) => e.action === action) : [...auditLogs];
    },
    async listWebhooks() {
      return { webhooks: [...webhooks], deliveries: [...deliveries] };
    },
    async createWebhook(req: CreateWebhookRequest) {
      const created: WebhookSubscription = {
        id: `wh_${webhooks.length + 1}`,
        tenantId: 'tenant_demo',
        nameHe: req.nameHe,
        targetUrl: req.targetUrl,
        events: req.events,
        active: true,
        createdAtIso: new Date().toISOString()
      };
      webhooks = [created, ...webhooks];
      pushAudit('webhook.created', 'webhook', created.id, `נוצר Webhook: ${created.nameHe}`);
      return created;
    },
    async deleteWebhook(webhookId: string) {
      webhooks = webhooks.filter((w) => w.id !== webhookId);
      return true;
    },
    async dispatchWebhookEvent(event: WebhookEventType) {
      const batch: WebhookDelivery[] = webhooks
        .filter((w) => w.events.includes(event))
        .map((w, i) => ({
          id: `whd_${deliveries.length + i + 1}`,
          subscriptionId: w.id,
          tenantId: 'tenant_demo',
          event,
          status: 'delivered',
          httpStatus: 200,
          attemptedAtIso: new Date().toISOString()
        }));
      deliveries = [...batch, ...deliveries];
      pushAudit('webhook.dispatched', 'webhook', event, `נשלח אירוע ${event}`);
      return batch;
    },
    async listUpcomingCalendar() {
      const now = Date.now();
      return {
        provider: 'mock-calendar',
        events: [
          {
            id: 'evt_1',
            title: 'שיחת הדגמה — אלפא טכנולוגיות',
            startIso: new Date(now + 30 * 60_000).toISOString(),
            endIso: new Date(now + 75 * 60_000).toISOString(),
            meetingUrl: 'https://meet.google.com/abc-defg-hij',
            attendees: [{ email: 'dan@alphatech.co.il', displayName: 'דן כהן' }],
            inferredAccountName: 'אלפא טכנולוגיות'
          }
        ]
      };
    }
  };
}
