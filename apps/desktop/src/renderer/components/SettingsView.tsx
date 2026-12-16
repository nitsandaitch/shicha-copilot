import React, { useState } from 'react';
import type { OverlaySnapshot } from '../../shared-types.js';
import { getOverlayBridge } from '../bridge.js';

interface Props {
  readonly snapshot: OverlaySnapshot;
}

export function SettingsView({ snapshot }: Props): React.JSX.Element {
  const bridge = getOverlayBridge();
  const [testing, setTesting] = useState(false);
  const [gatewayUrlInput, setGatewayUrlInput] = useState(
    snapshot.connection?.gatewayHttpUrl ?? 'http://127.0.0.1:4000'
  );
  const [dashboardUrlInput, setDashboardUrlInput] = useState(
    snapshot.connection?.dashboardUrl ?? 'http://127.0.0.1:3000'
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const handleRunSelfTest = async (): Promise<void> => {
    setTesting(true);
    try {
      await bridge.checkScreenShare();
    } finally {
      setTesting(false);
    }
  };

  const handleSaveServer = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const gw = gatewayUrlInput.trim();
    const dash = dashboardUrlInput.trim();
    if (!/^https?:\/\//i.test(gw)) {
      setSavedNotice('כתובת שרת חייבת להתחיל ב-http:// או https://');
      return;
    }
    await bridge.sendCommand({
      kind: 'server:set-config',
      gatewayHttpUrl: gw,
      ...(/^https?:\/\//i.test(dash) ? { dashboardUrl: dash } : {})
    });
    setSavedNotice('✓ הגדרות השרת נשמרו וייכנסו לתוקף בשיחה הבאה');
  };

  const setFocusable = (focusable: boolean): void => {
    void bridge.sendCommand({ kind: 'window:set-focusable', focusable });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* חיבור שרת Gateway ומרכז בקרה (מאפשר עבודה עצמאית ממתקין Windows .exe/.msi) */}
      <section className="surface-box" data-testid="server-settings-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 700 }}>שרת ומרכז בקרה</span>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              void bridge.sendCommand({ kind: 'control-center:open' });
            }}
          >
            פתח מרכז בקרה ומאגר ידע
          </button>
        </div>
        <form onSubmit={(e) => void handleSaveServer(e)} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            כתובת שרת AI (Gateway)
            <input
              type="url"
              dir="ltr"
              className="text-input"
              style={{ width: '100%', marginTop: 3 }}
              value={gatewayUrlInput}
              onFocus={() => setFocusable(true)}
              onBlur={() => setFocusable(false)}
              onChange={(e) => setGatewayUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:4000"
            />
          </label>
          <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            כתובת מרכז בקרה (Dashboard)
            <input
              type="url"
              dir="ltr"
              className="text-input"
              style={{ width: '100%', marginTop: 3 }}
              value={dashboardUrlInput}
              onFocus={() => setFocusable(true)}
              onBlur={() => setFocusable(false)}
              onChange={(e) => setDashboardUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:3000"
            />
          </label>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button type="submit" className="btn">
              שמור כתובות שרת
            </button>
            {savedNotice ? (
              <span className="muted-text" style={{ fontSize: 11 }}>
                {savedNotice}
              </span>
            ) : null}
          </div>
        </form>
      </section>

      {/* בחירת התקן שמע לקוח (מותאם במיוחד לאוזניות USB / VoiceCenter ב-Windows) */}
      <section className="surface-box" data-testid="audio-device-settings-box">
        <div style={{ fontWeight: 700 }}>התקן שמע לקוח (אוזניית מוקד / סופטפון)</div>
        <div className="muted-text" style={{ fontSize: 11 }}>
          במצב אוטומטי נלכדים במקביל גם רמקול ברירת המחדל וגם אוזניית התקשורת (Windows Communications / Jabra / VoiceCenter).
        </div>
        <select
          className="text-input"
          aria-label="התקן שמע לקוח"
          value={snapshot.connection?.selectedOutputDeviceId ?? ''}
          onFocus={() => setFocusable(true)}
          onBlur={() => setFocusable(false)}
          onChange={(e) => {
            void bridge.sendCommand({
              kind: 'audio:set-output-device',
              deviceId: e.target.value
            });
          }}
        >
          <option value="">אוטומטי (ברירת מחדל + אוזניית תקשורת Communications)</option>
          {(snapshot.connection?.outputDevices ?? []).map((dev) => (
            <option key={dev.id} value={dev.id}>
              {dev.name}
              {dev.isDefault ? ' (ברירת מחדל)' : ''}
            </option>
          ))}
        </select>
      </section>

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
