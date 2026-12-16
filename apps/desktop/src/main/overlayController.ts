import {
  BRAND_CONFIG,
  getDirection,
  type IpcCommand,
  type OverlayState,
  type SupportedLocale
} from '@shicha/shared';
import type {
  HotkeyRegistrationStatus,
  LiveTranscriptionSnapshot,
  OverlaySnapshot,
  ScreenShareSelfTestResult
} from '../shared-types.js';
import type { LiveGatewayPort } from './gatewayClient.js';
import { DisplayPositionStore, type DisplayWorkArea } from './positionStore.js';
import { MockOverlaySession } from './mockOverlaySession.js';
import {
  resolveScreenShareProtection,
  runScreenShareSelfTest,
  type CaptureSourcesEnumerator
} from './screenShareGuard.js';
import { STATE_DIMENSIONS } from './windowConfig.js';

export interface OverlayWindowPort {
  showInactive(): void;
  hide(): void;
  focus(): void;
  blur(): void;
  setAlwaysOnTop(flag: boolean, level?: 'screen-saver' | 'floating' | 'normal'): void;
  setVisibleOnAllWorkspaces(
    visible: boolean,
    options?: { visibleOnFullScreen?: boolean }
  ): void;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setFocusable(focusable: boolean): void;
  setContentProtection(enable: boolean): void;
  setOpacity(opacity: number): void;
  getBounds(): { x: number; y: number; width: number; height: number };
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  getTitle(): string;
}

export interface OverlayControllerOptions {
  readonly window: OverlayWindowPort;
  readonly platform: 'win32' | 'darwin' | 'linux';
  readonly osMajorOrBuild: number;
  readonly getDisplayForPoint: (point: { x: number; y: number }) => DisplayWorkArea;
  readonly positionStore?: DisplayPositionStore;
  readonly enumerateWindowSources?: CaptureSourcesEnumerator;
  readonly liveGateway?: LiveGatewayPort;
  readonly defaultKeyterms?: readonly string[];
  readonly getConnectionSnapshot?: () => OverlaySnapshot['connection'];
  readonly onUpdateServerConfig?: (config: {
    readonly gatewayHttpUrl: string;
    readonly dashboardUrl?: string;
  }) => void;
  readonly onSetOutputDevice?: (deviceId: string) => void;
  readonly onOpenControlCenter?: () => void;
  readonly onQuitCompletely?: () => void;
  readonly onSnapshotChanged?: (snapshot: OverlaySnapshot) => void;
  readonly onRequestFocusAskAi?: () => void;
  readonly initialState?: OverlayState;
  readonly forceConsentBanner?: boolean;
}

/**
 * בקר הליבה של החלון הצף (שלב 1–3):
 * מנהל את מכונת המצבים S0..S8, חוסר גניבת פוקוס (AC-3), Click-through + Ghost (AC-4),
 * הסתרה משיתוף מסך ובדיקה עצמית (AC-5), שמירת מיקום פר-מסך, הפרדת Quit מול Quit Completely (AC-7),
 * וחיבור תמלול חי דו-ערוצי מול ה-Gateway המאומת (שלב 3).
 */
export class OverlayController {
  private readonly win: OverlayWindowPort;
  private readonly platform: 'win32' | 'darwin' | 'linux';
  private readonly osMajorOrBuild: number;
  private readonly getDisplayForPoint: (point: { x: number; y: number }) => DisplayWorkArea;
  private readonly positionStore: DisplayPositionStore;
  private readonly enumerateWindowSources: CaptureSourcesEnumerator;
  private readonly liveGateway?: LiveGatewayPort;
  private readonly getConnectionSnapshot?: () => OverlaySnapshot['connection'];
  private readonly onUpdateServerConfig?: (config: {
    readonly gatewayHttpUrl: string;
    readonly dashboardUrl?: string;
  }) => void;
  private readonly onSetOutputDevice?: (deviceId: string) => void;
  private readonly onOpenControlCenter?: () => void;
  private readonly onQuitCompletely?: () => void;
  private readonly onSnapshotChanged?: (snapshot: OverlaySnapshot) => void;
  private readonly onRequestFocusAskAi?: () => void;
  private readonly session = new MockOverlaySession();

  private state: OverlayState;
  private stateBeforeHide: OverlayState = 'S1_COLLAPSED';
  private locale: SupportedLocale = BRAND_CONFIG.defaultLocale;
  private isRecording = false;
  private ghostMode = false;
  private restingOpacity = 1;
  private focusable = false;
  private ignoreMouseEvents = true;
  private forceConsentBanner: boolean;
  private hotkeys: readonly HotkeyRegistrationStatus[] = [];
  private lastSelfTest?: ScreenShareSelfTestResult;
  private liveTranscription: LiveTranscriptionSnapshot;

