// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IpcCommand } from '@shicha/shared';
import type { OverlaySnapshot, ShichaOverlayBridge } from '../shared-types.js';
import { OverlayApp } from '../renderer/components/OverlayApp.js';

afterEach(() => {
  cleanup();
  delete window.shichaOverlay;
});

describe('OverlayApp React Renderer — RTL, כרטיס הצעה, הגדרות ופוקוס שדה Ask AI (AC-3, AC-5, AC-22)', () => {
  it('מרנדר ב-RTL בעברית, מפעיל פוקוס מקלדת רק ב-onFocus של Ask AI ומציג בדיקת שיתוף מסך כנה', async () => {
    const commandsSent: IpcCommand[] = [];
    const baseSnapshot: OverlaySnapshot = {
      state: 'S4_LIVE_EXPANDED',
      locale: 'he',
      dir: 'rtl',
      platform: 'win32',
      isRecording: true,
      callElapsedSeconds: 125,
      detectedApp: 'Zoom Workplace',
      ghostMode: false,
      opacity: 1,
      focusable: false,
      ignoreMouseEvents: true,
      forceConsentBanner: true,
      screenShare: {
        flagEnabled: true,
        guaranteeLevel: 'guaranteed',
        userFacingStatus: 'מוסתר משיתוף מסך: כן'
      },
      hotkeys: [
        {
          action: 'panicHideAndPause',
          primaryAccelerator: 'CommandOrControl+Shift+X',
          activeAccelerator: 'CommandOrControl+Shift+X',
          physicalScanCode: 0x2d,
          virtualKeyHex: 0x58,
          registered: true,
          hadConflict: false,
          usingFallback: false
        }
      ],
      activeCard: {
        output: {
          type: 'objection',
          title_he: 'התנגדות מחיר',
          text_he: 'זה מעל התקציב שלכם או מעל הערך?',
          rationale_he: 'בירור תקציב',
          sources: [{ doc_id: 'd1', title: 'מחירון 2026.pdf', page: 3 }],
          playbook_updates: [],
          confidence: 0.9,
          ungrounded_warning: false
        },
        remainingSeconds: 8,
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
          value: '12,000 ₪',
          recommendedQuestionHe: 'מה התקציב?'
        }
      ],
      talkRatioRepPct: 55,
      transcript: [
        {
          id: 't1',
          segmentId: 'seg_1',
          channel: 'customer',
          timeFormatted: '02:01',
          text: 'זה יקר לנו כרגע.',
          isFinal: true,
          traceId: 'tr_1'
        },
        {
          id: 't2',
          segmentId: 'seg_2',
          channel: 'rep',
          timeFormatted: '02:05',
          text: 'בוא נבדוק את מדרגת...',
          isFinal: false,
          traceId: 'tr_2'
        }
      ],
      liveTranscription: {
        mode: 'gateway-live',
        connected: true,
        sttProvider: 'soniox→deepgram',
        traceId: 'tr_live_abc',
        latencyP50Ms: 245,
        latencyP95Ms: 410,
        keyterms: ['שיחה', 'מאנדיי']
      },
      cues: [],
      askAiHistory: [],
      wrapUp: {
        summaryBulletsHe: ['סיכום'],
        actionItems: [],
        matchedCrmAccount: 'Monday ✓',
        crmSynced: false,
        scoreOutOf10: 8.5
      }
    };

    const checkScreenShareSpy = vi.fn(async () => ({
      checkedAtIso: new Date().toISOString(),
      exposedInWindowList: false,
      guaranteeLevel: 'guaranteed' as const,
      summaryHe: 'בדיקה עברה בהצלחה'
    }));

    const mockBridge: ShichaOverlayBridge = {
      sendCommand: async (cmd) => {
        commandsSent.push(cmd);
        return baseSnapshot;
      },
      checkScreenShare: checkScreenShareSpy,
      onSnapshot: () => () => {},
      onFocusAskAiInput: () => () => {}
    };

    window.shichaOverlay = mockBridge;
    render(<OverlayApp />);

    await waitFor(() => {
      expect(screen.getByTestId('state-s4-expanded')).toBeDefined();
    });

    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('he');
    expect(screen.getByTestId('live-suggestion-card').textContent).toContain(
      'מחירון 2026.pdf'
    );

    // בדיקת תמלול חי partial/final עם תיוג "אני"/"לקוח" וחביון p50
    const transcriptBox = screen.getByTestId('live-transcript-box');
    expect(transcriptBox.textContent).toContain('LIVE · soniox→deepgram · p50 245ms');
    expect(screen.getByTestId('transcript-final').textContent).toContain('לקוח');
    expect(screen.getByTestId('transcript-partial').textContent).toContain('אני');
    expect(screen.getByTestId('transcript-partial').textContent).toContain('(חלקי...)');

    // בדיקת AC-3: התמקדות בשדה Ask AI מבקשת focusable=true ויציאה משחררת ל-false
    const askInput = screen.getByTestId('ask-ai-input');
    fireEvent.focus(askInput);
    expect(commandsSent).toContainEqual({
      kind: 'window:set-focusable',
      focusable: true
    });

    fireEvent.blur(askInput);
    expect(commandsSent).toContainEqual({
      kind: 'window:set-focusable',
      focusable: false
    });

    // מעבר לטאב הגדרות ובדיקת שיתוף מסך (AC-5) ומילון מונחים
    fireEvent.click(screen.getByText('⚙'));
    expect(screen.getByTestId('screenshare-settings-box').textContent).toContain(
      'מוסתר משיתוף מסך: כן'
    );
    expect(screen.getByTestId('keyterms-settings-box').textContent).toContain('מאנדיי');
    fireEvent.click(screen.getByText('בדוק אם אני נראה בשיתוף מסך'));
    await waitFor(() => {
      expect(checkScreenShareSpy).toHaveBeenCalledTimes(1);
    });
  });
});
