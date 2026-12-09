import type { CRMProvider, CRMSyncPayload, CRMSyncResult } from '@shicha/shared';
import {
  CrmSyncError,
  type DetailedCRMSyncPayload,
  type DetailedCRMSyncResult
} from './hubspotProvider.js';

export interface MondayCRMProviderOptions {
  readonly apiToken: string;
  readonly boardId: string;
  readonly endpointUrl?: string;
  /** V-11: Monday.com GraphQL API-Version header (חובה — 2026-10) */
  readonly apiVersion?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

interface MondayGraphQLResponse<T> {
  readonly data?: T;
  readonly errors?: { readonly message?: string }[];
}

/**
 * ספק Monday.com CRM (V-11 — GraphQL v2 עם כותרת API-Version: 2026-10):
 * מאתר/יוצר פריט בלוח הארגוני, מוסיף Update עם סיכום השיחה בעברית,
 * ויוצר Subitem לכל משימת המשך (AC-21).
 */
export class MondayCRMProvider implements CRMProvider {
  public readonly name = 'monday';
  private readonly apiToken: string;
  private readonly boardId: string;
  private readonly endpointUrl: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: MondayCRMProviderOptions) {
    if (!options.apiToken.trim()) {
      throw new CrmSyncError('חסר אסימון גישה ל-Monday.com (MONDAY_API_TOKEN)', false);
    }
    if (!options.boardId.trim()) {
      throw new CrmSyncError('חסר מזהה לוח ב-Monday.com (MONDAY_BOARD_ID)', false);
    }
    this.apiToken = options.apiToken.trim();
    this.boardId = options.boardId.trim();
    this.endpointUrl = options.endpointUrl ?? 'https://api.monday.com/v2';
    this.apiVersion = options.apiVersion ?? '2026-10';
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
    const itemId = await this.findOrCreateItem(payload.externalAccountName);

    const updateBody = [
      `סיכום שיחה (${payload.externalAccountName}) — מזהה ${payload.callId}:`,
      ...payload.summaryBulletsHe.map((b) => `• ${b}`)
    ].join('\n');

    const updateData = await this.graphql<{
      create_update?: { id?: string };
    }>(
      `mutation CreateCallUpdate($itemId: ID!, $body: String!) {
        create_update(item_id: $itemId, body: $body) { id }
      }`,
      { itemId, body: updateBody }
    );

    const createdTaskIds: string[] = [];
    for (const task of payload.actionItemsHe) {
      const subData = await this.graphql<{
        create_subitem?: { id?: string };
      }>(
        `mutation CreateActionSubitem($parentId: ID!, $name: String!) {
          create_subitem(parent_item_id: $parentId, item_name: $name) { id }
        }`,
        {
          parentId: itemId,
          name: `${task.title} (${task.owner})`
        }
      );
      if (subData.create_subitem?.id) {
        createdTaskIds.push(String(subData.create_subitem.id));
      }
    }

    return {
      provider: this.name,
      matchedRecordId: itemId,
      createdNoteId: updateData.create_update?.id
        ? String(updateData.create_update.id)
        : undefined,
      createdTaskIds,
      syncedAtIso: new Date().toISOString()
    };
  }

  private async findOrCreateItem(accountName: string): Promise<string> {
    const queryData = await this.graphql<{
      boards?: {
        items_page?: {
          items?: { id?: string; name?: string }[];
        };
      }[];
    }>(
      `query FindBoardItems($boardId: [ID!]) {
        boards(ids: $boardId) {
          items_page(limit: 50) {
            items { id name }
          }
        }
      }`,
      { boardId: [this.boardId] }
    );

    const items = queryData.boards?.[0]?.items_page?.items ?? [];
    const normalized = accountName.trim().toLowerCase();
    const matched = items.find(
      (i) => i.id && i.name && i.name.trim().toLowerCase().includes(normalized)
    );
    if (matched?.id) {
      return String(matched.id);
    }

    const created = await this.graphql<{
      create_item?: { id?: string };
    }>(
      `mutation CreateAccountItem($boardId: ID!, $itemName: String!) {
        create_item(board_id: $boardId, item_name: $itemName) { id }
      }`,
      { boardId: this.boardId, itemName: accountName }
    );

    if (!created.create_item?.id) {
      throw new CrmSyncError('לא ניתן ליצור פריט חדש בלוח Monday.com', true);
    }
    return String(created.create_item.id);
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.endpointUrl, {
        method: 'POST',
        headers: {
          Authorization: this.apiToken,
          'API-Version': this.apiVersion,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal
      });
      if (!res.ok) {
        const retriable = res.status === 429 || res.status >= 500;
        throw new CrmSyncError(
          `סנכרון Monday.com נכשל (HTTP ${res.status}). ניתן לבצע ניסיון חוזר.`,
          retriable,
          res.status
        );
      }
      const parsed = (await res.json()) as MondayGraphQLResponse<T>;
      if (parsed.errors && parsed.errors.length > 0) {
        const msg = parsed.errors[0]?.message ?? 'שגיאת GraphQL';
        throw new CrmSyncError(`שגיאת Monday.com: ${msg}`, true);
      }
      return (parsed.data ?? {}) as T;
    } catch (err) {
      if (err instanceof CrmSyncError) {
        throw err;
      }
      throw new CrmSyncError(
        `שגיאת רשת בחיבור ל-Monday.com: ${err instanceof Error ? err.message : 'לא ידועה'}`,
        true
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