  public constructor(options: OverlayControllerOptions) {
    this.win = options.window;
    this.platform = options.platform;
    this.osMajorOrBuild = options.osMajorOrBuild;
    this.getDisplayForPoint = options.getDisplayForPoint;
    this.positionStore = options.positionStore ?? new DisplayPositionStore();
    this.enumerateWindowSources =
      options.enumerateWindowSources ?? (async () => []);
    this.liveGateway = options.liveGateway;
    this.getConnectionSnapshot = options.getConnectionSnapshot;
    this.onUpdateServerConfig = options.onUpdateServerConfig;
    this.onSetOutputDevice = options.onSetOutputDevice;
    this.onOpenControlCenter = options.onOpenControlCenter;
    this.onQuitCompletely = options.onQuitCompletely;
    this.onSnapshotChanged = options.onSnapshotChanged;
    this.onRequestFocusAskAi = options.onRequestFocusAskAi;
    this.state = options.initialState ?? 'S1_COLLAPSED';
    this.forceConsentBanner = options.forceConsentBanner ?? true;
    this.liveTranscription = {
      mode: options.liveGateway ? 'gateway-live' : 'mock-offline',
      connected: false,
      sttProvider: options.liveGateway ? 'gateway' : 'mock-offline',
      latencyP50Ms: null,
      latencyP95Ms: null,
      keyterms: options.defaultKeyterms ?? ['שיחה', 'מאנדיי', 'פיילוט', 'SLA']
    };
  }

  public initializeWindow(): void {
    // 1. Always-on-top ברמת screen-saver כדי לצוף גם מעל Zoom/Teams במסך מלא borderless (AC-2)
    this.win.setAlwaysOnTop(true, 'screen-saver');
    if (this.platform === 'darwin') {
      this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }

    // 2. הפעלת הגנת שיתוף מסך כברירת מחדל (WDA_EXCLUDEFROMCAPTURE ב-Windows / sharingType ב-Mac)
    const protection = resolveScreenShareProtection(
      this.platform,
      this.osMajorOrBuild,
      this.locale
    );
    this.win.setContentProtection(protection.flagEnabled);

    // 3. חוסר גניבת פוקוס כברירת מחדל (AC-3) + Click-through באזורים שקופים (AC-4)
    this.win.setFocusable(false);
    this.focusable = false;
    this.win.setIgnoreMouseEvents(true, { forward: true });
    this.ignoreMouseEvents = true;

    // 4. מיקום ראשוני שמור לפי מסך (או ימין-עליון ב-RTL) והצגה ללא גניבת פוקוס
    this.applyDimensionsAndSavedPosition(this.state);
    if (this.state !== 'S0_HIDDEN_TRAY') {
      this.win.showInactive();
    }
  }

  public setHotkeyStatuses(statuses: readonly HotkeyRegistrationStatus[]): void {
    this.hotkeys = statuses;
    this.emitSnapshot();
  }

  public tickSecond(): void {
    if (this.session.tickSecond(this.isRecording)) {
      this.emitSnapshot();
    }
  }

