'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BRAND_CONFIG,
  type AnalyticsSummary,
  type AuditAction,
  type AuditLogEntry,
  type CalendarEventSummary,
  type CrmSyncAttempt,
  type CrmTargetProvider,
  type OrgCue,
  type OrgUser,
  type PlaybookTemplate,
  type PostCallWrapUpResult,
  type PrivacySettings,
  type UserRole,
  type WebhookDelivery,
  type WebhookSubscription
} from '@shicha/shared';
import { createDemoDashboardApi, type DashboardApiPort } from '../api/dashboardApi.js';
import { RagPlayground } from './RagPlayground.js';

export type DashboardTab =
  | 'calls'
  | 'knowledge'
  | 'cues'
  | 'playbooks'
  | 'analytics'
  | 'team'
  | 'integrations'
  | 'privacy';

export interface DashboardAppProps {
  readonly api?: DashboardApiPort;
  readonly orgNameHe?: string;
  readonly initialTab?: DashboardTab;
}

const TABS: readonly { readonly id: DashboardTab; readonly labelHe: string }[] = [
  { id: 'calls', labelHe: 'שיחות' },
  { id: 'knowledge', labelHe: 'מאגר ידע' },
  { id: 'cues', labelHe: 'שליפים (Cues)' },
  { id: 'playbooks', labelHe: 'פלייבוקים' },
  { id: 'analytics', labelHe: 'אנליטיקה' },
  { id: 'team', labelHe: 'צוות ו-RBAC' },
  { id: 'integrations', labelHe: 'אינטגרציות ו-Webhooks' },
  { id: 'privacy', labelHe: 'פרטיות ו-Audit Log' }
];

const cardStyle: React.CSSProperties = {
  background: 'var(--surface, #ffffff)',
  border: '1px solid var(--border, #e2e8f0)',
  borderRadius: 12,
  padding: 16
};

const inputStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid #cbd5e1',
  background: '#ffffff'
};

const primaryBtnStyle: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 8,
  border: 'none',
  background: '#2563eb',
  color: '#ffffff',
  fontWeight: 600
};

const secondaryBtnStyle: React.CSSProperties = {
  padding: '7px 12px',
  borderRadius: 8,
  border: '1px solid #cbd5e1',
  background: '#ffffff',
  color: '#0f172a',
  fontWeight: 500
};

/**
 * הדשבורד הארגוני של «שיחה» — עברית מלאה ו-RTL (שלב 7, AC-21, AC-22, AC-28, AC-29).
 */
