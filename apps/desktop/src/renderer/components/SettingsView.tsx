import React, { useState } from 'react';
import type { OverlaySnapshot } from '../../shared-types.js';
import { getOverlayBridge } from '../bridge.js';

interface Props {
  readonly snapshot: OverlaySnapshot;
}

export function SettingsView({ snapshot }: Props): React.JSX.Element {
  const bridge = getOverlayBridge();
  const [testing, setTesting] = useState(false);

  const handleRunSelfTest = async (): Promise<void> => {
    setTesting(true);
    try {
      await bridge.checkScreenShare();
    } finally {
      setTesting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* מצב הסתרה משיתוף מסך בכנות מלאה (כלל 10 ו-AC-5) */}
      <section className="surface-box" data-testid="screenshare-settings-box">
        <div style={{ fontWeight: 700 }}>הסתרה משיתוף מסך</div>
        <div className="muted-text">{snapshot.screenShare.userFacingStatus}</div>
        <button
          type="button"
          className="btn btn--primary"
          disabled={testing}
          onClick={() => {
            void handleRunSelfTest();
          }}
        >
          {testing ? 'בודק מקורות לכידה...' : 'בדוק אם אני נראה בשיתוף מסך'}
        </button>
        {snapshot.screenShare.lastSelfTest ? (
          <div className="muted-text" style={{ color: 'var(--text-primary)' }}>
            {snapshot.screenShare.lastSelfTest.summaryHe}
          </div>
        ) : null}
      </section>

      {/* שקיפות ו-i18n */}
      <section className="surface-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 700 }}>שפה וכיווניות (i18n)</span>
          <div className="toolbar-group">
            <button
              type="button"
              className={`btn ${snapshot.locale === 'he' ? 'btn--primary' : ''}`}
              onClick={() => {
                void bridge.sendCommand({ kind: 'locale:set', locale: 'he' });
              }}
            >
              עברית (RTL)
            </button>
            <button
              type="button"
              className={`btn ${snapshot.locale === 'en' ? 'btn--primary' : ''}`}
              onClick={() => {
                void bridge.sendCommand({ kind: 'locale:set', locale: 'en' });
              }}
            >
              English (LTR)
            </button>
          </div>
        </div>
      </section>

      {/* מילון מונחים לתמלול (Soniox context.terms / Deepgram keyterm) */}
      <section className="surface-box" data-testid="keyterms-settings-box">
        <div style={{ fontWeight: 700 }}>מילון מונחים לתמלול (Keyterms)</div>
        <div className="muted-text" style={{ fontSize: 11 }}>
          מונחי מוצר, מתחרים ומונחי תעשייה המועברים לספק ה-STT לשיפור דיוק בעברית/אנגלית:
        </div>
        <div style={{ fontSize: 12 }}>
          {(snapshot.liveTranscription?.keyterms ?? []).join(' · ') || 'ללא מונחים מוגדרים'}
        </div>
      </section>

      {/* דוח רישום קיצורי מקשים גלובליים והתנגשויות (סעיף 4.7, AC-6) */}
      <section className="surface-box">
        <div style={{ fontWeight: 700 }}>קיצורי מקשים גלובליים (לפי קוד מקש פיזי)</div>
        {snapshot.hotkeys.length === 0 ? (
          <div className="muted-text">מוכן לרישום בתהליך ה-Main של Electron</div>
        ) : (
          snapshot.hotkeys.map((hk) => (
            <div
              key={hk.action}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}
            >
              <span>{hk.action}</span>
              <span className="ltr-num muted-text">
                {hk.activeAccelerator ?? 'לא זמין'}
                {hk.usingFallback ? ' (חלופה אוטומטית)' : ''}
              </span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
