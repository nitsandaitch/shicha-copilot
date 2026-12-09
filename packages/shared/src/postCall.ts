import { z } from 'zod';
import { SpeakerChannelSchema } from './schemas.js';

// ============================================================================
// שלב 6 — סכמות פלייבוק (BANT + מותאם) ותוצרי אחרי-שיחה (AC-19, AC-20)
// ============================================================================

export const PlaybookFieldDefinitionSchema = z.object({
  key: z.string().min(1).max(40),
  labelHe: z.string().min(1).max(80),
  labelEn: z.string().min(1).max(80),
  descriptionHe: z.string().max(240).default(''),
  recommendedQuestionHe: z.string().min(1).max(200),
  keywordsHe: z.array(z.string().min(1).max(40)).max(30).default([]),
  weight: z.number().min(0).max(10).default(1)
});
export type PlaybookFieldDefinition = z.infer<typeof PlaybookFieldDefinitionSchema>;

export const PlaybookTemplateSchema = z.object({
  id: z.string().min(1).max(64),
  tenantId: z.string().min(1).default('global'),
  nameHe: z.string().min(1).max(100),
  kind: z.enum(['bant', 'spiced', 'meddpicc', 'custom']).default('custom'),
  fields: z.array(PlaybookFieldDefinitionSchema).min(1).max(12)
});
export type PlaybookTemplate = z.infer<typeof PlaybookTemplateSchema>;

export const CreatePlaybookRequestSchema = z.object({
  nameHe: z.string().min(2).max(100),
  kind: z.enum(['bant', 'spiced', 'meddpicc', 'custom']).default('custom'),
  fields: z.array(PlaybookFieldDefinitionSchema).min(1).max(12)
});
export type CreatePlaybookRequest = z.infer<typeof CreatePlaybookRequestSchema>;

export const DEFAULT_BANT_PLAYBOOK_TEMPLATE: PlaybookTemplate = {
  id: 'pb_bant_default',
  tenantId: 'global',
  nameHe: 'פלייבוק מכירות BANT (ברירת מחדל)',
  kind: 'bant',
  fields: [
    {
      key: 'budget',
      labelHe: 'תקציב (Budget)',
      labelEn: 'Budget',
      descriptionHe: 'מסגרת תקציב מאושרת או טווח מחיר צפוי',
      recommendedQuestionHe: 'מה מסגרת התקציב שהגדרתם לפתרון ברבעון הקרוב?',
      keywordsHe: ['תקציב', 'ש״ח', 'ש"ח', 'אלף', 'דולר', 'מחיר', 'עלות', 'למושב', 'השקעה'],
      weight: 2.5
    },
    {
      key: 'authority',
      labelHe: 'סמכות (Authority)',
      labelEn: 'Authority',
      descriptionHe: 'גורמים מאשרים: מנהל, IT, אבטחת מידע, רכש או סמנכ״ל',
      recommendedQuestionHe: 'מי עוד מלבדך מעורב באישור מבחינת IT, רכש או הנהלה?',
      keywordsHe: ['מנכ״ל', 'סמנכ״ל', 'מנהל', 'IT', 'אבטחת מידע', 'מאשר', 'רכש', 'שותף', 'רונית', 'CFO', 'CTO'],
      weight: 2.5
    },
    {
      key: 'need',
      labelHe: 'צורך (Need)',
      labelEn: 'Need',
      descriptionHe: 'כאב עסקי, צוואר בקבוק או יעד שיפור מדיד במוקד',
      recommendedQuestionHe: 'כמה זמן לוקח היום לנציג לסכם שיחה או להגיע ליעד סגירה?',
      keywordsHe: ['בעיה', 'כאב', 'צריכים', 'חוסך', 'זמן', 'סיכום', 'חפיפה', 'קליטה', 'נציגים', 'שיחות', 'יעד'],
      weight: 2.5
    },
    {
      key: 'timing',
      labelHe: 'לו״ז (Timing)',
      labelEn: 'Timing',
      descriptionHe: 'תאריך יעד, רבעון, מחזור גיוס או דחיפות פיילוט',
      recommendedQuestionHe: 'מתי תרצו שהצוות יתחיל לעבוד עם הכלי?',
      keywordsHe: ['רבעון', 'ינואר', 'פברואר', 'מרץ', 'חודש', 'שבוע הבא', 'פיילוט', 'מתי', 'דחוף', 'Q1', 'Q2', 'Q3', 'Q4'],
      weight: 2.5
    }
  ]
};

