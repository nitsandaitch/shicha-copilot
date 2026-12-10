import React, { useEffect, useRef, useState } from 'react';
import type { OverlaySnapshot } from '../../shared-types.js';
import { getOverlayBridge } from '../bridge.js';
import { SettingsView } from './SettingsView.js';
import { SuggestionCardView } from './SuggestionCardView.js';

function formatElapsed(sec: number): string {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

type ExpandedTab = 'insights' | 'ask_ai' | 'cues' | 'settings';

export function OverlayApp(): React.JSX.Element {
  const bridge = getOverlayBridge();
  const [snapshot, setSnapshot] = useState<OverlaySnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<ExpandedTab>('insights');
  const [consentChecked, setConsentChecked] = useState(true);
  const [askInput, setAskInput] = useState('');
  const [cueWhen, setCueWhen] = useState('');
  const [cueThen, setCueThen] = useState('');
  const [onboardingStep, setOnboardingStep] = useState(1);
  const [showFullTranscript, setShowFullTranscript] = useState(false);

  const askInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0
  });

  useEffect(() => {
    void bridge.sendCommand({ kind: 'window:get-snapshot' }).then((snap) => {
      setSnapshot(snap);
    });

    const unsubSnap = bridge.onSnapshot((snap) => {
      setSnapshot(snap);
    });

    const unsubFocus = bridge.onFocusAskAiInput(() => {
      setActiveTab('ask_ai');
      setTimeout(() => {
        askInputRef.current?.focus();
      }, 20);
    });

    return () => {
      unsubSnap();
      unsubFocus();
    };
  }, [bridge]);

  useEffect(() => {
    if (!snapshot) {
      return;
    }
    document.documentElement.dir = snapshot.dir;
    document.documentElement.lang = snapshot.locale;
  }, [snapshot]);

  if (!snapshot) {
    return <div className="overlay-backdrop" />;
  }

  // ניהול גרירה חלק ללא גניבת פוקוס (D-008)
  const onDragPointerDown = (e: React.PointerEvent<HTMLElement>): void => {
    if ((e.target as HTMLElement).closest('button, input, select')) {
      return;
    }
    dragRef.current = { active: true, lastX: e.screenX, lastY: e.screenY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onDragPointerMove = (e: React.PointerEvent<HTMLElement>): void => {
    if (!dragRef.current.active) {
      return;
    }
    const dx = Math.round(e.screenX - dragRef.current.lastX);
    const dy = Math.round(e.screenY - dragRef.current.lastY);
    if (dx !== 0 || dy !== 0) {
      dragRef.current.lastX = e.screenX;
      dragRef.current.lastY = e.screenY;
      void bridge.sendCommand({ kind: 'window:move-by', deltaX: dx, deltaY: dy });
    }
  };

  const onDragPointerUp = (): void => {
    dragRef.current.active = false;
  };

  // העברת לחיצות עכבר באזורים שקופים והחזרת קליטה על המעטפת האינטראקטיבית (AC-4)
  const handleInteractiveEnter = (): void => {
    if (!snapshot.ghostMode) {
      void bridge.sendCommand({ kind: 'window:set-ignore-mouse', ignore: false, forward: true });
    }
  };

  const handleInteractiveLeave = (): void => {
    if (!snapshot.ghostMode) {
      void bridge.sendCommand({ kind: 'window:set-ignore-mouse', ignore: true, forward: true });
    }
  };

  // ניהול פוקוס מקלדת דינמי רק בעת כתיבה בשדה טקסט (AC-3)
  const enableKeyboardFocus = (): void => {
    void bridge.sendCommand({ kind: 'window:set-focusable', focusable: true });
  };

  const releaseKeyboardFocus = (): void => {
    void bridge.sendCommand({ kind: 'window:set-focusable', focusable: false });
  };

  const handleAskSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    const trimmed = askInput.trim();
    if (!trimmed) {
      return;
    }
    setAskInput('');
    setActiveTab('ask_ai');
    void bridge.sendCommand({
      kind: 'ai:ask',
      question: trimmed,
      mode: 'context',
      limitToCurrentCall: true
    });
  };

  const shellGhostClass = snapshot.ghostMode ? 'overlay-shell--ghost' : '';

  // S1: Collapsed Toolbar (280x44 pill)
  if (snapshot.state === 'S1_COLLAPSED') {
    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell overlay-shell--pill ${shellGhostClass}`}
          data-testid="state-s1-collapsed"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
        >
          <div className="toolbar-group">
            <span className={snapshot.isRecording ? 'rec-dot' : 'rec-dot rec-dot--idle'} />
            <strong>«שיחה»</strong>
            <span className="ltr-num muted-text">
              {formatElapsed(snapshot.callElapsedSeconds)}
            </span>
          </div>
          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                void bridge.sendCommand({ kind: 'window:set-state', state: 'S2_DETECTED' });
              }}
            >
              ▶ התחל
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setActiveTab('ask_ai');
                void bridge.sendCommand({ kind: 'window:set-state', state: 'S4_LIVE_EXPANDED' });
              }}
            >
              AI
            </button>
          </div>
        </div>
      </div>
    );
  }

  // S2: Detected Call Prompt + Consent Check
  if (snapshot.state === 'S2_DETECTED') {
    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell ${shellGhostClass}`}
          data-testid="state-s2-detected"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
        >
          <header
            className="toolbar-header"
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerUp}
          >
            <div className="toolbar-group">
              <span className="rec-dot" />
              <strong>זוהתה שיחה ב-{snapshot.detectedApp}</strong>
            </div>
          </header>
          <div className="panel-body">
            {snapshot.forceConsentBanner ? (
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                />
                <span>אישור מדיניות ארגון: הלקוח יודע/הושמעה הודעת תמלול AI בתחילת השיחה.</span>
              </label>
            ) : null}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void bridge.sendCommand({ kind: 'window:set-state', state: 'S1_COLLAPSED' });
                }}
              >
                לא עכשיו
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={snapshot.forceConsentBanner && !consentChecked}
                onClick={() => {
                  void bridge.sendCommand({
                    kind: 'session:start',
                    consentConfirmed: consentChecked
                  });
                }}
              >
                התחל האזנה
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // S3: Live Compact (Toolbar + Single Suggestion Card)
  if (snapshot.state === 'S3_LIVE_COMPACT') {
    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell ${shellGhostClass}`}
          data-testid="state-s3-compact"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
        >
          <header
            className="toolbar-header"
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerUp}
          >
            <div className="toolbar-group">
              <span className="rec-dot" />
              <span className="ltr-num">{formatElapsed(snapshot.callElapsedSeconds)}</span>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void bridge.sendCommand({ kind: 'session:pause' });
                }}
              >
                ⏸
              </button>
            </div>
            <div className="toolbar-group">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void bridge.sendCommand({ kind: 'window:set-state', state: 'S4_LIVE_EXPANDED' });
                }}
              >
                הרחב ▾
              </button>
            </div>
          </header>
          <div className="panel-body">
            {snapshot.activeCard ? (
              <SuggestionCardView card={snapshot.activeCard} />
            ) : (
              <div className="muted-text">מאזין לשיחה — הצעה תופיע אוטומטית ברגע הרלוונטי...</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // S5: Paused
  if (snapshot.state === 'S5_PAUSED') {
    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell ${shellGhostClass}`}
          data-testid="state-s5-paused"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
        >
          <header
            className="toolbar-header"
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerUp}
          >
            <div className="toolbar-group">
              <span className="rec-dot rec-dot--paused" />
              <strong>האזנה מושהית</strong>
              <span className="ltr-num muted-text">
                {formatElapsed(snapshot.callElapsedSeconds)}
              </span>
            </div>
          </header>
          <div className="panel-body">
            <div className="muted-text">לכידת השמע מושהית. ניתן לחדש או לעבור לסיכום שיחה.</div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void bridge.sendCommand({ kind: 'session:stop' });
                }}
              >
                סיכום שיחה
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  void bridge.sendCommand({ kind: 'session:resume' });
                }}
              >
                ▶ חדש האזנה
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // S6: Wrap-up (Post-call — AC-19 & AC-20)
  if (snapshot.state === 'S6_WRAP_UP') {
    const postCall = snapshot.wrapUp.postCall;
    const feedback = postCall?.feedback;
    const scoreLabel =
      feedback && !feedback.eligible
        ? 'ללא ציון (< 10 קטעים)'
        : `ציון ${snapshot.wrapUp.scoreOutOf10}/10`;

    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell ${shellGhostClass}`}
          data-testid="state-s6-wrapup"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
        >
          <header
            className="toolbar-header"
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerUp}
          >
            <div>
              <strong>סיכום שיחה · {scoreLabel}</strong>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void bridge.sendCommand({ kind: 'window:set-state', state: 'S1_COLLAPSED' });
              }}
            >
              סיום
            </button>
          </header>
          <div className="panel-body">
            <section className="surface-box">
              <strong>עיקרי השיחה:</strong>
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                {snapshot.wrapUp.summaryBulletsHe.map((b, idx) => (
                  <li key={idx} style={{ marginBlockEnd: 4 }}>
                    {b}
                  </li>
                ))}
              </ul>
            </section>
            <section className="surface-box">
              <strong>משימות להמשך:</strong>
              {snapshot.wrapUp.actionItems.map((item) => (
                <div key={item.id} className="muted-text">
                  • {item.titleHe} ({item.owner}
                  {item.priority ? ` · עדיפות: ${item.priority}` : ''})
                </div>
              ))}
            </section>
            {feedback ? (
              <section className="surface-box" data-testid="wrapup-feedback-box">
                <strong>משוב שיחה (5 קטגוריות):</strong>
                {!feedback.eligible ? (
                  <div className="muted-text" style={{ fontSize: 12 }}>
                    {feedback.ineligibleReasonHe}
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'grid', gap: 4, fontSize: 12 }}>
                      {feedback.categories.map((cat) => (
                        <div key={cat.key} style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>{cat.labelHe}</span>
                          <strong className="ltr-num">{cat.score}/10</strong>
                        </div>
                      ))}
                    </div>
                    {feedback.coachingMoment ? (
                      <div style={{ marginBlockStart: 6, fontSize: 12 }}>
                        <div className="muted-text">ציטוט: &quot;{feedback.coachingMoment.quoteHe}&quot;</div>
                        <div>חלופה: {feedback.coachingMoment.betterAlternativeHe}</div>
                        <button
                          type="button"
                          className="btn"
                          style={{ marginBlockStart: 6 }}
                          onClick={() => {
                            const cue = feedback.coachingMoment!.suggestedCue;
                            void bridge.sendCommand({
                              kind: 'cue:add',
                              tag: cue.tag,
                              when: cue.when,
                              thenSay: cue.thenSay
                            });
                          }}
                        >
                          הפוך משוב ל-Cue
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </section>
            ) : null}
            {postCall?.followUpDrafts ? (
              <section className="surface-box" data-testid="wrapup-drafts-box">
                <strong>טיוטות המשך (מייל / WhatsApp):</strong>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBlockStart: 6 }}>
                  {postCall.followUpDrafts.email.map((draft) => (
                    <button
                      key={`em_${draft.tone}`}
                      type="button"
                      className="btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(`${draft.subjectHe}\n\n${draft.bodyHe}`);
                      }}
                    >
                      העתק מייל ({draft.toneLabelHe})
                    </button>
                  ))}
                  {postCall.followUpDrafts.whatsapp.map((draft) => (
                    <button
                      key={`wa_${draft.tone}`}
                      type="button"
                      className="btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(draft.bodyHe);
                      }}
                    >
                      העתק WhatsApp ({draft.toneLabelHe})
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            <section className="surface-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>{snapshot.wrapUp.matchedCrmAccount}</span>
                <span className="card-badge">מוכן לסנכרון</span>
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  // S7: Error / Degraded
  if (snapshot.state === 'S7_ERROR_DEGRADED') {
    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell ${shellGhostClass}`}
          data-testid="state-s7-error"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
        >
          <header className="toolbar-header">
            <strong style={{ color: 'var(--status-danger)' }}>שגיאת התקן שמע</strong>
          </header>
          <div className="panel-body">
            <div className="muted-text">
              לא מזוהה שמע מערוץ הלקוח. ודא שהתקן התקשורת תואם להתקן הפלט הפעיל.
            </div>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                void bridge.sendCommand({ kind: 'window:set-state', state: 'S4_LIVE_EXPANDED' });
              }}
            >
              תקן וחזור לשיחה
            </button>
          </div>
        </div>
      </div>
    );
  }

  // S8: Onboarding Wizard (4 steps)
  if (snapshot.state === 'S8_ONBOARDING') {
    return (
      <div className="overlay-backdrop">
        <div
          className={`overlay-shell ${shellGhostClass}`}
          data-testid="state-s8-onboarding"
          onPointerEnter={handleInteractiveEnter}
          onPointerLeave={handleInteractiveLeave}
        >
          <header className="toolbar-header">
            <strong>אונבורדינג מהיר (שלב {onboardingStep}/4)</strong>
          </header>
          <div className="panel-body">
            {onboardingStep === 1 && <p>1. התחברות ארגונית מאובטחת (SSO)</p>}
            {onboardingStep === 2 && <p>2. הרשאות מיקרופון ושמע מערכת (ללא דרייברים)</p>}
            {onboardingStep === 3 && <p>3. בדיקת הפרדת ערוצים: שמע מערכת = "לקוח", מיקרופון = "אני"</p>}
            {onboardingStep === 4 && <p>4. שפת ברירת מחדל: עברית + מונחים באנגלית · פלייבוק BANT</p>}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <button
                type="button"
                className="btn"
                disabled={onboardingStep === 1}
                onClick={() => setOnboardingStep((s) => Math.max(1, s - 1))}
              >
                הקודם
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  if (onboardingStep < 4) {
                    setOnboardingStep((s) => s + 1);
                  } else {
                    void bridge.sendCommand({ kind: 'window:set-state', state: 'S4_LIVE_EXPANDED' });
                  }
                }}
              >
                {onboardingStep < 4 ? 'הבא' : 'סיום והפעלה'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Default S4: Live Expanded — תצוגה נקייה וממוקדת בניתוח מהיר ותשובה ממסמכי החברה
  const overTalking = snapshot.talkRatioRepPct > 65;
  const latestCustomerLine = [...snapshot.transcript]
    .reverse()
    .find((line) => line.channel === 'customer')?.text;
  const visibleTranscript = showFullTranscript
    ? snapshot.transcript.slice(-6)
    : snapshot.transcript.slice(-2);

  return (
    <div className="overlay-backdrop">
      <div
        className={`overlay-shell ${shellGhostClass}`}
        data-testid="state-s4-expanded"
        onPointerEnter={handleInteractiveEnter}
        onPointerLeave={handleInteractiveLeave}
      >
        {/* סרגל עליון נקי ומינימלי */}
        <header
          className="toolbar-header"
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
        >
          <div className="toolbar-group">
            <span className={snapshot.isRecording ? 'rec-dot' : 'rec-dot rec-dot--idle'} />
            <span className="ltr-num" style={{ fontSize: 12.5, fontWeight: 600 }}>
              {formatElapsed(snapshot.callElapsedSeconds)}
            </span>
            <span
              className={`ratio-pill ${overTalking ? 'ratio-pill--warn' : ''}`}
              title={`יחס דיבור: אני ${snapshot.talkRatioRepPct}% · לקוח ${100 - snapshot.talkRatioRepPct}%`}
            >
              אני {snapshot.talkRatioRepPct}%
            </span>
            {!snapshot.liveTranscription?.connected ? (
              <button
                type="button"
                className="btn btn--subtle"
                title="קדם תור שיחה לדוגמה"
                onClick={() => {
                  void bridge.sendCommand({ kind: 'session:simulate-turn' });
                }}
              >
                +תור
              </button>
            ) : null}
          </div>

          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn--subtle"
              title="השהה"
              onClick={() => {
                void bridge.sendCommand({ kind: 'session:pause' });
              }}
            >
              ⏸
            </button>
            <button
              type="button"
              className="btn btn--subtle"
              title="תצוגה קומפקטית"
              onClick={() => {
                void bridge.sendCommand({ kind: 'window:set-state', state: 'S3_LIVE_COMPACT' });
              }}
            >
              קומפקטי
            </button>
            <button
              type="button"
              className="btn btn--subtle"
              title="כווץ לסרגל"
              onClick={() => {
                void bridge.sendCommand({ kind: 'window:set-state', state: 'S1_COLLAPSED' });
              }}
            >
              _
            </button>
            <button
              type="button"
              className="btn btn--danger"
              title="Panic — הסתר מיד והשהה (Ctrl+Shift+X)"
              onClick={() => {
                void bridge.sendCommand({ kind: 'window:panic' });
              }}
            >
              ✕
            </button>
          </div>
        </header>

        {/* טאבים נקיים */}
        <nav className="tabs-bar" aria-label="טאבים של החלון הצף">
          <div className="toolbar-group">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'insights' ? 'tab-btn--active' : ''}`}
              onClick={() => setActiveTab('insights')}
            >
              ניתוח מהיר
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'ask_ai' ? 'tab-btn--active' : ''}`}
              onClick={() => setActiveTab('ask_ai')}
            >
              שאל AI
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'cues' ? 'tab-btn--active' : ''}`}
              onClick={() => setActiveTab('cues')}
            >
              שליפים ({snapshot.cues.length})
            </button>
          </div>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'settings' ? 'tab-btn--active' : ''}`}
            onClick={() => setActiveTab('settings')}
            aria-label="הגדרות"
          >
            ⚙
          </button>
        </nav>

        {/* גוף החלון */}
        <div className="panel-body">
          {activeTab === 'insights' && (
            <>
              {/* מרכז המסך: ניתוח מהיר + תשובה מוכנה ממסמכי החברה */}
              {snapshot.activeCard ? (
                <SuggestionCardView
                  card={snapshot.activeCard}
                  customerContextHe={latestCustomerLine}
                />
              ) : (
                <section className="surface-box" style={{ padding: 16, gap: 6 }}>
                  <strong style={{ fontSize: 14 }}>מאזין ללקוח...</strong>
                  <div className="muted-text" style={{ lineHeight: 1.55 }}>
                    ברגע שתעלה התנגדות או שאלה על המוצר, תופיע כאן תשובה מוכנה ומבוססת על מסמכי החברה.
                  </div>
                </section>
              )}

              {/* שורת BANT קומפקטית — ללא עומס טקסט (מעבר עכבר מציג שאלה מומלצת) */}
              <section className="bant-strip" aria-label="כיסוי פלייבוק BANT">
                {snapshot.playbook.map((field) => (
                  <span
                    key={field.key}
                    className={`bant-pill ${field.filled ? 'bant-pill--filled' : ''}`}
                    title={
                      field.filled
                        ? `${field.labelHe}: ${field.value}`
                        : `שאלה מומלצת: ${field.recommendedQuestionHe}`
                    }
                  >
                    <span>{field.filled ? '✓' : '○'}</span>
                    <span>{field.labelHe.split(' ')[0]}</span>
                  </span>
                ))}
              </section>

              {/* תמלול חי שקט ונקי (2 שורות אחרונות כברירת מחדל + הרחבה לפי צורך) */}
              <section className="transcript-quiet" data-testid="live-transcript-box">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6
                  }}
                >
                  <span className="muted-text" style={{ fontSize: 11.5, fontWeight: 600 }}>
                    תמלול חי
                  </span>
                  <div className="toolbar-group">
                    <span
                      className="ltr-num muted-text"
                      style={{ fontSize: 10.5 }}
                      title={snapshot.liveTranscription?.traceId ?? 'mock-session'}
                    >
                      {snapshot.liveTranscription?.connected
                        ? `LIVE · ${snapshot.liveTranscription.sttProvider}`
                        : snapshot.liveTranscription?.sttProvider ?? 'mock-offline'}
                      {snapshot.liveTranscription?.latencyP50Ms !== null &&
                      snapshot.liveTranscription?.latencyP50Ms !== undefined
                        ? ` · p50 ${Math.round(snapshot.liveTranscription.latencyP50Ms)}ms`
                        : ''}
                    </span>
                    {snapshot.transcript.length > 2 ? (
                      <button
                        type="button"
                        className="btn btn--subtle"
                        style={{ fontSize: 11, paddingBlock: 1, paddingInline: 5 }}
                        onClick={() => setShowFullTranscript((v) => !v)}
                      >
                        {showFullTranscript ? 'צמצם' : 'הרחב'}
                      </button>
                    ) : null}
                  </div>
                </div>
                {snapshot.liveTranscription?.lastNoticeHe ? (
                  <div
                    role="status"
                    style={{ fontSize: 11, color: 'var(--status-warning)' }}
                  >
                    {snapshot.liveTranscription.lastNoticeHe}
                  </div>
                ) : null}
                {visibleTranscript.length === 0 ? (
                  <div className="muted-text" style={{ fontSize: 11.5 }}>
                    ממתין לדיבור...
                  </div>
                ) : (
                  visibleTranscript.map((line) => (
                    <div
                      key={line.id}
                      className="transcript-line"
                      data-testid={line.isFinal ? 'transcript-final' : 'transcript-partial'}
                      style={{
                        opacity: line.isFinal ? 0.95 : 0.72,
                        fontStyle: line.isFinal ? 'normal' : 'italic'
                      }}
                      title="לחיצה להעתקה"
                      onClick={() => {
                        void navigator.clipboard?.writeText(line.text);
                      }}
                    >
                      <strong
                        style={{
                          color:
                            line.channel === 'customer'
                              ? 'var(--accent-primary)'
                              : 'var(--status-success)'
                        }}
                      >
                        {line.channel === 'customer' ? 'לקוח' : 'אני'}
                      </strong>
                      {!line.isFinal ? (
                        <span className="muted-text" style={{ fontSize: 10 }}>
                          {' '}
                          (חלקי...)
                        </span>
                      ) : null}
                      : {line.text}
                    </div>
                  ))
                )}
              </section>
            </>
          )}

          {activeTab === 'ask_ai' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="toolbar-group" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void bridge.sendCommand({
                      kind: 'ai:ask',
                      question: 'איך לענות להתנגדות המחיר עכשיו?',
                      mode: 'context',
                      limitToCurrentCall: true
                    });
                  }}
                >
                  איך אני עונה?
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void bridge.sendCommand({
                      kind: 'ai:ask',
                      question: 'מה לגבי התחייבות לפיצוי SLA?',
                      mode: 'context',
                      limitToCurrentCall: true
                    });
                  }}
                >
                  בדיקת SLA (Guardrail)
                </button>
              </div>
              {snapshot.askAiHistory.map((entry) => (
                <div key={entry.id} className="surface-box">
                  <div className="muted-text">שאלה: {entry.question}</div>
                  <div style={{ fontWeight: 600 }}>{entry.answerHe}</div>
                  <div className="muted-text">
                    מקור: {entry.sourceTitle} · <span className="ltr-num">{entry.latencyMs}ms</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'cues' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {snapshot.cues.map((cue) => (
                <div key={cue.id} className="surface-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="card-badge">
                      {cue.tag} · {cue.scope}
                    </span>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setActiveTab('insights');
                        void bridge.sendCommand({ kind: 'cue:trigger', cueId: cue.id });
                      }}
                    >
                      הקפץ לשיחה
                    </button>
                  </div>
                  <div className="muted-text">כאשר: {cue.when}</div>
                  <div>״{cue.thenSay}״</div>
                </div>
              ))}

              <div className="surface-box">
                <strong>+ הוסף שליף אישי</strong>
                <input
                  type="text"
                  className="text-input"
                  placeholder="כאשר הלקוח אומר..."
                  value={cueWhen}
                  onFocus={enableKeyboardFocus}
                  onBlur={releaseKeyboardFocus}
                  onChange={(e) => setCueWhen(e.target.value)}
                />
                <input
                  type="text"
                  className="text-input"
                  placeholder="אז אמור..."
                  value={cueThen}
                  onFocus={enableKeyboardFocus}
                  onBlur={releaseKeyboardFocus}
                  onChange={(e) => setCueThen(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    if (!cueWhen.trim() || !cueThen.trim()) {
                      return;
                    }
                    void bridge.sendCommand({
                      kind: 'cue:add',
                      tag: 'אישי',
                      when: cueWhen.trim(),
                      thenSay: cueThen.trim()
                    });
                    setCueWhen('');
                    setCueThen('');
                  }}
                >
                  שמור Cue
                </button>
              </div>
            </div>
          )}

          {activeTab === 'settings' && <SettingsView snapshot={snapshot} />}
        </div>

        {/* Ask AI Footer Input — requests keyboard focus ONLY while focused (AC-3) */}
        <form
          onSubmit={handleAskSubmit}
          style={{
            display: 'flex',
            gap: 6,
            padding: 8,
            background: 'var(--bg-surface)',
            borderBlockStart: '1px solid var(--border-subtle)'
          }}
        >
          <input
            ref={askInputRef}
            type="text"
            className="text-input"
            data-testid="ask-ai-input"
            placeholder="שאל על מסמכי החברה..."
            value={askInput}
            onFocus={enableKeyboardFocus}
            onBlur={releaseKeyboardFocus}
            onChange={(e) => setAskInput(e.target.value)}
          />
          <button type="submit" className="btn btn--primary">
            שאל
          </button>
        </form>
      </div>
    </div>
  );
}