  public async handleCommand(cmd: IpcCommand): Promise<OverlaySnapshot> {
    switch (cmd.kind) {
      case 'window:get-snapshot':
        return this.getSnapshot();

      case 'window:set-state':
        this.transitionTo(cmd.state);
        break;

      case 'window:set-ignore-mouse':
        if (!this.ghostMode) {
          this.ignoreMouseEvents = cmd.ignore;
          if (cmd.ignore) {
            this.win.setIgnoreMouseEvents(true, { forward: cmd.forward });
          } else {
            this.win.setIgnoreMouseEvents(false);
          }
        }
        break;

      case 'window:set-focusable':
        this.setInputFocusable(cmd.focusable);
        break;

      case 'window:set-ghost':
        this.setGhostMode(cmd.enabled);
        break;

      case 'window:move-by':
        this.moveBy(cmd.deltaX, cmd.deltaY);
        break;

      case 'window:set-opacity':
        this.restingOpacity = cmd.opacity;
        if (!this.ghostMode) {
          this.win.setOpacity(cmd.opacity);
        }
        break;

      case 'window:check-screenshare':
        await this.runSelfTest();
        break;

      case 'window:panic':
        this.triggerPanic();
        break;

      case 'session:start':
        if (this.forceConsentBanner && !cmd.consentConfirmed) {
          throw new Error('מדיניות הארגון מחייבת אישור הודעת הסכמה לפני תחילת האזנה');
        }
        this.isRecording = true;
        if (this.liveGateway) {
          this.session.resetForLiveCall();
          await this.startLiveGatewaySession();
        }
        this.transitionTo('S4_LIVE_EXPANDED');
        break;

      case 'session:pause':
        this.isRecording = false;
        await this.stopLiveGatewaySession();
        this.transitionTo('S5_PAUSED');
        break;

      case 'session:resume':
        this.isRecording = true;
        if (this.liveGateway) {
          await this.startLiveGatewaySession();
        }
        this.transitionTo('S4_LIVE_EXPANDED');
        break;

      case 'session:stop':
        this.isRecording = false;
        await this.stopLiveGatewaySession();
        this.transitionTo('S6_WRAP_UP');
        break;

      case 'session:simulate-turn':
        if (!this.isRecording) {
          this.isRecording = true;
        }
        this.session.advanceMockTurn();
        if (this.state !== 'S3_LIVE_COMPACT' && this.state !== 'S4_LIVE_EXPANDED') {
          this.transitionTo('S4_LIVE_EXPANDED');
        }
        break;

      case 'card:hover':
        if (this.session.activeCard) {
          this.session.activeCard = {
            ...this.session.activeCard,
            hoverFrozen: cmd.frozen
          };
        }
        break;

      case 'card:toggle-pin':
        if (this.session.activeCard) {
          this.session.activeCard = {
            ...this.session.activeCard,
            pinned: !this.session.activeCard.pinned
          };
        }
        break;

      case 'card:rate':
        if (this.session.activeCard) {
          this.session.activeCard = {
            ...this.session.activeCard,
            userVote: cmd.vote
          };
        }
        break;

      case 'cue:add':
        this.session.cues = [
          {
            id: `cue_${Date.now()}`,
            tag: cmd.tag,
            scope: 'אישי',
            when: cmd.when,
            thenSay: cmd.thenSay
          },
          ...this.session.cues
        ];
        this.syncContextToGateway();
        break;

      case 'cue:trigger': {
        const cue = this.session.cues.find((c) => c.id === cmd.cueId);
        if (cue) {
          this.session.activeCard = {
            output: {
              type: 'cue',
              title_he: `שליף: ${cue.tag}`,
              text_he: cue.thenSay,
              rationale_he: cue.when,
              sources: [{ doc_id: cue.id, title: `Instant Cue (${cue.scope})` }],
              playbook_updates: [],
              confidence: 1,
              ungrounded_warning: false
            },
            remainingSeconds: BRAND_CONFIG.cardLifetimeSeconds,
            pinned: false,
            hoverFrozen: false,
            userVote: null
          };
        }
        break;
      }

      case 'ai:ask':
        if (this.liveGateway?.isActive() && this.liveGateway.askAi) {
          const res = await this.liveGateway.askAi({
            question: cmd.question,
            mode: cmd.mode,
            limitToCurrentCall: cmd.limitToCurrentCall
          });
          this.session.recordAskAiResponse(cmd.question, res.card, res.latencyMs);
        } else {
          await this.session.askAi(cmd.question);
        }
        break;

      case 'locale:set':
        this.locale = cmd.locale;
        break;

      case 'stt:set-keyterms':
        this.liveTranscription = {
          ...this.liveTranscription,
          keyterms: Array.from(new Set(cmd.keyterms.map((t) => t.trim()).filter(Boolean)))
        };
        break;

      case 'server:set-config':
        this.onUpdateServerConfig?.({
          gatewayHttpUrl: cmd.gatewayHttpUrl,
          ...(cmd.dashboardUrl ? { dashboardUrl: cmd.dashboardUrl } : {})
        });
        break;

      case 'audio:set-output-device':
        this.onSetOutputDevice?.(cmd.deviceId);
        break;

      case 'control-center:open':
        this.onOpenControlCenter?.();
        break;

      case 'app:quit-to-tray':
        // סעיף 4.2 ו-AC-7: Quit רגיל מסתיר ל-Tray (וההקלטה ממשיכה אם הייתה פעילה!)
        this.transitionTo('S0_HIDDEN_TRAY');
        break;

      case 'app:quit-completely':
        this.isRecording = false;
        await this.stopLiveGatewaySession();
        this.onQuitCompletely?.();
        break;
    }

    const snap = this.getSnapshot();
    this.onSnapshotChanged?.(snap);
    return snap;
  }

  public toggleVisibilityFromHotkeyOrTray(): void {
    if (this.state === 'S0_HIDDEN_TRAY') {
      this.transitionTo(this.stateBeforeHide);
    } else {
      this.transitionTo('S0_HIDDEN_TRAY');
    }
  }

