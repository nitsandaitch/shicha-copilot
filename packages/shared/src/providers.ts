import type {
  SpeakerChannel,
  SuggestionOutput,
  SuggestionType,
  TranscriptEvent
} from './schemas.js';
import type {
  RetrievedDocInput,
  SessionCueInput,
  SessionPlaybookField
} from './liveProtocol.js';

// ============================================================================
// חוזי ספקים (כלל 7 בסעיף 17: STTProvider, LLMProvider, CRMProvider + Mocks)
// ============================================================================

export interface STTSessionConfig {
  readonly sessionId: string;
  readonly channel: SpeakerChannel;
  readonly language: 'he' | 'en' | 'auto';
  readonly sampleRateHz: 16000;
  readonly keyterms?: readonly string[];
  readonly onTranscript: (event: TranscriptEvent) => void;
  /** שגיאה בלתי הפיכה בזרם (ניתוק ספק, 4xx/5xx) — מפעילה failover בשכבה שמעל */
  readonly onError?: (error: Error) => void;
}

export interface STTStream {
  sendPcm16(chunk: Uint8Array): void;
  close(): Promise<void>;
}

export interface STTProvider {
  readonly name: string;
  startStream(config: STTSessionConfig): Promise<STTStream>;
}

export type LLMModelTier = 'live' | 'deep';

export interface LiveLLMRequest {
  readonly traceId: string;
  readonly recentTranscript: readonly TranscriptEvent[];
  readonly retrievedDocs: readonly RetrievedDocInput[];
  readonly userQuestion?: string;
  readonly triggerKind?: SuggestionType;
  readonly modelTier?: LLMModelTier;
  readonly rollingSummaryHe?: string;
  readonly playbookState?: readonly SessionPlaybookField[];
  readonly activeCues?: readonly SessionCueInput[];
  readonly talkRatioRepPct?: number;
  readonly orgContextHe?: string;
  readonly forbiddenTerms?: readonly string[];
}

export interface LLMStreamCallbacks {
  readonly onFirstToken?: (tsMs: number) => void;
  readonly onPartialTextHe?: (partialTextHe: string, suggestionType: SuggestionType) => void;
  readonly signal?: AbortSignal;
}

export interface LLMProvider {
  readonly name: string;
  generateSuggestion(request: LiveLLMRequest): Promise<SuggestionOutput>;
  streamSuggestion?(
    request: LiveLLMRequest,
    callbacks?: LLMStreamCallbacks
  ): Promise<SuggestionOutput>;
}

export interface CRMSyncPayload {
  readonly callId: string;
  readonly externalAccountName: string;
  readonly summaryBulletsHe: readonly string[];
  readonly actionItemsHe: readonly {
    readonly title: string;
    readonly owner: string;
  }[];
}

export interface CRMSyncResult {
  readonly provider: string;
  readonly matchedRecordId: string;
  readonly syncedAtIso: string;
}

export interface CRMProvider {
  readonly name: string;
  syncCallWrapUp(payload: CRMSyncPayload): Promise<CRMSyncResult>;
}

// ============================================================================
// מימושי Mock מלאים לפיתוח ובדיקות ללא מפתחות וללא רשת (כלל 7)
// ============================================================================

export class MockSTTProvider implements STTProvider {
  public readonly name = 'mock-stt';

  public async startStream(config: STTSessionConfig): Promise<{
    sendPcm16(chunk: Uint8Array): void;
    close(): Promise<void>;
  }> {
    let closed = false;
    let frameCount = 0;

    return {
      sendPcm16(chunk: Uint8Array): void {
        if (closed || chunk.byteLength === 0) {
          return;
        }
        frameCount += 1;
        config.onTranscript({
          channel: config.channel,
          speakerIndex: 0,
          text:
            config.channel === 'customer'
              ? 'זה קצת יקר לנו בתקציב של הרבעון הקרוב'
              : 'אני מבינה, בוא נבדוק את מדרגת הצוות שלכם',
          isFinal: frameCount % 2 === 0,
          timestampMs: Date.now(),
          traceId: `${config.sessionId}-${frameCount}`
        });
      },
      async close(): Promise<void> {
        closed = true;
      }
    };
  }
}

export class MockLLMProvider implements LLMProvider {
  public readonly name = 'mock-llm';

  public async generateSuggestion(
    request: LiveLLMRequest
  ): Promise<SuggestionOutput> {
    const lastText =
      request.userQuestion ??
      request.recentTranscript[request.recentTranscript.length - 1]?.text ??
      '';

    if (lastText.includes('יקר') || lastText.includes('תקציב')) {
      if (request.retrievedDocs.length === 0) {
        return {
          type: 'doc_answer',
          title_he: 'לא מופיע בחומר — אמת לפני התחייבות',
          text_he:
            'לא נמצא מחירון תואם במאגר הידע. שאל מה מסגרת התקציב ואמת מחיר לפני התחייבות.',
          rationale_he: 'התנגדות מחיר ללא מסמך מקור מאומת (AC-15).',
          sources: [],
          playbook_updates: [],
          confidence: 0.88,
          ungrounded_warning: true,
          trace_id: request.traceId
        };
      }

      const topDoc = request.retrievedDocs[0]!;
      return {
        type: 'objection',
        title_he: 'התנגדות מחיר',
        text_he: 'זה מעל התקציב שהגדרתם לרבעון, או מעל הערך שאתם רואים בפתרון?',
        rationale_he: 'הלקוח העלה התנגדות מחיר — בירור תקציב מול ערך עם מקור מאומת.',
        sources: [
          {
            doc_id: topDoc.docId,
            title: topDoc.title,
            page: topDoc.page
          }
        ],
        playbook_updates: [],
        confidence: 0.92,
        ungrounded_warning: false,
        trace_id: request.traceId
      };
    }

    return {
      type: 'none',
      title_he: '',
      text_he: '',
      rationale_he: '',
      sources: [],
      playbook_updates: [],
      confidence: 0.2,
      ungrounded_warning: false,
      trace_id: request.traceId
    };
  }
}

export class MockCRMProvider implements CRMProvider {
  public readonly name = 'mock-crm';

  public async syncCallWrapUp(payload: CRMSyncPayload): Promise<CRMSyncResult> {
    return {
      provider: this.name,
      matchedRecordId: `acc_${payload.callId}`,
      syncedAtIso: new Date().toISOString()
    };
  }
}
