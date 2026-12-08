import type { SuggestionType } from '@shicha/shared';

export interface RateLimitCheckInput {
  readonly kind: SuggestionType;
  readonly priority: number;
  readonly topicKey: string;
  readonly isAskAi: boolean;
  readonly nowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly reason?: 'rate_limited_8s' | 'duplicate_topic';
}

/**
 * מדרג כרטיסים ומגביל קצב (סעיף 4.5 ו-6.4.1 ב-PRD):
 * - מינימום 8 שניות בין כרטיסים חיים (למניעת הצפה קוגניטיבית של הנציג)
 * - מניעת כפילות של אותו נושא (topicKey) בתוך חלון של 25 שניות
 * - עקיפה מלאה לבקשות Ask AI ידניות (AC-16) וכן עקיפת עדיפות ל-Instant Cue דחוף
 */
export class CardRanker {
  private readonly minIntervalMs: number;
  private readonly dedupeWindowMs: number;
  private lastCardTsMs = -Infinity;
  private lastCardPriority = 0;
  private readonly recentTopics = new Map<string, number>();

  public constructor(options?: { readonly minIntervalMs?: number; readonly dedupeWindowMs?: number }) {
    this.minIntervalMs = options?.minIntervalMs ?? 8_000;
    this.dedupeWindowMs = options?.dedupeWindowMs ?? 25_000;
  }

  public canEmit(input: RateLimitCheckInput): RateLimitDecision {
    // AC-16: Ask AI עוקף את כל מגבלות הקצב והכפילות
    if (input.isAskAi || input.kind === 'ask_ai_answer') {
      return { allowed: true };
    }

    const lastTopicTs = this.recentTopics.get(input.topicKey);
    if (lastTopicTs !== undefined && input.nowMs - lastTopicTs < this.dedupeWindowMs) {
      return { allowed: false, reason: 'duplicate_topic' };
    }

    const elapsed = input.nowMs - this.lastCardTsMs;
    if (elapsed < this.minIntervalMs) {
      // Instant Cue בעדיפות 100 יכול לעקוף כרטיס חלש יותר (למשל playbook_gap)
      const isUrgentOverride = input.kind === 'cue' && input.priority > this.lastCardPriority + 20;
      if (!isUrgentOverride) {
        return { allowed: false, reason: 'rate_limited_8s' };
      }
    }

    return { allowed: true };
  }

  public recordEmitted(input: {
    readonly kind: SuggestionType;
    readonly priority: number;
    readonly topicKey: string;
    readonly isAskAi: boolean;
    readonly nowMs: number;
  }): void {
    if (input.isAskAi || input.kind === 'ask_ai_answer') {
      return;
    }
    this.lastCardTsMs = input.nowMs;
    this.lastCardPriority = input.priority;
    this.recentTopics.set(input.topicKey, input.nowMs);
  }
}
