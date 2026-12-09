import type { CRMProvider, CRMSyncPayload, CRMSyncResult } from '@shicha/shared';

export interface HubSpotCRMProviderOptions {
  readonly accessToken: string;
  readonly baseUrl?: string;
  /** גרסת API מבוססת-תאריך (V-11: HubSpot 2026-09) */
  readonly apiVersion?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface DetailedCRMSyncPayload extends CRMSyncPayload {
  readonly contactEmail?: string;
}

export interface DetailedCRMSyncResult extends CRMSyncResult {
  readonly createdNoteId?: string;
  readonly createdTaskIds: readonly string[];
}

export class CrmSyncError extends Error {
  public readonly retriable: boolean;
  public readonly httpStatus?: number;

  constructor(messageHe: string, retriable: boolean, httpStatus?: number) {
    super(messageHe);
    this.name = 'CrmSyncError';
    this.retriable = retriable;
    this.httpStatus = httpStatus;
  }
}

/**
 * ספק HubSpot CRM (V-11 — Date-based API 2026-09):
 * מאתר איש קשר לפי מייל/שם חברה, יוצר Note עם סיכום השיחה בעברית
 * ו-Tasks עבור כל משימת המשך. תומך בניסיון חוזר עם הודעת שגיאה ברורה (AC-21).
 */
export class HubSpotCRMProvider implements CRMProvider {
  public readonly name = 'hubspot';
  private readonly accessToken: string;
  private readonly baseUrl: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: HubSpotCRMProviderOptions) {
    if (!options.accessToken.trim()) {
      throw new CrmSyncError('חסר מפתח גישה ל-HubSpot (HUBSPOT_ACCESS_TOKEN)', false);
    }
    this.accessToken = options.accessToken.trim();
    this.baseUrl = (options.baseUrl ?? 'https://api.hubapi.com').replace(/\/+$/, '');
    this.apiVersion = options.apiVersion ?? '2026-09';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  public async syncCallWrapUp(payload: CRMSyncPayload): Promise<CRMSyncResult> {
    const detailed = await this.syncCallDetailed(payload);
    return {
      provider: detailed.provider,
      matchedRecordId: detailed.matchedRecordId,
      syncedAtIso: detailed.syncedAtIso
    };
  }

  public async syncCallDetailed(
    payload: DetailedCRMSyncPayload
  ): Promise<DetailedCRMSyncResult> {
    const contactId = await this.findContactId(payload);
    const nowIso = new Date().toISOString();

    const noteBodyHe = [
      `סיכום שיחה (${payload.externalAccountName}) — מזהה ${payload.callId}:`,
      ...payload.summaryBulletsHe.map((b) => `• ${b}`)
    ].join('\n');

    const noteRes = await this.postJson<{ id?: string }>(
      `/crm/objects/${this.apiVersion}/notes`,
      {
        properties: {
          hs_timestamp: nowIso,
          hs_note_body: noteBodyHe
        },
        associations: contactId
          ? [
              {
                to: { id: contactId },
                types: [
                  {
                    associationCategory: 'HUBSPOT_DEFINED',
                    associationTypeId: 202
                  }
                ]
              }
            ]
          : []
      }
    );

    const createdTaskIds: string[] = [];
    for (const item of payload.actionItemsHe) {
      const taskRes = await this.postJson<{ id?: string }>(
        `/crm/objects/${this.apiVersion}/tasks`,
        {
          properties: {
            hs_timestamp: nowIso,
            hs_task_subject: item.title,
            hs_task_body: `בעלים: ${item.owner} | מזהה שיחה: ${payload.callId}`,
            hs_task_status: 'NOT_STARTED',
            hs_task_priority: 'MEDIUM'
          },
          associations: contactId
            ? [
                {
                  to: { id: contactId },
                  types: [
                    {
                      associationCategory: 'HUBSPOT_DEFINED',
                      associationTypeId: 204
                    }
                  ]
                }
              ]
            : []
        }
      );
      if (taskRes.id) {
        createdTaskIds.push(String(taskRes.id));
      }
    }

    return {
      provider: this.name,
      matchedRecordId: contactId ?? `unmatched:${payload.externalAccountName}`,
      createdNoteId: noteRes.id ? String(noteRes.id) : undefined,
      createdTaskIds,
      syncedAtIso: nowIso
    };
  }

  private async findContactId(payload: DetailedCRMSyncPayload): Promise<string | undefined> {
    const filters = payload.contactEmail
      ? [
          {
            propertyName: 'email',
            operator: 'EQ',
            value: payload.contactEmail
          }
        ]
      : [
          {
            propertyName: 'company',
            operator: 'CONTAINS_TOKEN',
            value: payload.externalAccountName
          }
        ];

    const search = await this.postJson<{
      results?: { id?: string }[];
    }>(`/crm/objects/${this.apiVersion}/contacts/search`, {
      filterGroups: [{ filters }],
      limit: 1
    });

    const id = search.results?.[0]?.id;
    return id ? String(id) : undefined;
  }

  private async postJson<T>(path: string, body: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) {
        const retriable = res.status === 429 || res.status >= 500;
        throw new CrmSyncError(
          `סנכרון HubSpot נכשל (HTTP ${res.status}). ניתן לבצע ניסיון חוזר.`,
          retriable,
          res.status
        );
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof CrmSyncError) {
        throw err;
      }
      throw new CrmSyncError(
        `שגיאת רשת בחיבור ל-HubSpot: ${err instanceof Error ? err.message : 'לא ידועה'}`,
        true
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
