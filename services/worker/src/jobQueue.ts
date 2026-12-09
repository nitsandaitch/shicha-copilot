import crypto from 'node:crypto';
import type { PostCallWrapUpResult } from '@shicha/shared';
import {
  generatePostCallWrapUp,
  type PostCallGenerationInput
} from './postCallGenerator.js';

export interface PostCallJobRecord {
  readonly jobId: string;
  readonly callId: string;
  readonly tenantId: string;
  readonly status: 'queued' | 'running' | 'completed' | 'failed';
  readonly createdAtIso: string;
  readonly completedAtIso?: string;
  readonly result?: PostCallWrapUpResult;
  readonly errorHe?: string;
}

/**
 * תור משימות אחרי-שיחה (סעיף 6.5) עם בידוד דיירים (`tenantId`) —
 * מפעיל יצירת סיכום/משימות/משוב/טיוטות ושומר תוצרים מבודדים לפי ארגון.
 */
export class PostCallJobQueue {
  private readonly jobs = new Map<string, PostCallJobRecord>();
  private readonly latestByCallKey = new Map<string, PostCallWrapUpResult>();

  public async enqueueAndRun(input: PostCallGenerationInput): Promise<PostCallWrapUpResult> {
    const jobId = `job_${crypto.randomBytes(5).toString('hex')}`;
    const createdAtIso = new Date().toISOString();
    this.jobs.set(jobId, {
      jobId,
      callId: input.callId,
      tenantId: input.tenantId,
      status: 'running',
      createdAtIso
    });

    try {
      const result = await generatePostCallWrapUp(input);
      this.latestByCallKey.set(`${input.tenantId}:${input.callId}`, result);
      this.jobs.set(jobId, {
        jobId,
        callId: input.callId,
        tenantId: input.tenantId,
        status: 'completed',
        createdAtIso,
        completedAtIso: new Date().toISOString(),
        result
      });
      return result;
    } catch (err) {
      this.jobs.set(jobId, {
        jobId,
        callId: input.callId,
        tenantId: input.tenantId,
        status: 'failed',
        createdAtIso,
        completedAtIso: new Date().toISOString(),
        errorHe: err instanceof Error ? err.message : 'שגיאה בעיבוד אחרי-שיחה'
      });
      throw err;
    }
  }

  public getWrapUpForTenant(tenantId: string, callId: string): PostCallWrapUpResult | null {
    return this.latestByCallKey.get(`${tenantId}:${callId}`) ?? null;
  }

  public listWrapUpsForTenant(tenantId: string): PostCallWrapUpResult[] {
    const out: PostCallWrapUpResult[] = [];
    for (const wrap of this.latestByCallKey.values()) {
      if (wrap.tenantId === tenantId) {
        out.push(wrap);
      }
    }
    return out.sort((a, b) => b.generatedAtIso.localeCompare(a.generatedAtIso));
  }

  public getJobForTenant(tenantId: string, jobId: string): PostCallJobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job || job.tenantId !== tenantId) {
      return null;
    }
    return job;
  }

  /**
   * מחיקת שיחה ונתוני אחרי-שיחה מיידית ומבודדת לפי דייר (AC-28).
   */
  public deleteWrapUpForTenant(tenantId: string, callId: string): boolean {
    const key = `${tenantId}:${callId}`;
    const existed = this.latestByCallKey.delete(key);
    for (const [jobId, record] of this.jobs.entries()) {
      if (record.tenantId === tenantId && record.callId === callId) {
        this.jobs.delete(jobId);
      }
    }
    return existed;
  }
}
