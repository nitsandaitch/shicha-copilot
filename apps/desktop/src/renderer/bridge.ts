import type { IpcCommand } from '@shicha/shared';
import type {
  OverlaySnapshot,
  ScreenShareSelfTestResult,
  ShichaOverlayBridge
} from '../shared-types.js';

declare global {
  interface Window {
    shichaOverlay?: ShichaOverlayBridge;
  }
}

/** גשר Fallback לבדיקות JSDOM / הרצת פיתוח בדפדפן ללא תהליך Electron Main */
function createInMemoryDevBridge(): ShichaOverlayBridge {
  let snapshot: OverlaySnapshot = {
    state: 'S4_LIVE_EXPANDED',
    locale: 'he',
    dir: 'rtl',
    platform: 'win32',
    isRecording: true,
    callElapsedSeconds: 215,
    detectedApp: 'Zoom Workplace',
    ghostMode: false,
    opacity: 1,
    focusable: false,
    ignoreMouseEvents: false,
    forceConsentBanner: true,
    screenShare: {
      flagEnabled: true,
      guaranteeLevel: 'guaranteed',
      userFacingStatus: 'מוסתר משיתוף מסך: כן'
    },
    hotkeys: [],
    activeCard: {
      output: {
        type: 'objection',
        title_he: 'התנגדות מחיר',
        text_he: 'זה מעל התקציב שהגדרתם לרבעון, או מעל הערך שאתם רואים בפתרון?',
        rationale_he: 'בירור תקציב מול ערך',
        sources: [{ doc_id: 'd1', title: 'מחירון 2026.pdf', page: 3 }],
        playbook_updates: [],
        confidence: 0.92,
        ungrounded_warning: false
      },
      remainingSeconds: 9,
      pinned: false,
      hoverFrozen: false,
      userVote: null
    },
    playbook: [
      {
        key: 'budget',
        labelHe: 'תקציב (Budget)',
        labelEn: 'Budget',
        filled: true,
        value: '~12,000 ₪',
        recommendedQuestionHe: 'מה התקציב?'
      },
      {
        key: 'authority',
        labelHe: 'סמכות (Authority)',
        labelEn: 'Authority',
        filled: false,
        value: '',
        recommendedQuestionHe: 'מי עוד מאשר את ההתקנה?'
      }
    ],
    talkRatioRepPct: 58,
    transcript: [
      {
        id: 't1',
        channel: 'customer',
        timeFormatted: '03:12',
        text: 'זה קצת יקר לנו בתקציב הנוכחי.',
        isFinal: true
      }
    ],
    cues: [
      {
        id: 'cue_1',
        tag: 'מחיר',
        scope: 'צוותי',
        when: 'התנגדות מחיר במוקד',
        thenSay: 'במסלול Team העלות יורדת ל-149 ₪ למושב ויש פיילוט ל-30 יום.'
      }
    ],
    askAiHistory: [],
    wrapUp: {
      summaryBulletsHe: ['סיכום שיחה לדוגמה'],
      actionItems: [{ id: 'a1', titleHe: 'שליחת הצעה בוואטסאפ', owner: 'נועה', done: false }],
      matchedCrmAccount: 'Monday.com ✓ אקמי בע״מ',
      crmSynced: false,
      scoreOutOf10: 8.2
    }
  };

  const listeners = new Set<(snap: OverlaySnapshot) => void>();

  return {
    async sendCommand(cmd: IpcCommand): Promise<OverlaySnapshot> {
      if (cmd.kind === 'window:set-state') {
        snapshot = { ...snapshot, state: cmd.state };
      } else if (cmd.kind === 'locale:set') {
        snapshot = {
          ...snapshot,
          locale: cmd.locale,
          dir: cmd.locale === 'he' ? 'rtl' : 'ltr'
        };
      } else if (cmd.kind === 'window:set-focusable') {
        snapshot = { ...snapshot, focusable: cmd.focusable };
      } else if (cmd.kind === 'card:toggle-pin' && snapshot.activeCard) {
        snapshot = {
          ...snapshot,
          activeCard: { ...snapshot.activeCard, pinned: !snapshot.activeCard.pinned }
        };
      }
      for (const fn of listeners) {
        fn(snapshot);
      }
      return snapshot;
    },
    async checkScreenShare(): Promise<ScreenShareSelfTestResult> {
      const res: ScreenShareSelfTestResult = {
        checkedAtIso: new Date().toISOString(),
        exposedInWindowList: false,
        guaranteeLevel: 'guaranteed',
        summaryHe: 'בדיקה עברה: החלון אינו מופיע במקורות הלכידה.'
      };
      snapshot = {
        ...snapshot,
        screenShare: { ...snapshot.screenShare, lastSelfTest: res }
      };
      for (const fn of listeners) {
        fn(snapshot);
      }
      return res;
    },
    onSnapshot(listener: (snap: OverlaySnapshot) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onFocusAskAiInput(): () => void {
      return () => {};
    }
  };
}

let fallbackBridge: ShichaOverlayBridge | null = null;

export function getOverlayBridge(): ShichaOverlayBridge {
  if (typeof window !== 'undefined' && window.shichaOverlay) {
    return window.shichaOverlay;
  }
  if (!fallbackBridge) {
    fallbackBridge = createInMemoryDevBridge();
  }
  return fallbackBridge;
}