  public toggleRecordingFromHotkeyOrTray(): void {
    if (this.isRecording) {
      this.isRecording = false;
      void this.stopLiveGatewaySession();
      this.transitionTo('S5_PAUSED');
    } else {
      this.isRecording = true;
      if (this.liveGateway) {
        void this.startLiveGatewaySession();
      }
      this.transitionTo('S4_LIVE_EXPANDED');
    }
  }

  public triggerAskAiFromHotkey(): void {
    this.transitionTo('S4_LIVE_EXPANDED');
    this.setInputFocusable(true);
    this.onRequestFocusAskAi?.();
  }

  public toggleGhostMode(): void {
    this.setGhostMode(!this.ghostMode);
  }

  public triggerPanic(): void {
    // סעיף 4.7: Panic — הסתר מיד והשהה הקלטה
    this.isRecording = false;
    void this.stopLiveGatewaySession();
    this.setGhostMode(false);
    this.setInputFocusable(false);
    this.transitionTo('S0_HIDDEN_TRAY');
  }

  private async startLiveGatewaySession(): Promise<void> {
    if (!this.liveGateway || this.liveGateway.isActive()) {
      return;
    }
    try {
      await this.liveGateway.start(
        {
          language: this.locale,
          keyterms: this.liveTranscription.keyterms,
          consentConfirmed: true,
          platform: this.platform
        },
        {
          onReady: ({ traceId, sttProvider }) => {
            this.liveTranscription = {
              ...this.liveTranscription,
              mode: 'gateway-live',
              connected: true,
              sttProvider,
              traceId,
              lastNoticeHe: undefined
            };
            this.syncContextToGateway();
            this.emitSnapshot();
          },
          onTranscript: (event, clientLatency) => {
            this.session.upsertLiveTranscriptEvent(event);
            this.liveTranscription = {
              ...this.liveTranscription,
              latencyP50Ms: clientLatency.p50Ms,
              latencyP95Ms: clientLatency.p95Ms
            };
            this.emitSnapshot();
          },
          onSuggestionDelta: (delta) => {
            this.session.applyStreamingSuggestionDelta(delta);
            this.emitSnapshot();
          },
          onSuggestion: ({ card, isAskAi }) => {
            if (!isAskAi) {
              this.session.applyLiveSuggestion(card);
              this.emitSnapshot();
            }
          },
          onPlaybookUpdate: (updates) => {
            this.session.applyPlaybookUpdates(updates);
            this.emitSnapshot();
          },
          onWrapUp: (wrapUp) => {
            this.session.applyPostCallWrapUp(wrapUp);
            this.emitSnapshot();
          },
          onFailover: (noticeHe, toProvider) => {
            this.liveTranscription = {
              ...this.liveTranscription,
              sttProvider: toProvider,
              lastNoticeHe: noticeHe
            };
            this.emitSnapshot();
          },
          onError: (messageHe, fatal) => {
            this.liveTranscription = {
              ...this.liveTranscription,
              connected: fatal ? false : this.liveTranscription.connected,
              lastNoticeHe: messageHe
            };
            this.emitSnapshot();
          },
          onDisconnected: (reasonHe) => {
            this.liveTranscription = {
              ...this.liveTranscription,
              connected: false,
              lastNoticeHe: reasonHe
            };
            this.emitSnapshot();
          }
        }
      );
    } catch (err) {
      this.liveTranscription = {
        ...this.liveTranscription,
        connected: false,
        lastNoticeHe: `תמלול חי לא זמין (${err instanceof Error ? err.message : 'שגיאת חיבור'}) — עובד במצב Mock`
      };
      this.emitSnapshot();
    }
  }

  private async stopLiveGatewaySession(): Promise<void> {
    if (!this.liveGateway) {
      return;
    }
    await this.liveGateway.stop().catch(() => undefined);
    this.liveTranscription = {
      ...this.liveTranscription,
      connected: false
    };
  }

  private syncContextToGateway(): void {
    if (!this.liveGateway?.sendContext) {
      return;
    }
    this.liveGateway.sendContext({
      cues: this.session.cues.map((c) => ({
        id: c.id,
        tag: c.tag,
        when: c.when,
        thenSay: c.thenSay
      })),
      playbook: this.session.playbook.map((p) => ({
        key: p.key,
        labelHe: p.labelHe,
        filled: p.filled,
        value: p.value,
        recommendedQuestionHe: p.recommendedQuestionHe
      }))
    });
  }

