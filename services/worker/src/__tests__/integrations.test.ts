import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CrmSyncError,
  GoogleCalendarProvider,
  HubSpotCRMProvider,
  MockCalendarProvider,
  MondayCRMProvider,
  WebhookDispatcher,
  verifyWebhookSignature
} from '../index.js';

function startLocalServer(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        handler(req, Buffer.concat(chunks).toString('utf8'), res);
      });
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => srv.close(() => done()))
      });
    });
  });
}

describe('שלב 7 — אינטגרציות CRM (HubSpot 2026-09, Monday 2026-10), Webhooks ו-Google Calendar (AC-21)', () => {
  let failHubSpotOnce = false;
  const hubspotCalls: { path: string; auth?: string }[] = [];
  const mondayCalls: { apiVersion?: string; query: string }[] = [];
  const webhookReceipts: { body: string; sig: string; event: string }[] = [];

  let hsServer: { url: string; close: () => Promise<void> };
  let mondayServer: { url: string; close: () => Promise<void> };
  let webhookServer: { url: string; close: () => Promise<void> };
  let calServer: { url: string; close: () => Promise<void> };

  beforeAll(async () => {
    hsServer = await startLocalServer((req, _body, res) => {
      hubspotCalls.push({ path: req.url ?? '', auth: req.headers.authorization });
      if (failHubSpotOnce) {
        failHubSpotOnce = false;
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'Service Unavailable' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url?.endsWith('/contacts/search')) {
        res.end(JSON.stringify({ results: [{ id: 'hs_contact_42' }] }));
      } else if (req.url?.endsWith('/notes')) {
        res.end(JSON.stringify({ id: 'hs_note_99' }));
      } else if (req.url?.endsWith('/tasks')) {
        res.end(JSON.stringify({ id: `hs_task_${hubspotCalls.length}` }));
      } else {
        res.end(JSON.stringify({}));
      }
    });

    mondayServer = await startLocalServer((req, body, res) => {
      const parsed = JSON.parse(body) as { query: string };
      mondayCalls.push({
        apiVersion: String(req.headers['api-version'] ?? ''),
        query: parsed.query
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (parsed.query.includes('FindBoardItems')) {
        res.end(
          JSON.stringify({
            data: {
              boards: [
                { items_page: { items: [{ id: 'mon_item_77', name: 'אלפא טכנולוגיות' }] } }
              ]
            }
          })
        );
      } else if (parsed.query.includes('create_update')) {
        res.end(JSON.stringify({ data: { create_update: { id: 'mon_upd_1' } } }));
      } else if (parsed.query.includes('create_subitem')) {
        res.end(JSON.stringify({ data: { create_subitem: { id: `mon_sub_${mondayCalls.length}` } } }));
      } else {
        res.end(JSON.stringify({ data: {} }));
      }
    });

    webhookServer = await startLocalServer((req, body, res) => {
      webhookReceipts.push({
        body,
        sig: String(req.headers['x-shicha-signature'] ?? ''),
        event: String(req.headers['x-shicha-event'] ?? '')
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    calServer = await startLocalServer((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          items: [
            {
              id: 'gcal_1',
              summary: 'שיחת דמו — אלפא טכנולוגיות',
              hangoutLink: 'https://meet.google.com/aaa-bbbb-ccc',
              start: { dateTime: '2026-12-10T09:00:00Z' },
              end: { dateTime: '2026-12-10T09:45:00Z' },
              attendees: [{ email: 'cto@alphatech.co.il', displayName: 'דניאל' }]
            }
          ]
        })
      );
    });
  });

  afterAll(async () => {
    await Promise.all([
      hsServer.close(),
      mondayServer.close(),
      webhookServer.close(),
      calServer.close()
    ]);
  });

  it('HubSpotCRMProvider: מסנכרן איש קשר, Note ו-Tasks בגרסת 2026-09 ותומך בשגיאה הניתנת לניסיון חוזר (AC-21)', async () => {
    const provider = new HubSpotCRMProvider({
      accessToken: 'pat-test-token',
      baseUrl: hsServer.url,
      apiVersion: '2026-09'
    });

    const result = await provider.syncCallDetailed({
      callId: 'call_hs_1',
      externalAccountName: 'אלפא טכנולוגיות',
      contactEmail: 'dan@alphatech.co.il',
      summaryBulletsHe: ['סיכום שיחה בעברית', 'אושר פיילוט ל-35 מושבים'],
      actionItemsHe: [
        { title: 'שליחת הצעת מחיר', owner: 'נציג' },
        { title: 'בדיקת אבטחת מידע', owner: 'לקוח' }
      ]
    });

    expect(result.matchedRecordId).toBe('hs_contact_42');
    expect(result.createdNoteId).toBe('hs_note_99');
    expect(result.createdTaskIds).toHaveLength(2);
    expect(hubspotCalls.some((c) => c.path === '/crm/objects/2026-09/notes')).toBe(true);
    expect(hubspotCalls.some((c) => c.path === '/crm/objects/2026-09/tasks')).toBe(true);
    expect(hubspotCalls[0]?.auth).toBe('Bearer pat-test-token');

    // כשל זמני (503) — מסומן כ-retriable עם הודעת שגיאה בעברית
    failHubSpotOnce = true;
    await expect(
      provider.syncCallDetailed({
        callId: 'call_hs_retry',
        externalAccountName: 'אלפא טכנולוגיות',
        summaryBulletsHe: ['סיכום'],
        actionItemsHe: []
      })
    ).rejects.toSatisfy((err: unknown) => err instanceof CrmSyncError && err.retriable === true);
  });

  it('MondayCRMProvider: שולח כותרת API-Version: 2026-10 ויוצר Update + Subitems (AC-21)', async () => {
    const provider = new MondayCRMProvider({
      apiToken: 'monday-secret-token',
      boardId: '123456',
      endpointUrl: mondayServer.url,
      apiVersion: '2026-10'
    });

    const result = await provider.syncCallDetailed({
      callId: 'call_mon_1',
      externalAccountName: 'אלפא טכנולוגיות',
      summaryBulletsHe: ['התקיימה שיחת דמו מוצלחת'],
      actionItemsHe: [{ title: 'שליחת הסכם פיילוט', owner: 'נציג' }]
    });

    expect(result.matchedRecordId).toBe('mon_item_77');
    expect(result.createdNoteId).toBe('mon_upd_1');
    expect(result.createdTaskIds).toHaveLength(1);
    expect(mondayCalls.every((c) => c.apiVersion === '2026-10')).toBe(true);
    expect(mondayCalls.some((c) => c.query.includes('create_update'))).toBe(true);
    expect(mondayCalls.some((c) => c.query.includes('create_subitem'))).toBe(true);
  });

  it('WebhookDispatcher: חותם ב-HMAC-SHA256 וחוסם כתובות פנימיות (SSRF) כברירת מחדל', async () => {
    const strictDispatcher = new WebhookDispatcher();
    const blocked = await strictDispatcher.dispatch(
      {
        subscriptionId: 'wh_ssrf',
        tenantId: 't1',
        targetUrl: 'http://127.0.0.1:9999/hook',
        secret: 'very_long_webhook_secret_1234'
      },
      'call.completed',
      { callId: 'c1' }
    );
    expect(blocked.status).toBe('failed');
    expect(blocked.errorHe).toContain('SSRF');

    const testDispatcher = new WebhookDispatcher({ allowPrivateNetwork: true });
    const secret = 'very_long_webhook_secret_1234';
    const delivery = await testDispatcher.dispatch(
      {
        subscriptionId: 'wh_local',
        tenantId: 't1',
        targetUrl: `${webhookServer.url}/events`,
        secret
      },
      'summary.ready',
      { callId: 'call_99' }
    );

    expect(delivery.status).toBe('delivered');
    expect(delivery.httpStatus).toBe(200);
    const receipt = webhookReceipts[0]!;
    expect(receipt.event).toBe('summary.ready');
    expect(verifyWebhookSignature(secret, receipt.body, receipt.sig)).toBe(true);
    expect(verifyWebhookSignature('wrong_secret_123456', receipt.body, receipt.sig)).toBe(false);
  });

  it('GoogleCalendarProvider + MockCalendarProvider: מחזירים פגישות קרובות ומזהים שם חברה', async () => {
    const gcal = new GoogleCalendarProvider({
      accessToken: 'ya29.test',
      baseUrl: calServer.url
    });
    const events = await gcal.listUpcomingEvents(5);
    expect(events).toHaveLength(1);
    expect(events[0]?.inferredAccountName).toBe('Alphatech');
    expect(events[0]?.meetingUrl).toContain('meet.google.com');

    const mockCal = new MockCalendarProvider();
    const mockEvents = await mockCal.listUpcomingEvents(5);
    expect(mockEvents.length).toBeGreaterThanOrEqual(2);
  });
});
