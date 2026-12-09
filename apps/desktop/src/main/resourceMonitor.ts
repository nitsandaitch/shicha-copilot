export interface ResourceSample {
  readonly timestampMs: number;
  readonly cpuPercent: number;
  readonly rssMb: number;
}

export interface ResourceBudgetReport {
  readonly sampleCount: number;
  readonly avgCpuPercent: number;
  readonly maxCpuPercent: number;
  readonly avgRssMb: number;
  readonly maxRssMb: number;
  readonly cpuTargetPct: number;
  readonly ramTargetMb: number;
  readonly withinAc30Budget: boolean;
}

/**
 * מנטר תקציב משאבים לשיחות של 30 דקות (AC-30: CPU ממוצע <= 5%, RAM <= 350MB).
 */
export class ResourceBudgetMonitor {
  private readonly cpuTargetPct: number;
  private readonly ramTargetMb: number;
  private readonly samples: ResourceSample[] = [];
  private lastCpuUsage: NodeJS.CpuUsage | null = null;
  private lastHrMs: number | null = null;

  constructor(options?: { readonly cpuTargetPct?: number; readonly ramTargetMb?: number }) {
    this.cpuTargetPct = options?.cpuTargetPct ?? 5;
    this.ramTargetMb = options?.ramTargetMb ?? 350;
  }

  public recordSample(sample: ResourceSample): void {
    this.samples.push(sample);
  }

  public sampleCurrentProcess(): ResourceSample {
    const nowMs = Date.now();
    const mem = process.memoryUsage();
    const rssMb = Number((mem.rss / (1024 * 1024)).toFixed(1));
    const usage = process.cpuUsage();

    let cpuPercent = 0;
    if (this.lastCpuUsage && this.lastHrMs !== null) {
      const elapsedMs = Math.max(1, nowMs - this.lastHrMs);
      const deltaMicros =
        usage.user - this.lastCpuUsage.user + (usage.system - this.lastCpuUsage.system);
      cpuPercent = Number(((deltaMicros / 1000 / elapsedMs) * 100).toFixed(2));
    }
    this.lastCpuUsage = usage;
    this.lastHrMs = nowMs;

    const sample: ResourceSample = { timestampMs: nowMs, cpuPercent, rssMb };
    this.recordSample(sample);
    return sample;
  }

  public getReport(): ResourceBudgetReport {
    if (this.samples.length === 0) {
      return {
        sampleCount: 0,
        avgCpuPercent: 0,
        maxCpuPercent: 0,
        avgRssMb: 0,
        maxRssMb: 0,
        cpuTargetPct: this.cpuTargetPct,
        ramTargetMb: this.ramTargetMb,
        withinAc30Budget: true
      };
    }

    const sumCpu = this.samples.reduce((acc, s) => acc + s.cpuPercent, 0);
    const sumRss = this.samples.reduce((acc, s) => acc + s.rssMb, 0);
    const maxCpuPercent = Math.max(...this.samples.map((s) => s.cpuPercent));
    const maxRssMb = Math.max(...this.samples.map((s) => s.rssMb));
    const avgCpuPercent = Number((sumCpu / this.samples.length).toFixed(2));
    const avgRssMb = Number((sumRss / this.samples.length).toFixed(1));

    return {
      sampleCount: this.samples.length,
      avgCpuPercent,
      maxCpuPercent,
      avgRssMb,
      maxRssMb,
      cpuTargetPct: this.cpuTargetPct,
      ramTargetMb: this.ramTargetMb,
      withinAc30Budget: avgCpuPercent <= this.cpuTargetPct && maxRssMb <= this.ramTargetMb
    };
  }
}