export function DashboardApp({
  api: providedApi,
  orgNameHe = 'ארגון הדגמה',
  initialTab = 'calls'
}: DashboardAppProps): React.JSX.Element {
  const api = useMemo(() => providedApi ?? createDemoDashboardApi(), [providedApi]);
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab);
  const [statusHe, setStatusHe] = useState<string | null>(null);
  const [errorHe, setErrorHe] = useState<string | null>(null);

  // שיחות ו-CRM
  const [conversations, setConversations] = useState<PostCallWrapUpResult[]>([]);
  const [crmAttempts, setCrmAttempts] = useState<CrmSyncAttempt[]>([]);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [callSearch, setCallSearch] = useState('');
  const [crmProvider, setCrmProvider] = useState<CrmTargetProvider>('hubspot');
  const [crmAccountName, setCrmAccountName] = useState('אלפא טכנולוגיות');
  const [exportedJson, setExportedJson] = useState<string | null>(null);

  // שליפים
  const [cues, setCues] = useState<OrgCue[]>([]);
  const [cueTag, setCueTag] = useState('');
  const [cueWhen, setCueWhen] = useState('');
  const [cueThenSay, setCueThenSay] = useState('');

  // פלייבוקים
  const [playbooks, setPlaybooks] = useState<PlaybookTemplate[]>([]);
  const [pbName, setPbName] = useState('');
  const [pbDesc, setPbDesc] = useState('');

  // אנליטיקה
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);

  // צוות ו-RBAC
  const [users, setUsers] = useState<OrgUser[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('rep');

  // אינטגרציות ויומן
  const [webhooks, setWebhooks] = useState<WebhookSubscription[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whSecret, setWhSecret] = useState('shicha_demo_webhook_secret_2026');
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventSummary[]>([]);
  const [calendarProviderName, setCalendarProviderName] = useState('');

  // פרטיות ו-Audit Log
  const [privacy, setPrivacy] = useState<PrivacySettings | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditFilter, setAuditFilter] = useState<AuditAction | ''>('');

  const loadTabData = useCallback(
    async (tab: DashboardTab) => {
      setErrorHe(null);
      try {
        if (tab === 'calls') {
          const data = await api.listConversations();
          setConversations(data.conversations);
          setCrmAttempts(data.crmAttempts);
          setSelectedCallId((prev) => prev ?? data.conversations[0]?.callId ?? null);
        } else if (tab === 'cues') {
          setCues(await api.listCues());
        } else if (tab === 'playbooks') {
          setPlaybooks(await api.listPlaybooks());
        } else if (tab === 'analytics') {
          setAnalytics(await api.getAnalytics());
        } else if (tab === 'team') {
          setUsers(await api.listUsers());
        } else if (tab === 'integrations') {
          const [whRes, calRes] = await Promise.all([
            api.listWebhooks().catch(() => ({ webhooks: [], deliveries: [] })),
            api.listUpcomingCalendar().catch(() => ({ provider: 'unavailable', events: [] }))
          ]);
          setWebhooks(whRes.webhooks);
          setDeliveries(whRes.deliveries);
          setCalendarEvents(calRes.events);
          setCalendarProviderName(calRes.provider);
        } else if (tab === 'privacy') {
          const [priv, logs] = await Promise.all([
            api.getPrivacySettings(),
            api.listAuditLogs(auditFilter || undefined).catch(() => [])
          ]);
          setPrivacy(priv);
          setAuditLogs(logs);
        }
      } catch (err) {
        setErrorHe(err instanceof Error ? err.message : 'שגיאה בטעינת הנתונים');
      }
    },
    [api, auditFilter]
  );

  useEffect(() => {
    void loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  const filteredConversations = useMemo(() => {
    const q = callSearch.trim().toLowerCase();
    if (!q) {
      return conversations;
    }
    return conversations.filter(
      (c) =>
        c.callId.toLowerCase().includes(q) ||
        c.summaryBulletsHe.some((p) => p.toLowerCase().includes(q)) ||
        c.keyPoints.topicsHe.some((p) => p.toLowerCase().includes(q))
    );
  }, [conversations, callSearch]);

  const selectedCall = useMemo(
    () => conversations.find((c) => c.callId === selectedCallId) ?? filteredConversations[0] ?? null,
    [conversations, filteredConversations, selectedCallId]
  );

  const handleSyncCrm = async (callId: string, providerOverride?: CrmTargetProvider) => {
    setErrorHe(null);
    setStatusHe(null);
    const provider = providerOverride ?? crmProvider;
    try {
      const attempt = await api.syncCallToCrm(callId, {
        provider,
        externalAccountName: crmAccountName.trim() || 'לקוח כללי'
      });
      setCrmAttempts((prev) => [attempt, ...prev]);
      setStatusHe(`השיחה ${callId} סונכרנה בהצלחה ל-${provider}`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'כשל בסנכרון CRM — ניתן לנסות שוב');
    }
  };

  const handleDeleteCall = async (callId: string) => {
    setErrorHe(null);
    setStatusHe(null);
    try {
      await api.deleteConversation(callId);
      setConversations((prev) => prev.filter((c) => c.callId !== callId));
      setCrmAttempts((prev) => prev.filter((a) => a.callId !== callId));
      setExportedJson(null);
      setStatusHe(`השיחה ${callId} נמחקה מיידית ותועדה ב-Audit Log (AC-28)`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה במחיקת שיחה');
    }
  };

  const handleExportCall = async (callId: string) => {
    setErrorHe(null);
    try {
      const bundle = await api.exportConversation(callId);
      setExportedJson(JSON.stringify(bundle, null, 2));
      setStatusHe(`ייצוא DSAR הושלם עבור ${callId} ותועד ב-Audit Log`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בייצוא DSAR');
    }
  };

  const handleCreateCue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cueTag.trim() || !cueWhen.trim() || !cueThenSay.trim()) {
      return;
    }
    setErrorHe(null);
    try {
      const created = await api.createCue({
        scope: 'team',
        tag: cueTag.trim(),
        when: cueWhen.trim(),
        thenSay: cueThenSay.trim()
      });
      setCues((prev) => [created, ...prev]);
      setCueTag('');
      setCueWhen('');
      setCueThenSay('');
      setStatusHe(`נוסף שליף חדש: ${created.tag}`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה ביצירת שליף');
    }
  };

  const handleCreatePlaybook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pbName.trim()) {
      return;
    }
    setErrorHe(null);
    try {
      const created = await api.createPlaybook({
        nameHe: pbName.trim(),
        kind: 'custom',
        fields: [
          {
            key: 'goal',
            labelHe: 'מטרה עסקית',
            labelEn: 'Goal',
            descriptionHe: pbDesc.trim() || 'יעד מרכזי לשיחה',
            recommendedQuestionHe: 'מה המטרה המרכזית שלכם ברבעון הקרוב?',
            keywordsHe: ['מטרה', 'יעד'],
            weight: 5
          },
          {
            key: 'budget',
            labelHe: 'תקציב',
            labelEn: 'Budget',
            descriptionHe: 'מסגרת תקציב מאושרת',
            recommendedQuestionHe: 'מה מסגרת התקציב שהוגדרה לפרויקט?',
            keywordsHe: ['תקציב', 'מחיר'],
            weight: 5
          }
        ]
      });
      setPlaybooks((prev) => [...prev, created]);
      setPbName('');
      setPbDesc('');
      setStatusHe(`נוצר פלייבוק חדש: ${created.nameHe}`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה ביצירת פלייבוק');
    }
  };

  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || !inviteName.trim()) {
      return;
    }
    setErrorHe(null);
    try {
      const created = await api.inviteUser({
        email: inviteEmail.trim(),
        displayNameHe: inviteName.trim(),
        role: inviteRole
      });
      setUsers((prev) => [created, ...prev]);
      setInviteEmail('');
      setInviteName('');
      setStatusHe(`הוזמן משתמש חדש: ${created.email}`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בהזמנת משתמש');
    }
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    setErrorHe(null);
    try {
      const updated = await api.updateUserRole(userId, role);
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
      setStatusHe(`עודכנה הרשאת ${updated.email} לתפקיד ${role}`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בעדכון תפקיד');
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim()) {
      return;
    }
    setErrorHe(null);
    try {
      const created = await api.createWebhook({
        nameHe: whName.trim(),
        targetUrl: whUrl.trim(),
        events: ['call.completed', 'summary.ready', 'feedback.ready'],
        secret: whSecret
      });
      setWebhooks((prev) => [created, ...prev]);
      setWhName('');
      setWhUrl('');
      setStatusHe(`נוצר מנוי Webhook: ${created.nameHe}`);
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה ביצירת Webhook');
    }
  };

  const handleSavePrivacy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!privacy) {
      return;
    }
    setErrorHe(null);
    try {
      const updated = await api.updatePrivacySettings({
        forceConsentBanner: privacy.forceConsentBanner,
        consentMessageHe: privacy.consentMessageHe,
        transcriptRetentionDays: privacy.transcriptRetentionDays,
        disableTranscriptStorage: privacy.disableTranscriptStorage,
        dataRegion: privacy.dataRegion
      });
      setPrivacy(updated);
      const logs = await api.listAuditLogs(auditFilter || undefined).catch(() => auditLogs);
      setAuditLogs(logs);
      setStatusHe('הגדרות הפרטיות והשמירה נשמרו ותועדו ב-Audit Log');
    } catch (err) {
      setErrorHe(err instanceof Error ? err.message : 'שגיאה בשמירת הגדרות פרטיות');
    }
  };

  return (
    <div
      dir="rtl"
      lang="he"
      data-testid="dashboard-root"
      style={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: '240px minmax(0, 1fr)'
      }}
    >
      {/* תפריט צד ימין (RTL) */}
      <aside
        aria-label="ניווט ראשי"
        style={{
          background: '#0f172a',
          color: '#f8fafc',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 16
        }}
      >
        <div>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{BRAND_CONFIG.productNameHe}</div>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>
            דשבורד ארגוני · {orgNameHe}
          </div>
          <div style={{ marginBlockStart: 8, fontSize: 11, color: '#38bdf8' }}>
            {api.mode === 'live' ? '● מחובר ל-Gateway מאומת' : '● מצב הדגמה מקומי'}
          </div>
        </div>

        <nav style={{ display: 'grid', gap: 6 }}>
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`nav-tab-${t.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setStatusHe(null);
                  setErrorHe(null);
                  setActiveTab(t.id);
                }}
                style={{
                  textAlign: 'start',
                  padding: '10px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: active ? '#2563eb' : 'transparent',
                  color: active ? '#ffffff' : '#cbd5e1',
                  fontWeight: active ? 700 : 500
                }}
              >
                {t.labelHe}
              </button>
            );
          })}
        </nav>

        <div style={{ marginBlockStart: 'auto', display: 'grid', gap: 10 }}>
          <a
            href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/overlay-demo.html`}
            target="_blank"
            rel="noreferrer"
            style={{
              display: 'block',
              textAlign: 'center',
              padding: '9px 12px',
              borderRadius: 8,
              background: '#1e293b',
              border: '1px solid #334155',
              color: '#38bdf8',
              textDecoration: 'none',
              fontSize: 13,
              fontWeight: 600
            }}
          >
            פתח סימולטור חלון צף (Overlay) ↗
          </a>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>
            ללא שמירת אודיו · בידוד דיירים (RLS) · Audit Log מלא
          </div>
        </div>
      </aside>

      {/* תוכן מרכזי */}
      <main style={{ padding: 24, display: 'grid', gap: 16, alignContent: 'start' }}>
        {statusHe ? (
          <div
            role="status"
            data-testid="dashboard-status"
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: '#dcfce7',
              color: '#166534',
              border: '1px solid #86efac'
            }}
          >
            {statusHe}
          </div>
        ) : null}

        {errorHe ? (
          <div
            role="alert"
            data-testid="dashboard-error"
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: '#fee2e2',
              color: '#991b1b',
              border: '1px solid #fca5a5'
            }}
          >
            {errorHe}
          </div>
        ) : null}

        {/* 1. שיחות */}
        {activeTab === 'calls' ? (
          <section data-testid="tab-panel-calls" style={{ display: 'grid', gap: 16 }}>
            <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h1 style={{ margin: 0, fontSize: 22 }}>שיחות מכירה ותוצרי אחרי-שיחה</h1>
                <p style={{ marginBlockStart: 4, color: '#475569', fontSize: 13 }}>
                  סיכום בעברית, משימות, משוב 5 קטגוריות, סנכרון CRM, ייצוא DSAR ומחיקה מיידית (AC-21, AC-28)
                </p>
              </div>
              <input
                type="search"
                aria-label="חיפוש בשיחות"
                value={callSearch}
                onChange={(e) => setCallSearch(e.target.value)}
                placeholder="חיפוש לפי מזהה או תוכן..."
                style={{ ...inputStyle, minWidth: 240 }}
              />
            </header>

            <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(260px, 320px) 1fr' }}>
              <div style={{ ...cardStyle, display: 'grid', gap: 8, alignContent: 'start' }}>
                <h2 style={{ margin: 0, fontSize: 15 }}>רשימת שיחות ({filteredConversations.length})</h2>
                {filteredConversations.length === 0 ? (
                  <p style={{ fontSize: 13, color: '#64748b' }}>אין שיחות זמינות.</p>
                ) : (
                  filteredConversations.map((c) => (
                    <button
                      key={c.callId}
                      type="button"
                      data-testid={`call-row-${c.callId}`}
                      onClick={() => {
                        setSelectedCallId(c.callId);
                        setExportedJson(null);
                      }}
                      style={{
                        textAlign: 'start',
                        padding: 10,
                        borderRadius: 8,
                        border:
                          selectedCall?.callId === c.callId
                            ? '2px solid #2563eb'
                            : '1px solid #e2e8f0',
                        background:
                          selectedCall?.callId === c.callId ? '#eff6ff' : '#ffffff'
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{c.callId}</div>
                      <div style={{ fontSize: 12, color: '#475569' }}>
                        ציון: {c.feedback.overallScore ?? '—'} · דיבור נציג: {c.metrics.repTalkPct}% · כיסוי:{' '}
                        {c.playbookCoveragePct}%
                      </div>
                    </button>
                  ))
                )}
              </div>

              {selectedCall ? (
                <div style={{ ...cardStyle, display: 'grid', gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <h2 style={{ margin: 0, fontSize: 18 }}>פירוט שיחה: {selectedCall.callId}</h2>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        data-testid="export-dsar-btn"
                        style={secondaryBtnStyle}
                        onClick={() => void handleExportCall(selectedCall.callId)}
                      >
                        ייצוא DSAR (JSON)
                      </button>
                      <button
                        type="button"
                        data-testid="delete-call-btn"
                        style={{ ...secondaryBtnStyle, borderColor: '#dc2626', color: '#dc2626' }}
                        onClick={() => void handleDeleteCall(selectedCall.callId)}
                      >
                        מחק שיחה מיידית
                      </button>
                    </div>
                  </div>

                  <div>
                    <strong>סיכום מנהלים:</strong>
                    <ul style={{ marginBlockStart: 6, paddingInlineStart: 20 }}>
                      {selectedCall.summaryBulletsHe.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <strong>משימות המשך ({selectedCall.actionItems.length}):</strong>
                    <ul style={{ marginBlockStart: 6, paddingInlineStart: 20 }}>
                      {selectedCall.actionItems.map((t) => (
                        <li key={t.id}>
                          {t.titleHe} ({t.owner})
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* סנכרון CRM (AC-21) */}
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      display: 'grid',
                      gap: 10
                    }}
                  >
                    <strong>סנכרון ל-CRM (HubSpot 2026-09 / Monday 2026-10 / Mock)</strong>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <select
                        aria-label="ספק CRM"
                        data-testid="crm-provider-select"
                        value={crmProvider}
                        onChange={(e) => setCrmProvider(e.target.value as CrmTargetProvider)}
                        style={inputStyle}
                      >
                        <option value="hubspot">HubSpot CRM</option>
                        <option value="monday">Monday.com</option>
                        <option value="mock">Mock CRM (בדיקה מקומית)</option>
                      </select>
                      <input
                        type="text"
                        aria-label="שם לקוח ב-CRM"
                        value={crmAccountName}
                        onChange={(e) => setCrmAccountName(e.target.value)}
                        style={{ ...inputStyle, flex: 1 }}
                        placeholder="שם חברה / איש קשר"
                      />
                      <button
                        type="button"
                        data-testid="crm-sync-btn"
                        style={primaryBtnStyle}
                        onClick={() => void handleSyncCrm(selectedCall.callId)}
                      >
                        סנכרן שיחה ל-CRM
                      </button>
                    </div>

                    {crmAttempts.filter((a) => a.callId === selectedCall.callId).length > 0 ? (
                      <ul data-testid="crm-attempts-list" style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
                        {crmAttempts
                          .filter((a) => a.callId === selectedCall.callId)
                          .map((a) => (
                            <li key={a.id}>
                              <strong>{a.provider}</strong> —{' '}
                              {a.status === 'synced'
                                ? `סונכרן (${a.matchedRecordId ?? '—'}, ${a.createdTaskIds.length} משימות)`
                                : `כשל: ${a.errorHe ?? 'שגיאה'}`}
                              {a.status === 'failed' && a.retriable ? (
                                <button
                                  type="button"
                                  style={{ ...secondaryBtnStyle, marginInlineStart: 8, padding: '2px 8px' }}
                                  onClick={() => void handleSyncCrm(selectedCall.callId, a.provider)}
                                >
                                  נסה שוב
                                </button>
                              ) : null}
                            </li>
                          ))}
                      </ul>
                    ) : null}
                  </div>

                  {exportedJson ? (
                    <pre
                      dir="ltr"
                      data-testid="dsar-export-preview"
                      style={{
                        background: '#0f172a',
                        color: '#e2e8f0',
                        padding: 12,
                        borderRadius: 8,
                        overflow: 'auto',
                        maxHeight: 220,
                        fontSize: 11
                      }}
                    >
                      {exportedJson}
                    </pre>
                  ) : null}
                </div>
              ) : (
                <div style={cardStyle}>בחר שיחה להצגת פרטים.</div>
              )}
            </div>
          </section>
        ) : null}

        {/* 2. מאגר ידע (RAG Playground) */}
        {activeTab === 'knowledge' ? (
          <section data-testid="tab-panel-knowledge">
            <RagPlayground api={api.knowledge} orgNameHe={orgNameHe} />
          </section>
        ) : null}

        {/* 3. שליפים (Cues) */}
        {activeTab === 'cues' ? (
          <section data-testid="tab-panel-cues" style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: 22 }}>שליפים (Cues) ארגוניים ואישיים</h1>
            <form
              onSubmit={(e) => void handleCreateCue(e)}
              style={{ ...cardStyle, display: 'grid', gap: 10 }}
            >
              <strong>הוסף שליף חדש לצוות</strong>
              <input
                type="text"
                placeholder="תגית (לדוגמה: מתחרה X)"
                value={cueTag}
                onChange={(e) => setCueTag(e.target.value)}
                style={inputStyle}
              />
              <input
                type="text"
                placeholder="מתי להציג (לדוגמה: כשהלקוח מזכיר התחייבות שנתית)"
                value={cueWhen}
                onChange={(e) => setCueWhen(e.target.value)}
                style={inputStyle}
              />
              <textarea
                rows={2}
                placeholder="מה לומר בזמן אמת..."
                value={cueThenSay}
                onChange={(e) => setCueThenSay(e.target.value)}
                style={inputStyle}
              />
              <div>
                <button type="submit" style={primaryBtnStyle}>
                  שמור שליף
                </button>
              </div>
            </form>
            <div style={{ display: 'grid', gap: 10 }}>
              {cues.map((c) => (
                <div
                  key={c.id}
                  style={{ ...cardStyle, display: 'flex', justifyContent: 'space-between', gap: 12 }}
                >
                  <div>
                    <strong>{c.tag}</strong> <span style={{ fontSize: 12, color: '#64748b' }}>({c.scope})</span>
                    <div style={{ fontSize: 13 }}>מתי: {c.when}</div>
                    <div style={{ fontSize: 13, color: '#1e3a8a' }}>לומר: {c.thenSay}</div>
                  </div>
                  <button
                    type="button"
                    style={secondaryBtnStyle}
                    onClick={() =>
                      void api.deleteCue(c.id).then(() =>
                        setCues((prev) => prev.filter((item) => item.id !== c.id))
                      )
                    }
                  >
                    מחק
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* 4. פלייבוקים */}
        {activeTab === 'playbooks' ? (
          <section data-testid="tab-panel-playbooks" style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: 22 }}>פלייבוקים (BANT, SPICED ומותאמים)</h1>
            <form
              onSubmit={(e) => void handleCreatePlaybook(e)}
              style={{ ...cardStyle, display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input
                type="text"
                placeholder="שם הפלייבוק החדש"
                value={pbName}
                onChange={(e) => setPbName(e.target.value)}
                style={{ ...inputStyle, minWidth: 220 }}
              />
              <input
                type="text"
                placeholder="תיאור קצר"
                value={pbDesc}
                onChange={(e) => setPbDesc(e.target.value)}
                style={{ ...inputStyle, flex: 1 }}
              />
              <button type="submit" style={primaryBtnStyle}>
                צור פלייבוק
              </button>
            </form>
            <div style={{ display: 'grid', gap: 12 }}>
              {playbooks.map((pb) => (
                <div key={pb.id} style={cardStyle}>
                  <strong>{pb.nameHe}</strong>
                  <p style={{ marginBlock: 4, fontSize: 13, color: '#475569' }}>
                    סוג פלייבוק: {pb.kind.toUpperCase()} · {pb.fields.length} שדות מעקב
                  </p>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBlockStart: 8 }}>
                    {pb.fields.map((f) => (
                      <span
                        key={f.key}
                        style={{
                          fontSize: 12,
                          padding: '3px 10px',
                          borderRadius: 999,
                          background: '#eff6ff',
                          color: '#1d4ed8'
                        }}
                      >
                        {f.labelHe}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* 5. אנליטיקה */}
        {activeTab === 'analytics' ? (
          <section data-testid="tab-panel-analytics" style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: 22 }}>אנליטיקת צוות ושיחות</h1>
            {analytics ? (
              <>
                <div
                  style={{
                    display: 'grid',
                    gap: 12,
                    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))'
                  }}
                >
                  <div style={cardStyle}>
                    <div style={{ fontSize: 12, color: '#64748b' }}>סה״כ שיחות</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>{analytics.totalCalls}</div>
                  </div>
                  <div style={cardStyle}>
                    <div style={{ fontSize: 12, color: '#64748b' }}>ציון משוב ממוצע</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>
                      {analytics.avgOverallScore ?? '—'} / 10
                    </div>
                  </div>
                  <div style={cardStyle}>
                    <div style={{ fontSize: 12, color: '#64748b' }}>דיבור נציג ממוצע</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>{analytics.avgRepTalkPct}%</div>
                  </div>
                  <div style={cardStyle}>
                    <div style={{ fontSize: 12, color: '#64748b' }}>כיסוי פלייבוק</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>
                      {analytics.avgPlaybookCoveragePct}%
                    </div>
                  </div>
                </div>
                <div style={cardStyle}>
                  <h2 style={{ marginBlockStart: 0, fontSize: 16 }}>ממוצע לפי 5 קטגוריות אימון</h2>
                  <ul style={{ margin: 0, paddingInlineStart: 20 }}>
                    {Object.entries(analytics.avgCategoryScores).map(([label, score]) => (
                      <li key={label}>
                        {label}: <strong>{score} / 10</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            ) : (
              <div style={cardStyle}>טוען נתוני אנליטיקה...</div>
            )}
          </section>
        ) : null}

        {/* 6. צוות ו-RBAC */}
        {activeTab === 'team' ? (
          <section data-testid="tab-panel-team" style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: 22 }}>ניהול צוות והרשאות (RBAC)</h1>
            <form
              onSubmit={(e) => void handleInviteUser(e)}
              style={{ ...cardStyle, display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input
                type="email"
                placeholder="אימייל עסקי"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                style={inputStyle}
                dir="ltr"
              />
              <input
                type="text"
                placeholder="שם מלא בעברית"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                style={inputStyle}
              />
              <select
                aria-label="תפקיד למשתמש חדש"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                style={inputStyle}
              >
                <option value="rep">נציג (Rep)</option>
                <option value="manager">מנהל צוות (Manager)</option>
                <option value="admin">מנהל מערכת (Admin)</option>
              </select>
              <button type="submit" style={primaryBtnStyle}>
                הזמן משתמש
              </button>
            </form>

            <div style={cardStyle}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #e2e8f0', textAlign: 'start' }}>
                    <th style={{ padding: 8 }}>שם</th>
                    <th style={{ padding: 8 }}>אימייל</th>
                    <th style={{ padding: 8 }}>תפקיד (RBAC)</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: 8 }}>{u.displayNameHe}</td>
                      <td style={{ padding: 8 }} dir="ltr">
                        {u.email}
                      </td>
                      <td style={{ padding: 8 }}>
                        <select
                          aria-label={`תפקיד עבור ${u.email}`}
                          value={u.role}
                          onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                          style={inputStyle}
                        >
                          <option value="rep">rep</option>
                          <option value="manager">manager</option>
                          <option value="admin">admin</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* 7. אינטגרציות ו-Webhooks */}
        {activeTab === 'integrations' ? (
          <section data-testid="tab-panel-integrations" style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: 22 }}>אינטגרציות CRM, יומן פגישות ו-Webhooks</h1>

            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
              <div style={cardStyle}>
                <strong>HubSpot CRM</strong>
                <p style={{ fontSize: 13, color: '#475569' }}>
                  סנכרון Notes ו-Tasks דרך API מבוסס-תאריך <code dir="ltr">2026-09</code>. המפתח נשמר בשרת בלבד.
                </p>
              </div>
              <div style={cardStyle}>
                <strong>Monday.com CRM</strong>
                <p style={{ fontSize: 13, color: '#475569' }}>
                  סנכרון Updates ו-Subitems דרך GraphQL v2 עם כותרת <code dir="ltr">API-Version: 2026-10</code>.
                </p>
              </div>
            </div>

            {/* יומן פגישות קרובות */}
            <div style={cardStyle}>
              <h2 style={{ marginBlockStart: 0, fontSize: 16 }}>
                יומן פגישות קרובות ({calendarProviderName || 'Google Calendar'})
              </h2>
              {calendarEvents.length === 0 ? (
                <p style={{ fontSize: 13, color: '#64748b' }}>אין פגישות קרובות.</p>
              ) : (
                <ul data-testid="calendar-events-list" style={{ margin: 0, paddingInlineStart: 20 }}>
                  {calendarEvents.map((ev) => (
                    <li key={ev.id}>
                      <strong>{ev.title}</strong>
                      {ev.inferredAccountName ? ` · חברה מזוהה: ${ev.inferredAccountName}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Webhooks */}
            <form
              onSubmit={(e) => void handleCreateWebhook(e)}
              style={{ ...cardStyle, display: 'grid', gap: 10 }}
            >
              <strong>הוספת Webhook יוצא (חתימת HMAC-SHA256)</strong>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  placeholder="שם מנוי (למשל: Zapier מכירות)"
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  style={inputStyle}
                />
                <input
                  type="url"
                  placeholder="https://hooks.example.com/shicha"
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  style={{ ...inputStyle, flex: 1 }}
                  dir="ltr"
                />
                <input
                  type="password"
                  placeholder="סוד לחתימה (16+ תווים)"
                  value={whSecret}
                  onChange={(e) => setWhSecret(e.target.value)}
                  style={inputStyle}
                  dir="ltr"
                />
                <button type="submit" style={primaryBtnStyle}>
                  צור Webhook
                </button>
              </div>
              {webhooks.length > 0 ? (
                <ul style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
                  {webhooks.map((w) => (
                    <li key={w.id}>
                      {w.nameHe} — <span dir="ltr">{w.targetUrl}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {deliveries.length > 0 ? (
                <div style={{ fontSize: 12, color: '#475569' }}>
                  מסירות אחרונות: {deliveries.length} (אחרונה: {deliveries[0]?.status})
                </div>
              ) : null}
            </form>
          </section>
        ) : null}

        {/* 8. פרטיות ו-Audit Log */}
        {activeTab === 'privacy' ? (
          <section data-testid="tab-panel-privacy" style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: 22 }}>פרטיות, מדיניות שמירה ו-Audit Log (AC-28, AC-29)</h1>
            {privacy ? (
              <form
                onSubmit={(e) => void handleSavePrivacy(e)}
                style={{ ...cardStyle, display: 'grid', gap: 12 }}
              >
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={privacy.forceConsentBanner}
                    onChange={(e) =>
                      setPrivacy({ ...privacy, forceConsentBanner: e.target.checked })
                    }
                  />
                  חייב באנר תזכורת הסכמת צד שני בתחילת כל שיחה
                </label>

                <label style={{ display: 'grid', gap: 4 }}>
                  <span style={{ fontSize: 13 }}>טקסט הודעת ההסכמה באוברליי:</span>
                  <textarea
                    rows={2}
                    value={privacy.consentMessageHe}
                    onChange={(e) =>
                      setPrivacy({ ...privacy, consentMessageHe: e.target.value })
                    }
                    style={inputStyle}
                  />
                </label>

                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span>ימי שמירת תמלול:</span>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={privacy.transcriptRetentionDays}
                      onChange={(e) =>
                        setPrivacy({
                          ...privacy,
                          transcriptRetentionDays: Number(e.target.value) || 90
                        })
                      }
                      style={{ ...inputStyle, width: 90 }}
                    />
                  </label>

                  <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span>אזור אחסון נתונים:</span>
                    <select
                      value={privacy.dataRegion}
                      onChange={(e) =>
                        setPrivacy({
                          ...privacy,
                          dataRegion: e.target.value as 'il' | 'eu' | 'us'
                        })
                      }
                      style={inputStyle}
                    >
                      <option value="il">ישראל (IL)</option>
                      <option value="eu">אירופה (EU)</option>
                      <option value="us">ארה״ב (US)</option>
                    </select>
                  </label>

                  <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={privacy.disableTranscriptStorage}
                      onChange={(e) =>
                        setPrivacy({ ...privacy, disableTranscriptStorage: e.target.checked })
                      }
                    />
                    ללא שמירת תמלול כלל (אפס שמירה)
                  </label>
                </div>

                <div>
                  <button type="submit" data-testid="save-privacy-btn" style={primaryBtnStyle}>
                    שמור מדיניות פרטיות
                  </button>
                </div>
              </form>
            ) : null}

            <div style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBlockEnd: 10 }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>
                  יומן ביקורת ארגוני — Audit Log ({auditLogs.length})
                </h2>
                <select
                  aria-label="סינון לפי פעולה"
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value as AuditAction | '')}
                  style={inputStyle}
                >
                  <option value="">כל הפעולות</option>
                  <option value="call.viewed">צפייה בשיחה</option>
                  <option value="call.deleted">מחיקת שיחה</option>
                  <option value="call.exported">ייצוא DSAR</option>
                  <option value="crm.synced">סנכרון CRM</option>
                  <option value="privacy.updated">שינוי פרטיות</option>
                  <option value="user.role_updated">שינוי הרשאה</option>
                </select>
              </div>
              <table data-testid="audit-log-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #e2e8f0', textAlign: 'start' }}>
                    <th style={{ padding: 6 }}>פעולה</th>
                    <th style={{ padding: 6 }}>מבצע</th>
                    <th style={{ padding: 6 }}>תיאור</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((entry) => (
                    <tr key={entry.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: 6 }} dir="ltr">
                        {entry.action}
                      </td>
                      <td style={{ padding: 6 }}>
                        {entry.actorId} ({entry.actorRole})
                      </td>
                      <td style={{ padding: 6 }}>{entry.summaryHe}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
