import { z } from 'zod';
import { PostCallWrapUpResultSchema } from './postCall.js';

// ============================================================================
// שלב 7 — סכמות דשבורד ארגוני, RBAC, פרטיות/DSAR, Audit Log, Webhooks ואינטגרציות
// ============================================================================

export const UserRoleSchema = z.enum(['rep', 'manager', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const OrgUserSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  email: z.string().email(),
  displayNameHe: z.string().min(1).max(100),
  role: UserRoleSchema,
  active: z.boolean().default(true),
  createdAtIso: z.string().min(1)
});
export type OrgUser = z.infer<typeof OrgUserSchema>;

export const InviteUserRequestSchema = z.object({
  email: z.string().email(),
  displayNameHe: z.string().min(2).max(100),
  role: UserRoleSchema.default('rep')
});
export type InviteUserRequest = z.infer<typeof InviteUserRequestSchema>;

export const UpdateUserRoleRequestSchema = z.object({
  role: UserRoleSchema
});

export const OrgCueSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  scope: z.enum(['team', 'personal']),
  tag: z.string().min(1).max(60),
  when: z.string().min(1).max(200),
  thenSay: z.string().min(1).max(300),
  createdBy: z.string().min(1),
  createdAtIso: z.string().min(1)
});
export type OrgCue = z.infer<typeof OrgCueSchema>;

export const CreateOrgCueRequestSchema = z.object({
  scope: z.enum(['team', 'personal']).default('team'),
  tag: z.string().min(1).max(60),
  when: z.string().min(2).max(200),
  thenSay: z.string().min(2).max(300)
});
export type CreateOrgCueRequest = z.infer<typeof CreateOrgCueRequestSchema>;

export const PrivacySettingsSchema = z.object({
  tenantId: z.string().min(1),
  forceConsentBanner: z.boolean().default(true),
  consentMessageHe: z
    .string()
    .min(5)
    .max(400)
    .default('השיחה מלווה בעוזר תמלול חכם ללא שמירת הקלטת אודיו. יש ליידע את הלקוח בתחילת השיחה.'),
  transcriptRetentionDays: z.number().int().min(1).max(3650).default(90),
  disableTranscriptStorage: z.boolean().default(false),
  dataRegion: z.enum(['il', 'eu', 'us']).default('il'),
  updatedAtIso: z.string().min(1)
});
export type PrivacySettings = z.infer<typeof PrivacySettingsSchema>;

export const UpdatePrivacySettingsRequestSchema = z.object({
  forceConsentBanner: z.boolean().optional(),
  consentMessageHe: z.string().min(5).max(400).optional(),
  transcriptRetentionDays: z.number().int().min(1).max(3650).optional(),
  disableTranscriptStorage: z.boolean().optional(),
  dataRegion: z.enum(['il', 'eu', 'us']).optional()
});
export type UpdatePrivacySettingsRequest = z.infer<typeof UpdatePrivacySettingsRequestSchema>;

export const AuditActionSchema = z.enum([
  'call.viewed',
  'call.deleted',
  'call.exported',
  'knowledge.uploaded',
  'knowledge.deleted',
  'playbook.created',
  'cue.created',
  'cue.deleted',
  'user.invited',
  'user.role_updated',
  'privacy.updated',
  'crm.synced',
  'crm.sync_failed',
  'webhook.created',
  'webhook.dispatched'
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditLogEntrySchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  actorId: z.string().min(1),
  actorRole: UserRoleSchema,
  action: AuditActionSchema,
  targetType: z.string().min(1),
  targetId: z.string().min(1),
  summaryHe: z.string().min(1).max(300),
  createdAtIso: z.string().min(1)
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

export const WebhookEventTypeSchema = z.enum([
  'call.completed',
  'summary.ready',
  'feedback.ready'
]);
export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;

export const WebhookSubscriptionSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  nameHe: z.string().min(1).max(100),
  targetUrl: z.string().url(),
  events: z.array(WebhookEventTypeSchema).min(1),
  active: z.boolean().default(true),
  createdAtIso: z.string().min(1)
});
export type WebhookSubscription = z.infer<typeof WebhookSubscriptionSchema>;

export const CreateWebhookRequestSchema = z.object({
  nameHe: z.string().min(1).max(100),
  targetUrl: z.string().url(),
  events: z.array(WebhookEventTypeSchema).min(1),
  secret: z.string().min(16).max(128)
});
export type CreateWebhookRequest = z.infer<typeof CreateWebhookRequestSchema>;

export const WebhookDeliverySchema = z.object({
  id: z.string().min(1),
  subscriptionId: z.string().min(1),
  tenantId: z.string().min(1),
  event: WebhookEventTypeSchema,
  status: z.enum(['delivered', 'failed']),
  httpStatus: z.number().int().optional(),
  errorHe: z.string().optional(),
  attemptedAtIso: z.string().min(1)
});
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;

export const CrmTargetProviderSchema = z.enum(['hubspot', 'monday', 'webhook', 'mock']);
export type CrmTargetProvider = z.infer<typeof CrmTargetProviderSchema>;

export const CrmSyncRequestSchema = z.object({
  provider: CrmTargetProviderSchema.default('mock'),
  externalAccountName: z.string().min(1).max(160),
  contactEmail: z.string().email().optional(),
  webhookUrl: z.string().url().optional()
});
export type CrmSyncRequest = z.infer<typeof CrmSyncRequestSchema>;

export const CrmSyncAttemptSchema = z.object({
  id: z.string().min(1),
  callId: z.string().min(1),
  tenantId: z.string().min(1),
  provider: CrmTargetProviderSchema,
  status: z.enum(['synced', 'failed']),
  matchedRecordId: z.string().optional(),
  createdNoteId: z.string().optional(),
  createdTaskIds: z.array(z.string()).default([]),
  errorHe: z.string().optional(),
  retriable: z.boolean().default(false),
  attemptedAtIso: z.string().min(1)
});
export type CrmSyncAttempt = z.infer<typeof CrmSyncAttemptSchema>;

export const CalendarEventSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  startIso: z.string().min(1),
  endIso: z.string().min(1),
  meetingUrl: z.string().optional(),
  attendees: z.array(
    z.object({
      email: z.string(),
      displayName: z.string().optional()
    })
  ),
  inferredAccountName: z.string().optional()
});
export type CalendarEventSummary = z.infer<typeof CalendarEventSummarySchema>;

export const AnalyticsSummarySchema = z.object({
  tenantId: z.string().min(1),
  totalCalls: z.number().int().nonnegative(),
  activeUsersCount: z.number().int().nonnegative(),
  avgOverallScore: z.number().min(0).max(10).nullable(),
  avgRepTalkPct: z.number().min(0).max(100),
  avgPlaybookCoveragePct: z.number().min(0).max(100),
  avgCategoryScores: z.record(z.string(), z.number()),
  topTopicsHe: z.array(z.object({ topicHe: z.string(), count: z.number().int().positive() }))
});
export type AnalyticsSummary = z.infer<typeof AnalyticsSummarySchema>;

export const DsarExportBundleSchema = z.object({
  exportedAtIso: z.string().min(1),
  tenantId: z.string().min(1),
  callId: z.string().min(1),
  wrapUp: PostCallWrapUpResultSchema,
  crmSyncAttempts: z.array(CrmSyncAttemptSchema)
});
export type DsarExportBundle = z.infer<typeof DsarExportBundleSchema>;
