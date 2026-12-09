import crypto from 'node:crypto';
import type { WebhookDelivery, WebhookEventType } from '@shicha/shared';

export interface WebhookDispatchTarget {
  readonly subscriptionId: string;
  readonly tenantId: string;
  readonly targetUrl: string;
  readonly secret: string;
}

export interface WebhookDispatcherOptions {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  /** מיועד לבדיקות אוטומטיות מול שרת מקומי בלבד — כבוי כברירת מחדל להגנת SSRF */
  readonly allowPrivateNetwork?: boolean;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /^0\.0\.0\.0$/
];

export function signWebhookPayload(secret: string, rawBody: string): string {
  const digest = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string
): boolean {
  const expected = signWebhookPayload(secret, rawBody);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * מנוע שליחת Webhooks יוצאים חתומים ב-HMAC-SHA256 עם הגנת SSRF (סעיף 7.2).
 */
export class WebhookDispatcher {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly allowPrivateNetwork: boolean;

  constructor(options: WebhookDispatcherOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 8_000;
    this.allowPrivateNetwork = options.allowPrivateNetwork ?? false;
  }

  public async dispatch(
    target: WebhookDispatchTarget,
    event: WebhookEventType,
    payload: Record<string, unknown>
  ): Promise<WebhookDelivery> {
    const deliveryId = `whd_${crypto.randomBytes(6).toString('hex')}`;
    const attemptedAtIso = new Date().toISOString();

    try {
      this.assertAllowedUrl(target.targetUrl);
    } catch (err) {
      return {
        id: deliveryId,
        subscriptionId: target.subscriptionId,
        tenantId: target.tenantId,
        event,
        status: 'failed',
        errorHe: err instanceof Error ? err.message : 'כתובת Webhook חסומה',
        attemptedAtIso
      };
    }

    const rawBody = JSON.stringify({
      deliveryId,
      event,
      tenantId: target.tenantId,
      sentAtIso: attemptedAtIso,
      data: payload
    });
    const signature = signWebhookPayload(target.secret, rawBody);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(target.targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shicha-Event': event,
          'X-Shicha-Delivery-Id': deliveryId,
          'X-Shicha-Signature': signature
        },
        body: rawBody,
        signal: controller.signal
      });
      if (!res.ok) {
        return {
          id: deliveryId,
          subscriptionId: target.subscriptionId,
          tenantId: target.tenantId,
          event,
          status: 'failed',
          httpStatus: res.status,
          errorHe: `שרת היעד החזיר שגיאה (HTTP ${res.status})`,
          attemptedAtIso
        };
      }
      return {
        id: deliveryId,
        subscriptionId: target.subscriptionId,
        tenantId: target.tenantId,
        event,
        status: 'delivered',
        httpStatus: res.status,
        attemptedAtIso
      };
    } catch (err) {
      return {
        id: deliveryId,
        subscriptionId: target.subscriptionId,
        tenantId: target.tenantId,
        event,
        status: 'failed',
        errorHe: `שגיאת רשת בשליחת Webhook: ${err instanceof Error ? err.message : 'לא ידועה'}`,
        attemptedAtIso
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private assertAllowedUrl(rawUrl: string): void {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('כתובת Webhook חייבת להשתמש בפרוטוקול HTTP/HTTPS');
    }
    if (!this.allowPrivateNetwork) {
      const host = parsed.hostname.replace(/^\[|\]$/g, '');
      if (PRIVATE_HOST_PATTERNS.some((p) => p.test(host))) {
        throw new Error('כתובת פנימית/מקומית חסומה מטעמי אבטחת SSRF');
      }
    }
  }
}