export const DEFAULT_SPICED_PLAYBOOK_TEMPLATE: PlaybookTemplate = {
  id: 'pb_spiced_default',
  tenantId: 'global',
  nameHe: 'פלייבוק גילוי SPICED',
  kind: 'spiced',
  fields: [
    {
      key: 'situation',
      labelHe: 'מצב קיים (Situation)',
      labelEn: 'Situation',
      descriptionHe: 'גודל מוקד, כלים קיימים (Zoom/Teams/CRM)',
      recommendedQuestionHe: 'עם אילו מערכות טלפוניה ו-CRM המוקד עובד היום?',
      keywordsHe: ['עמדות', 'נציגים', 'זום', 'טימס', 'מאנדיי', 'האבספוט', 'CRM'],
      weight: 2
    },
    {
      key: 'pain',
      labelHe: 'כאב (Pain)',
      labelEn: 'Pain',
      descriptionHe: 'אתגר יומיומי של נציגים או מנהלי מוקד',
      recommendedQuestionHe: 'איפה אתם מאבדים הכי הרבה עסקאות או זמן שיחה כיום?',
      keywordsHe: ['כאב', 'קושי', 'בעיה', 'מאבדים', 'איטי', 'ידני'],
      weight: 2
    },
    {
      key: 'impact',
      labelHe: 'השפעה עסקית (Impact)',
      labelEn: 'Impact',
      descriptionHe: 'תוצאה מדידה רצויה',
      recommendedQuestionHe: 'מה ישתנה במספרים אם נקצר 3 דקות מכל שיחה?',
      keywordsHe: ['המרה', 'סגירה', 'חיסכון', 'ROI', 'הכנסות', 'תפוקה'],
      weight: 2
    },
    {
      key: 'critical_event',
      labelHe: 'אירוע קריטי (Critical Event)',
      labelEn: 'Critical Event',
      descriptionHe: 'דדליין עסקי שמכתיב לוח זמנים',
      recommendedQuestionHe: 'האם יש השקה, גיוס או יעד רבעוני שמכתיב תאריך עלייה?',
      keywordsHe: ['גיוס', 'השקה', 'דדליין', 'יעד', 'רבעון', 'חודש'],
      weight: 2
    },
    {
      key: 'decision',
      labelHe: 'תהליך החלטה (Decision)',
      labelEn: 'Decision',
      descriptionHe: 'שלבי האישור וגורמי מפתח',
      recommendedQuestionHe: 'איך נראה תהליך האישור אצלכם מפיילוט ועד חתימה?',
      keywordsHe: ['אישור', 'IT', 'רכש', 'משפטי', 'חוזה', 'הנהלה'],
      weight: 2
    }
  ]
};

export const ActionItemPrioritySchema = z.enum(['high', 'medium', 'low']);
export type ActionItemPriority = z.infer<typeof ActionItemPrioritySchema>;

export const PostCallActionItemSchema = z.object({
  id: z.string().min(1),
  titleHe: z.string().min(1).max(200),
  owner: z.string().min(1).max(80),
  priority: ActionItemPrioritySchema,
  dueHintHe: z.string().max(80).optional()
});
export type PostCallActionItem = z.infer<typeof PostCallActionItemSchema>;

export const FeedbackCategoryKeySchema = z.enum([
  'clarity',
  'listening',
  'time_management',
  'collaboration',
  'decision_making'
]);
export type FeedbackCategoryKey = z.infer<typeof FeedbackCategoryKeySchema>;

