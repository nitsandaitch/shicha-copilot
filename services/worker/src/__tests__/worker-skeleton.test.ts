import { describe, expect, it } from 'vitest';
import { processPostCallCrmSync } from '../index.js';

describe('@shicha/worker — שלד עיבוד אחרי-שיחה', () => {
  it('מסנכרן סיכום שיחה ומשימות מול MockCRMProvider ללא תלות חיצונית', async () => {
    const res = await processPostCallCrmSync({
      callId: 'call_42',
      externalAccountName: 'אקמי פתרונות בע״מ',
      summaryBulletsHe: ['נקבע פיילוט ל-60 נציגים'],
      actionItemsHe: [{ title: 'תיאום שיחת IT ליום שלישי', owner: 'נועה' }]
    });

    expect(res.provider).toBe('mock-crm');
    expect(res.matchedRecordId).toBe('acc_call_42');
  });
});
