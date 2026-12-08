import type { STTProvider, STTSessionConfig, STTStream } from '@shicha/shared';

export interface FailoverEvent {
  readonly channel: STTSessionConfig['channel'];
  readonly from: string;
  readonly to: string;
  readonly reason: string;
}

/**
 * עוטף ספק ראשי + גיבוי (סעיף 6.3 ב-PRD: retry/failover):
 * - כשל בחיבור הראשי → פתיחה מיידית מול הגיבוי
 * - כשל באמצע זרם → מעבר לגיבוי תוך שמירת עד bufferMs של שמע אחרון כדי לא לאבד מילים
 */
export class FailoverSTTProvider implements STTProvider {
  public readonly name: string;

  public constructor(
    private readonly primary: STTProvider,
    private readonly fallback: STTProvider | null,
    private readonly onFailover?: (event: FailoverEvent) => void,
    private readonly bufferMs = 2000
  ) {
    this.name = fallback ? `${primary.name}→${fallback.name}` : primary.name;
  }

  public async startStream(config: STTSessionConfig): Promise<STTStream> {
    const fallback = this.fallback;
    const maxBufferBytes = Math.floor((this.bufferMs / 1000) * 16000 * 2);
    const ring: Uint8Array[] = [];
    let ringBytes = 0;
    let active: STTStream | null = null;
    let switching: Promise<void> | null = null;
    let usingFallback = false;
    let closed = false;

    const remember = (chunk: Uint8Array): void => {
      ring.push(chunk);
      ringBytes += chunk.byteLength;
      while (ringBytes > maxBufferBytes && ring.length > 0) {
        ringBytes -= ring.shift()!.byteLength;
      }
    };

    const switchToFallback = (reason: string): void => {
      if (!fallback || usingFallback || closed) {
        config.onError?.(new Error(reason));
        return;
      }
      usingFallback = true;
      const old = active;
      active = null;
      void old?.close().catch(() => undefined);
      this.onFailover?.({
        channel: config.channel,
        from: this.primary.name,
        to: fallback.name,
        reason
      });
      switching = fallback
        .startStream({ ...config, onError: (e) => config.onError?.(e) })
        .then((s) => {
          active = s;
          for (const chunk of ring) {
            s.sendPcm16(chunk);
          }
        })
        .catch((e: unknown) => {
          config.onError?.(e instanceof Error ? e : new Error(String(e)));
        })
        .finally(() => {
          switching = null;
        });
    };

    try {
      active = await this.primary.startStream({
        ...config,
        onError: (e) => switchToFallback(e.message)
      });
    } catch (e) {
      if (!fallback) {
        throw e;
      }
      switchToFallback(e instanceof Error ? e.message : String(e));
      await switching;
    }

    return {
      sendPcm16(chunk: Uint8Array): void {
        if (closed) {
          return;
        }
        remember(chunk);
        active?.sendPcm16(chunk);
      },
      async close(): Promise<void> {
        closed = true;
        if (switching) {
          await switching;
        }
        await active?.close();
      }
    };
  }
}