  public async runSelfTest(): Promise<ScreenShareSelfTestResult> {
    const result = await runScreenShareSelfTest({
      platform: this.platform,
      osMajorOrBuild: this.osMajorOrBuild,
      overlayWindowTitle: this.win.getTitle(),
      enumerateWindowSources: this.enumerateWindowSources
    });
    this.lastSelfTest = result;
    this.emitSnapshot();
    return result;
  }

  public transitionTo(next: OverlayState): void {
    if (next === 'S0_HIDDEN_TRAY') {
      if (this.state !== 'S0_HIDDEN_TRAY') {
        this.stateBeforeHide = this.state;
      }
      this.state = 'S0_HIDDEN_TRAY';
      this.setInputFocusable(false);
      this.win.hide();
      // שימו לב (סעיף 4.2): הקלטה פעילה ממשיכה גם אם מסתירים את הסרגל!
      this.emitSnapshot();
      return;
    }

    const wasHidden = this.state === 'S0_HIDDEN_TRAY';
    this.state = next;
    this.applyDimensionsAndSavedPosition(next);
    if (wasHidden) {
      this.win.showInactive();
      this.win.setAlwaysOnTop(true, 'screen-saver');
    }
    this.emitSnapshot();
  }

  private setInputFocusable(enable: boolean): void {
    this.focusable = enable;
    this.win.setFocusable(enable);
    // ב-Windows שינוי סגנון חלון דרך setFocusable דורש אכיפה חוזרת של HWND_TOPMOST
    this.win.setAlwaysOnTop(true, 'screen-saver');
    if (enable) {
      this.win.focus();
    } else {
      this.win.blur();
    }
    this.emitSnapshot();
  }

  private setGhostMode(enabled: boolean): void {
    this.ghostMode = enabled;
    if (enabled) {
      this.setInputFocusable(false);
      this.ignoreMouseEvents = true;
      this.win.setOpacity(0.55);
      this.win.setIgnoreMouseEvents(true, { forward: false });
    } else {
      this.win.setOpacity(this.restingOpacity);
      this.ignoreMouseEvents = true;
      this.win.setIgnoreMouseEvents(true, { forward: true });
    }
    this.emitSnapshot();
  }

  private moveBy(deltaX: number, deltaY: number): void {
    const current = this.win.getBounds();
    const targetPoint = { x: current.x + deltaX, y: current.y + deltaY };
    const display = this.getDisplayForPoint(targetPoint);
    const snapped = this.positionStore.savePosition(display, targetPoint, {
      width: current.width,
      height: current.height
    });
    this.win.setBounds({
      x: snapped.x,
      y: snapped.y,
      width: current.width,
      height: current.height
    });
  }

  private applyDimensionsAndSavedPosition(targetState: OverlayState): void {
    const dims = STATE_DIMENSIONS[targetState];
    const currentBounds = this.win.getBounds();
    const display = this.getDisplayForPoint({
      x: currentBounds.x,
      y: currentBounds.y
    });
    const pos = this.positionStore.resolvePosition(
      display,
      dims,
      getDirection(this.locale)
    );
    this.win.setBounds({
      x: pos.x,
      y: pos.y,
      width: dims.width,
      height: dims.height
    });
  }

  public getSnapshot(): OverlaySnapshot {
    const baseProtection = resolveScreenShareProtection(
      this.platform,
      this.osMajorOrBuild,
      this.locale
    );

    return {
      state: this.state,
      locale: this.locale,
      dir: getDirection(this.locale),
      platform: this.platform,
      isRecording: this.isRecording,
      callElapsedSeconds: this.session.callElapsedSeconds,
      detectedApp: 'Zoom Workplace',
      ghostMode: this.ghostMode,
      opacity: this.ghostMode ? 0.55 : this.restingOpacity,
      focusable: this.focusable,
      ignoreMouseEvents: this.ignoreMouseEvents,
      forceConsentBanner: this.forceConsentBanner,
      screenShare: {
        ...baseProtection,
        ...(this.lastSelfTest ? { lastSelfTest: this.lastSelfTest } : {})
      },
      hotkeys: this.hotkeys,
      activeCard: this.session.activeCard,
      playbook: this.session.playbook,
      talkRatioRepPct: this.session.talkRatioRepPct,
      transcript: this.session.transcript,
      liveTranscription: this.liveTranscription,
      ...(this.getConnectionSnapshot ? { connection: this.getConnectionSnapshot() } : {}),
      cues: this.session.cues,
      askAiHistory: this.session.askAiHistory,
      wrapUp: this.session.wrapUp
    };
  }

  private emitSnapshot(): void {
    this.onSnapshotChanged?.(this.getSnapshot());
  }
}
