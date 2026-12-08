import {
  MockCRMProvider,
  type CRMProvider,
  type CRMSyncPayload,
  type CRMSyncResult
} from '@shicha/shared';

export interface PostCallWorkerOptions {
  readonly crmProvider?: CRMProvider;
}

/**
 * שלד מעבד משימות אחרי-שיחה (סיכום, משוב 5 קטגוריות, טיוטות וסנכרון CRM — יורחב בשלבים 6–7).
 */
export async function processPostCallCrmSync(
  payload: CRMSyncPayload,
  options: PostCallWorkerOptions = {}
): Promise<CRMSyncResult> {
  const crm = options.crmProvider ?? new MockCRMProvider();
  return crm.syncCallWrapUp(payload);
}
