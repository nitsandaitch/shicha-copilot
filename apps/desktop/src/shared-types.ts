import type {
  IpcCommand,
  OverlayState,
  PostCallWrapUpResult,
  SuggestionOutput,
  SupportedLocale
} from '@shicha/shared';

export interface ScreenShareSelfTestResult {
  readonly checkedAtIso: string;
  readonly exposedInWindowList: boolean;
  readonly guaranteeLevel: 'guaranteed' | 'best-effort' | 'legacy-black-box';
  readonly summaryHe: string;
}

export interface ScreenShareProtectionSnapshot {
  readonly flagEnabled: boolean;
  readonly guaranteeLevel: 'guaranteed' | 'best-effort' | 'legacy-black-box';
  readonly userFacingStatus: string;
  readonly lastSelfTest?: ScreenShareSelfTestResult;
}

export interface HotkeyRegistrationStatus {
  readonly action: string;
  readonly primaryAccelerator: string;
  readonly activeAccelerator: string | null;
  readonly physicalScanCode: number;
  readonly virtualKeyHex: number;
  readonly registered: boolean;
  readonly hadConflict: boolean;
  readonly usingFallback: boolean;
}

export interface ActiveCardSnapshot {
  readonly output: SuggestionOutput;
  readonly remainingSeconds: number;
  readonly pinned: boolean;
  readonly hoverFrozen: boolean;
  readonly userVote: 'up' | 'down' | null;
}

export interface PlaybookFieldSnapshot {
  readonly key: string;
  readonly labelHe: string;
  readonly labelEn: string;
  readonly filled: boolean;
  readonly value: string;
  readonly recommendedQuestionHe: string;
}

export interface TranscriptLineSnapshot {
  readonly id: string;
  readonly segmentId?: string;
  readonly channel: 'rep' | 'customer';
  readonly timeFormatted: string;
  readonly text: string;
  readonly isFinal: boolean;
  readonly traceId?: string;
}

export interface LiveTranscriptionSnapshot {
  readonly mode: 'gateway-live' | 'mock-offline';
  readonly connected: boolean;
  readonly sttProvider: string;
  readonly traceId?: string;
  readonly latencyP50Ms: number | null;
  readonly latencyP95Ms: number | null;
  readonly keyterms: readonly string[];
  readonly lastNoticeHe?: string;
}

export interface CueSnapshot {
  readonly id: string;
  readonly tag: string;
  readonly scope: 'אישי' | 'צוותי';
  readonly when: string;
  readonly thenSay: string;
}

export interface AskAiEntrySnapshot {
  readonly id: string;
  readonly question: string;
  readonly answerHe: string;
  readonly sourceTitle: string;
  readonly latencyMs: number;
}

export interface WrapUpSnapshot {
  readonly summaryBulletsHe: readonly string[];
  readonly actionItems: readonly {
    readonly id: string;
    readonly titleHe: string;
    readonly owner: string;
    readonly done: boolean;
    readonly priority?: 'high' | 'medium' | 'low';
  }[];
  readonly matchedCrmAccount: string;
  readonly crmSynced: boolean;
  readonly scoreOutOf10: number;
  readonly postCall?: PostCallWrapUpResult;
}

export interface AudioOutputDeviceOption {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
}

export interface DesktopConnectionSnapshot {
  readonly gatewayHttpUrl: string;
  readonly dashboardUrl: string;
  readonly selectedOutputDeviceId: string;
  readonly outputDevices: readonly AudioOutputDeviceOption[];
}

export interface OverlaySnapshot {
  readonly state: OverlayState;
  readonly locale: SupportedLocale;
  readonly dir: 'rtl' | 'ltr';
  readonly platform: 'win32' | 'darwin' | 'linux';
  readonly isRecording: boolean;
  readonly callElapsedSeconds: number;
  readonly detectedApp: string;
  readonly ghostMode: boolean;
  readonly opacity: number;
  readonly focusable: boolean;
  readonly ignoreMouseEvents: boolean;
  readonly forceConsentBanner: boolean;
  readonly screenShare: ScreenShareProtectionSnapshot;
  readonly hotkeys: readonly HotkeyRegistrationStatus[];
  readonly activeCard: ActiveCardSnapshot | null;
  readonly playbook: readonly PlaybookFieldSnapshot[];
  readonly talkRatioRepPct: number;
  readonly transcript: readonly TranscriptLineSnapshot[];
  readonly liveTranscription?: LiveTranscriptionSnapshot;
  readonly connection?: DesktopConnectionSnapshot;
  readonly cues: readonly CueSnapshot[];
  readonly askAiHistory: readonly AskAiEntrySnapshot[];
  readonly wrapUp: WrapUpSnapshot;
}

export interface ShichaOverlayBridge {
  sendCommand(cmd: IpcCommand): Promise<OverlaySnapshot>;
  checkScreenShare(): Promise<ScreenShareSelfTestResult>;
  onSnapshot(listener: (snapshot: OverlaySnapshot) => void): () => void;
  onFocusAskAiInput(listener: () => void): () => void;
}
