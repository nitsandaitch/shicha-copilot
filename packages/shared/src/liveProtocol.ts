import { z } from 'zod';
import {
  PlaybookUpdateSchema,
  SpeakerChannelSchema,
  SuggestionOutputSchema,
  SuggestionTypeSchema,
  TranscriptEventSchema,
  type SpeakerChannel
} from './schemas.js';
import { PostCallWrapUpResultSchema } from './postCall.js';

// ============================================================================
// פרוטוקול WebSocket בין אפליקציית הדסקטופ ל-Gateway (שלב 3)
// - הודעות בקרה: JSON טקסטואלי, מאומת Zod בשני הצדדים.
// - שמע: מסגרות בינאריות עם כותרת קבועה של 10 בתים + PCM16 LE מונו 16kHz.
// ============================================================================

export const LIVE_PROTOCOL_VERSION = 1;
export const LIVE_WS_PATH = '/ws/live';

/** כותרת מסגרת שמע: [0]=גרסה, [1]=ערוץ (0=נציג/אני, 1=לקוח), [2..9]=חותמת לכידה (float64 LE, ms) */
export const AUDIO_FRAME_HEADER_BYTES = 10;
/** תקרת גודל מסגרת: 200ms של PCM16 מונו 16kHz + כותרת (מגן על ה-Gateway מהצפה) */
export const MAX_AUDIO_FRAME_BYTES = AUDIO_FRAME_HEADER_BYTES + 16_000 * 2 * 0.2;

export interface DecodedAudioFrame {
  readonly channel: SpeakerChannel;
  readonly captureTsMs: number;
  readonly pcm16: Uint8Array;
}

export function encodeAudioFrame(
  channel: SpeakerChannel,
  captureTsMs: number,
  pcm16: Uint8Array
): Uint8Array {
  const out = new Uint8Array(AUDIO_FRAME_HEADER_BYTES + pcm16.byteLength);
  const view = new DataView(out.buffer);
  view.setUint8(0, LIVE_PROTOCOL_VERSION);
  view.setUint8(1, channel === 'rep' ? 0 : 1);
  view.setFloat64(2, captureTsMs, true);
  out.set(pcm16, AUDIO_FRAME_HEADER_BYTES);
  return out;
}

export function decodeAudioFrame(buf: Uint8Array): DecodedAudioFrame {
  if (buf.byteLength < AUDIO_FRAME_HEADER_BYTES) {
    throw new Error('audio frame too short');
  }
  if (buf.byteLength > MAX_AUDIO_FRAME_BYTES) {
    throw new Error('audio frame too large');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const version = view.getUint8(0);
  if (version !== LIVE_PROTOCOL_VERSION) {
    throw new Error(`unsupported protocol version ${version}`);
  }
  const channelByte = view.getUint8(1);
  if (channelByte !== 0 && channelByte !== 1) {
    throw new Error('invalid channel byte');
  }
  const pcmLen = buf.byteLength - AUDIO_FRAME_HEADER_BYTES;
  if (pcmLen % 2 !== 0) {
    throw new Error('PCM16 payload must have even length');
  }
  return {
    channel: channelByte === 0 ? 'rep' : 'customer',
    captureTsMs: view.getFloat64(2, true),
    pcm16: buf.subarray(AUDIO_FRAME_HEADER_BYTES)
  };
}

export const SessionCueInputSchema = z.object({
  id: z.string().min(1),
  tag: z.string().min(1).max(60),
  when: z.string().min(1).max(200),
  thenSay: z.string().min(1).max(300)
});
export type SessionCueInput = z.infer<typeof SessionCueInputSchema>;

export const SessionPlaybookFieldSchema = z.object({
  key: z.string().min(1),
  labelHe: z.string().min(1),
  filled: z.boolean(),
  value: z.string().default(''),
  recommendedQuestionHe: z.string().default('')
});
export type SessionPlaybookField = z.infer<typeof SessionPlaybookFieldSchema>;

export const RetrievedDocInputSchema = z.object({
  docId: z.string().min(1),
  title: z.string().min(1),
  page: z.number().int().positive().optional(),
  snippet: z.string().min(1).max(2000)
});
export type RetrievedDocInput = z.infer<typeof RetrievedDocInputSchema>;

/** הודעות בקרה מהלקוח (Desktop) ל-Gateway */
export const ClientControlMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('session.start'),
    sessionId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
    language: z.enum(['he', 'en', 'auto']).default('he'),
    keyterms: z.array(z.string().min(1).max(60)).max(200).default([]),
    consentConfirmed: z.literal(true),
    clientPlatform: z.enum(['win32', 'darwin', 'linux'])
  }),
  z.object({
    type: z.literal('session.context'),
    cues: z.array(SessionCueInputSchema).max(50).optional(),
    playbook: z.array(SessionPlaybookFieldSchema).max(20).optional(),
    knowledgeDocs: z.array(RetrievedDocInputSchema).max(50).optional(),
    callRemainingSeconds: z.number().int().nonnegative().optional()
  }),
  z.object({
    type: z.literal('ai.ask'),
    requestId: z.string().min(1).max(64),
    question: z.string().min(1).max(500),
    mode: z.enum(['context', 'screen', 'search']).default('context'),
    limitToCurrentCall: z.boolean().default(true)
  }),
  z.object({ type: z.literal('session.stop') }),
  z.object({ type: z.literal('ping'), id: z.number().int().nonnegative() })
]);
export type ClientControlMessage = z.infer<typeof ClientControlMessageSchema>;
export type ClientControlMessageInput = z.input<typeof ClientControlMessageSchema>;