export const FeedbackCategoryScoreSchema = z.object({
  key: FeedbackCategoryKeySchema,
  labelHe: z.string().min(1),
  score: z.number().min(0).max(10),
  noteHe: z.string().min(1).max(240)
});
export type FeedbackCategoryScore = z.infer<typeof FeedbackCategoryScoreSchema>;

export const CoachingMomentSchema = z.object({
  quoteHe: z.string().min(1).max(300),
  speaker: SpeakerChannelSchema,
  betterAlternativeHe: z.string().min(1).max(300),
  suggestedCue: z.object({
    tag: z.string().min(1).max(40),
    when: z.string().min(1).max(160),
    thenSay: z.string().min(1).max(260)
  })
});
export type CoachingMoment = z.infer<typeof CoachingMomentSchema>;

/** משוב 0–10 ב-5 קטגוריות — דורש ≥ 10 קטעי תמלול (סעיף 6.5 ו-AC-20) */
export const PostCallFeedbackSchema = z.object({
  eligible: z.boolean(),
  ineligibleReasonHe: z.string().optional(),
  overallScore: z.number().min(0).max(10).nullable(),
  categories: z.array(FeedbackCategoryScoreSchema).max(5),
  coachingMoment: CoachingMomentSchema.nullable(),
  nextCallFocusHe: z.string().max(240).default('')
});
export type PostCallFeedback = z.infer<typeof PostCallFeedbackSchema>;

export const FollowUpToneSchema = z.enum(['professional', 'friendly', 'concise']);
export type FollowUpTone = z.infer<typeof FollowUpToneSchema>;

export const EmailDraftSchema = z.object({
  tone: FollowUpToneSchema,
  toneLabelHe: z.string().min(1),
  subjectHe: z.string().min(1).max(160),
  bodyHe: z.string().min(1).max(2000)
});
export type EmailDraft = z.infer<typeof EmailDraftSchema>;

export const WhatsAppDraftSchema = z.object({
  tone: FollowUpToneSchema,
  toneLabelHe: z.string().min(1),
  bodyHe: z.string().min(1).max(1200),
  /** קישור wa.me לפתיחה ושליחה ידנית ע"י הנציג בלבד (סעיף 6.5) */
  waMeUrl: z.string().url()
});
export type WhatsAppDraft = z.infer<typeof WhatsAppDraftSchema>;

export const CallMetricsSchema = z.object({
  totalSegments: z.number().int().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  repTalkPct: z.number().min(0).max(100),
  customerTalkPct: z.number().min(0).max(100),
  longestMonologueSeconds: z.number().nonnegative(),
  repWpm: z.number().nonnegative()
});
export type CallMetrics = z.infer<typeof CallMetricsSchema>;

export const PlaybookFilledItemSchema = z.object({
  key: z.string().min(1),
  labelHe: z.string().min(1),
  filled: z.boolean(),
  value: z.string(),
  evidence: z.string().optional()
});
export type PlaybookFilledItem = z.infer<typeof PlaybookFilledItemSchema>;

/** תוצר מלא של סיום שיחה (AC-19, AC-20) */
export const PostCallWrapUpResultSchema = z.object({
  callId: z.string().min(1),
  tenantId: z.string().min(1),
  generatedAtIso: z.string().min(1),
  generationLatencyMs: z.number().nonnegative(),
  traceId: z.string().min(1),
  summaryBulletsHe: z.array(z.string().min(1)).min(1).max(6),
  keyPoints: z.object({
    topicsHe: z.array(z.string()),
    decisionsHe: z.array(z.string()),
    datesHe: z.array(z.string())
  }),
  actionItems: z.array(PostCallActionItemSchema),
  playbookSummary: z.array(PlaybookFilledItemSchema),
  playbookCoveragePct: z.number().min(0).max(100),
  metrics: CallMetricsSchema,
  feedback: PostCallFeedbackSchema,
  followUpDrafts: z.object({
    email: z.array(EmailDraftSchema).length(3),
    whatsapp: z.array(WhatsAppDraftSchema).length(3)
  })
});
export type PostCallWrapUpResult = z.infer<typeof PostCallWrapUpResultSchema>;
