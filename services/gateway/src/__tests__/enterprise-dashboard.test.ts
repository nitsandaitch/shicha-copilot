import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HubSpotCRMProvider, WebhookDispatcher } from '@shicha/worker';
import { loadGatewayConfig } from '../config.js';
import { createGatewayServer, type RunningGatewayServer } from '../server.js';

const TEST_SECRET = 'stage7-enterprise-dashboard-secret-32chars!!';

function buildSampleTranscript() {
  const turns = [
    { channel: 'rep', text: 'שלום דן, תודה שהצטרפת לשיחה. מה המטרה המרכזית שלכם?' },
    { channel: 'customer', text: 'אנחנו מחפשים פתרון עוזר מכירות בעברית לצוות של 30 נציגים.' },
    { channel: 'rep', text: 'מה מסגרת התקציב שהגדרתם לרבעון הקרוב?' },
    { channel: 'customer', text: 'התקציב שלנו הוא סביב 40 אלף שקל לשנה ואני מקבל ההחלטות.' },
    { channel: 'rep', text: 'מצוין, מתי תרצו לעלות לפיילוט?' },
    { channel: 'customer', text: 'אנחנו רוצים להתחיל כבר בחודש הקרוב עם אבטחת מידע מלאה.' },
    { channel: 'rep', text: 'האם תרצה שאשלח מסמך אבטחת מידע ומחיקה מיידית היום?' },
    { channel: 'customer', text: 'כן, תשלח לי למייל ונתאם פגישת המשך בחמישי.' },
    { channel: 'rep', text: 'מעולה, יש לנו גם סנכרון מלא ל-HubSpot ו-Monday.' },
    { channel: 'customer', text: 'נהדר, זה בדיוק מה שאנחנו צריכים כדי לחסוך זמן לנציגים.' }
  ] as const;

  const base = Date.now() - 120_000;
  return turns.map((t, idx) => ({
    channel: t.channel,
    speakerIndex: 0,
    text: t.text,
    isFinal: true,
    timestampMs: base + idx * 8000,
    traceId: `tr_${idx}`
  }));
}