export const LatencySummarySchema = z.object({
  samples: z.number().int().nonnegative(),
  p50Ms: z.number().nonnegative().nullable(),
  p95Ms: z.number().nonnegative().nullable()
});
export type LatencySummary = z.infer<typeof LatencySummarySchema>;

export const SuggestionTimingsSchema = z.object({
  triggerTsMs: z.number().nonnegative(),
  llmFirstTokenTsMs: z.number().nonnegative(),
  completedTsMs: z.number().nonnegative(),
  ttftMs: z.number().nonnegative(),
  totalMs: z.number().nonnegative()
});
export type SuggestionTimings = z.infer<typeof SuggestionTimingsSchema>;

/** הודעות מה-Gateway ללקוח */
export const ServerMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('session.ready'),
    sessionId: z.string(),
    traceId: z.string(),
    sttProvider: z.string(),
    llmProvider: z.string().optional()
  }),
  z.object({
    type: z.literal('transcript'),
    event: TranscriptEventSchema,
    /** חביון בצד ה-Gateway: מתחילת דיבור (VAD) ועד הטקסט הראשון של הסגמנט */
    gatewayOnsetLatencyMs: z.number().nonnegative().optional()
  }),
  z.object({
    type: z.literal('suggestion.delta'),
    traceId: z.string(),
    suggestionType: SuggestionTypeSchema,
    partialTextHe: z.string(),
    isAskAi: z.boolean().default(false),
    requestId: z.string().optional()
  }),
  z.object({
    type: z.literal('suggestion'),
    card: SuggestionOutputSchema,
    isAskAi: z.boolean().default(false),
    requestId: z.string().optional(),
    timings: SuggestionTimingsSchema
  }),
  z.object({
    type: z.literal('playbook.update'),
    updates: z.array(PlaybookUpdateSchema),
    coveragePct: z.number().min(0).max(100)
  }),
  z.object({
    type: z.literal('call.wrapup'),
    wrapUp: PostCallWrapUpResultSchema
  }),
  z.object({
    type: z.literal('stt.failover'),
    channel: SpeakerChannelSchema,
    from: z.string(),
    to: z.string(),
    reasonHe: z.string()
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    messageHe: z.string(),
    fatal: z.boolean()
  }),
  z.object({ type: z.literal('pong'), id: z.number().int().nonnegative() }),
  z.object({
    type: z.literal('session.ended'),
    sessionId: z.string(),
    latency: LatencySummarySchema
  })
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
