import {
  MockCRMProvider,
  type CRMProvider,
  type CRMSyncPayload,
  type CRMSyncResult
} from '@shicha/shared';

export * from './metrics.js';
export * from './postCallGenerator.js';
export * from './jobQueue.js';

export interface PostCallWorkerOptions {
  readonly crmProvider?: CRMProvider;
}

/**
 * מעבד משימות אחרי-שיחה: סיכום, משוב 5 קטגוריות, טיוטות וסנכרון CRM (שלב 6–7).
 */
export async function processPostCallCrmSync(
  payload: CRMSyncPayload,
  options: PostCallWorkerOptions = {}
): Promise<CRMSyncResult> {
  const crm = options.crmProvider ?? new MockCRMProvider();
  return crm.syncCallWrapUp(payload);
}
