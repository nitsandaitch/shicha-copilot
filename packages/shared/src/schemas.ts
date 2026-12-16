import { z } from 'zod';

/** מכונת מצבי החלון הצף (סעיף 4.2 ב-PRD) */
export const OverlayStateSchema = z.enum([
  'S0_HIDDEN_TRAY',
  'S1_COLLAPSED',
  'S2_DETECTED',
  'S3_LIVE_COMPACT',
  'S4_LIVE_EXPANDED',
  'S5_PAUSED',
  'S6_WRAP_UP',
  'S7_ERROR_DEGRADED',
  'S8_ONBOARDING'
]);
export type OverlayState = z.infer<typeof OverlayStateSchema>;

/** סוגי כרטיסי הצעה (סעיף 4.5 ו-6.4.5 ב-PRD) */
export const SuggestionTypeSchema = z.enum([
  'objection',
  'buying_signal',
  'question_to_ask',
  'doc_answer',
  'listen_more',
  'playbook_gap',
  'cue',
  'ask_ai_answer',
  'none'
]);
export type SuggestionType = z.infer<typeof SuggestionTypeSchema>;

export const SourceCitationSchema = z.object({
  doc_id: z.string().min(1),
  title: z.string().min(1),
  page: z.number().int().positive().optional()
});
export type SourceCitation = z.infer<typeof SourceCitationSchema>;

export const PlaybookUpdateSchema = z.object({
  field: z.string().min(1),
  value: z.string().min(1),
  evidence: z.string().min(1)
});
export type PlaybookUpdate = z.infer<typeof PlaybookUpdateSchema>;

/** סכמת פלט מובנה של מנוע ההצעות (סעיף 6.4.5) */
export const SuggestionOutputSchema = z.object({
  type: SuggestionTypeSchema,
  title_he: z.string().max(80).default(''),
  text_he: z.string().max(260).default(''),
  rationale_he: z.string().max(300).default(''),
  sources: z.array(SourceCitationSchema).default([]),
  playbook_updates: z.array(PlaybookUpdateSchema).default([]),
  confidence: z.number().min(0).max(1),
  ungrounded_warning: z.boolean().default(false),
  trace_id: z.string().optional()
});
export type SuggestionOutput = z.infer<typeof SuggestionOutputSchema>;

/** ערוצי שמע מופרדים (סעיף 6.3.2 — הפרדת ערוצים מקומית) */
export const SpeakerChannelSchema = z.enum(['rep', 'customer']);
export type SpeakerChannel = z.infer<typeof SpeakerChannelSchema>;

export const TranscriptEventSchema = z.object({
  channel: SpeakerChannelSchema,
  speakerIndex: z.number().int().nonnegative().default(0),
  text: z.string(),
  isFinal: z.boolean(),
  timestampMs: z.number().nonnegative(),
  traceId: z.string().min(1),
  /** מזהה סגמנט (משפט) — עדכוני partial מחליפים את אותה שורה עד שמגיע final */
  segmentId: z.string().min(1).optional()
});
export type TranscriptEvent = z.infer<typeof TranscriptEventSchema>;

/** מדיניות IT מרכזית לפריסה ארגונית במוקדים (סעיף 9.9 ב-PRD) */
export const OrgPolicySchema = z.object({
  OrgId: z.string().min(1),
  EnrollmentToken: z.string().optional(),
  SsoRequired: z.boolean().default(false),
  DefaultLanguage: z.enum(['he', 'en', 'auto']).default('he'),
  AllowHideFromScreenShare: z.boolean().default(true),
  ForceConsentBanner: z.boolean().default(true),
  DataRegion: z.enum(['il', 'eu', 'us']).default('il'),
  AutoUpdate: z.boolean().default(true),
  UpdateChannel: z.enum(['stable', 'beta', 'internal']).default('stable'),
  AllowedCaptureApps: z.array(z.string()).default([]),
  BlockedApps: z.array(z.string()).default([]),
  DisableTranscriptStorage: z.boolean().default(false),
  TelemetryLevel: z.enum(['off', 'basic', 'full']).default('basic')
});
export type OrgPolicy = z.infer<typeof OrgPolicySchema>;

/** אימות הודעות IPC באפליקציית Electron (כלל 6 — הקשחת אבטחה) */
export const IpcCommandSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('window:get-snapshot')
  }),
  z.object({
    kind: z.literal('window:set-state'),
    state: OverlayStateSchema
  }),
  z.object({
    kind: z.literal('window:set-ignore-mouse'),
    ignore: z.boolean(),
    forward: z.boolean().default(true)
  }),
  z.object({
    kind: z.literal('window:set-focusable'),
    focusable: z.boolean()
  }),
  z.object({
    kind: z.literal('window:set-ghost'),
    enabled: z.boolean()
  }),
  z.object({
    kind: z.literal('window:move-by'),
    deltaX: z.number().int().min(-4000).max(4000),
    deltaY: z.number().int().min(-4000).max(4000)
  }),
  z.object({
    kind: z.literal('window:set-opacity'),
    opacity: z.number().min(0.3).max(1)
  }),
  z.object({
    kind: z.literal('window:check-screenshare')
  }),
  z.object({
    kind: z.literal('window:panic')
  }),
  z.object({
    kind: z.literal('session:start'),
    consentConfirmed: z.boolean()
  }),
  z.object({
    kind: z.literal('session:pause')
  }),
  z.object({
    kind: z.literal('session:resume')
  }),
  z.object({
    kind: z.literal('session:stop')
  }),
  z.object({
    kind: z.literal('session:simulate-turn')
  }),
  z.object({
    kind: z.literal('card:hover'),
    frozen: z.boolean()
  }),
  z.object({
    kind: z.literal('card:toggle-pin')
  }),
  z.object({
    kind: z.literal('card:rate'),
    vote: z.enum(['up', 'down'])
  }),
  z.object({
    kind: z.literal('cue:add'),
    tag: z.string().min(1).max(40),
    when: z.string().min(1).max(160),
    thenSay: z.string().min(1).max(260)
  }),
  z.object({
    kind: z.literal('cue:trigger'),
    cueId: z.string().min(1)
  }),
  z.object({
    kind: z.literal('ai:ask'),
    question: z.string().min(1).max(500),
    mode: z.enum(['context', 'screen', 'search']).default('context'),
    limitToCurrentCall: z.boolean().default(true)
  }),
  z.object({
    kind: z.literal('locale:set'),
    locale: z.enum(['he', 'en'])
  }),
  z.object({
    kind: z.literal('stt:set-keyterms'),
    keyterms: z.array(z.string().min(1).max(60)).max(200)
  }),
  z.object({
    kind: z.literal('server:set-config'),
    gatewayHttpUrl: z.string().url().max(300),
    dashboardUrl: z.string().url().max(300).optional()
  }),
  z.object({
    kind: z.literal('audio:set-output-device'),
    deviceId: z.string().max(300)
  }),
  z.object({
    kind: z.literal('control-center:open')
  }),
  z.object({
    kind: z.literal('app:quit-to-tray')
  }),
  z.object({
    kind: z.literal('app:quit-completely')
  })
]);
export type IpcCommand = z.infer<typeof IpcCommandSchema>;