describe('שלב 7 — Gateway Enterprise API: RBAC, CRM Sync (AC-21), מחיקה/DSAR (AC-28), Audit Log (AC-29) ובידוד דיירים', () => {
  let srv: RunningGatewayServer;
  let adminTokenA: string;
  let repTokenA: string;
  let adminTokenB: string;
  let failMockHubSpot = false;
  let hsMock: http.Server;
  let hsMockUrl: string;

  beforeAll(async () => {
    hsMock = http.createServer((req, res) => {
      if (failMockHubSpot) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'temporary_outage' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url?.endsWith('/contacts/search')) {
        res.end(JSON.stringify({ results: [{ id: 'hs_c_100' }] }));
      } else if (req.url?.endsWith('/notes')) {
        res.end(JSON.stringify({ id: 'hs_n_200' }));
      } else {
        res.end(JSON.stringify({ id: 'hs_t_300' }));
      }
    });
    await new Promise<void>((resolve) => hsMock.listen(0, '127.0.0.1', resolve));
    hsMockUrl = `http://127.0.0.1:${(hsMock.address() as AddressInfo).port}`;

    const config = loadGatewayConfig({
      NODE_ENV: 'test',
      GATEWAY_PORT: '0',
      JWT_SECRET: TEST_SECRET,
      STT_PROVIDER: 'mock',
      LLM_PROVIDER: 'mock'
    });

    srv = await createGatewayServer({
      config,
      hubspotProvider: new HubSpotCRMProvider({
        accessToken: 'test-hs-token',
        baseUrl: hsMockUrl
      }),
      webhookDispatcher: new WebhookDispatcher({ allowPrivateNetwork: true })
    });

    adminTokenA = await srv.auth.issue({ sub: 'admin_a', tid: 'tenant_a', role: 'admin' });
    repTokenA = await srv.auth.issue({ sub: 'rep_a', tid: 'tenant_a', role: 'rep' });
    adminTokenB = await srv.auth.issue({ sub: 'admin_b', tid: 'tenant_b', role: 'admin' });
  });

  afterAll(async () => {
    await srv.close();
    await new Promise<void>((resolve) => hsMock.close(() => resolve()));
  });

  it('אוכף הרשאות RBAC — נציג (rep) נחסם ב-403 בפעולות ניהול, פרטיות ו-Audit Log', async () => {
    const usersAsRep = await srv.app.inject({
      method: 'GET',
      url: '/api/users',
      headers: { authorization: `Bearer ${repTokenA}` }
    });
    expect(usersAsRep.statusCode).toBe(403);

    const auditAsRep = await srv.app.inject({
      method: 'GET',
      url: '/api/audit-logs',
      headers: { authorization: `Bearer ${repTokenA}` }
    });
    expect(auditAsRep.statusCode).toBe(403);

    const privacyPutAsRep = await srv.app.inject({
      method: 'PUT',
      url: '/api/privacy',
      headers: { authorization: `Bearer ${repTokenA}` },
      payload: { transcriptRetentionDays: 30 }
    });
    expect(privacyPutAsRep.statusCode).toBe(403);

    const teamCueAsRep = await srv.app.inject({
      method: 'POST',
      url: '/api/cues',
      headers: { authorization: `Bearer ${repTokenA}` },
      payload: { scope: 'team', tag: 'ניסיון', when: 'בדיקה', thenSay: 'טקסט' }
    });
    expect(teamCueAsRep.statusCode).toBe(403);

    // מנהל מערכת (admin) מורשה לעדכן פרטיות ולהזמין משתמש
    const privacyPutAsAdmin = await srv.app.inject({
      method: 'PUT',
      url: '/api/privacy',
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: { transcriptRetentionDays: 30, dataRegion: 'il' }
    });
    expect(privacyPutAsAdmin.statusCode).toBe(200);
    expect(privacyPutAsAdmin.json().settings.transcriptRetentionDays).toBe(30);
  });

  it('מבצע סנכרון CRM עם טיפול בכשל וניסיון חוזר (AC-21), ייצוא DSAR ומחיקה מיידית (AC-28) ותיעוד ב-Audit Log מבודד (AC-29)', async () => {
    // 1. יצירת שיחה + Wrap-Up בארגון A
    const createWrap = await srv.app.inject({
      method: 'POST',
      url: '/api/calls/call_ent_1/wrapup',
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: {
        repName: 'יעל',
        customerName: 'אלפא טכנולוגיות',
        durationSeconds: 600,
        transcript: buildSampleTranscript()
      }
    });
    expect(createWrap.statusCode).toBe(200);

    // 2. צפייה בשיחה (נרשם call.viewed ב-Audit Log)
    const viewRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/conversations/call_ent_1',
      headers: { authorization: `Bearer ${adminTokenA}` }
    });
    expect(viewRes.statusCode).toBe(200);

    // 3. סנכרון HubSpot שנכשל זמנית -> 502 + retriable=true, ואז ניסיון חוזר שמצליח (AC-21)
    failMockHubSpot = true;
    const failedSync = await srv.app.inject({
      method: 'POST',
      url: '/api/calls/call_ent_1/sync',
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: { provider: 'hubspot', externalAccountName: 'אלפא טכנולוגיות' }
    });
    expect(failedSync.statusCode).toBe(502);
    expect(failedSync.json().attempt.retriable).toBe(true);

    failMockHubSpot = false;
    const okSync = await srv.app.inject({
      method: 'POST',
      url: '/api/calls/call_ent_1/sync',
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: { provider: 'hubspot', externalAccountName: 'אלפא טכנולוגיות' }
    });
    expect(okSync.statusCode).toBe(200);
    expect(okSync.json().attempt.status).toBe('synced');
    expect(okSync.json().attempt.matchedRecordId).toBe('hs_c_100');

    // 4. ייצוא DSAR (AC-28/29)
    const exportRes = await srv.app.inject({
      method: 'POST',
      url: '/api/calls/call_ent_1/export',
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: {}
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.json().exportBundle.callId).toBe('call_ent_1');

    // 5. ארגון B אינו יכול לראות או למחוק את השיחה של ארגון A
    const tenantBView = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/conversations/call_ent_1',
      headers: { authorization: `Bearer ${adminTokenB}` }
    });
    expect(tenantBView.statusCode).toBe(404);

    // 6. מחיקה מיידית של השיחה בארגון A (AC-28) -> לאחר מכן 404
    const deleteRes = await srv.app.inject({
      method: 'DELETE',
      url: '/api/calls/call_ent_1',
      headers: { authorization: `Bearer ${adminTokenA}` }
    });
    expect(deleteRes.statusCode).toBe(200);

    const afterDelete = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/conversations/call_ent_1',
      headers: { authorization: `Bearer ${adminTokenA}` }
    });
    expect(afterDelete.statusCode).toBe(404);

    // 7. אימות Audit Log מלא לארגון A ואפס דליפה לארגון B (AC-29)
    const auditA = await srv.app.inject({
      method: 'GET',
      url: '/api/audit-logs',
      headers: { authorization: `Bearer ${adminTokenA}` }
    });
    expect(auditA.statusCode).toBe(200);
    const actionsA = (auditA.json().entries as { action: string }[]).map((e) => e.action);
    expect(actionsA).toEqual(
      expect.arrayContaining([
        'call.viewed',
        'crm.sync_failed',
        'crm.synced',
        'call.exported',
        'call.deleted',
        'privacy.updated'
      ])
    );

    const auditB = await srv.app.inject({
      method: 'GET',
      url: '/api/audit-logs',
      headers: { authorization: `Bearer ${adminTokenB}` }
    });
    expect(auditB.statusCode).toBe(200);
    expect(auditB.json().entries).toHaveLength(0);
  });
});
