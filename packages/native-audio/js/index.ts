import type { SpeakerChannel } from '@shicha/shared';

export interface AudioCaptureStartOptions {
  readonly mic: boolean;
  readonly system: boolean;
  readonly targetProcessPid?: number;
}

export interface AudioDeviceChangeEvent {
  readonly kind: 'default-mic-changed' | 'default-output-changed' | 'device-disconnected';
  readonly deviceName: string;
}

export type AudioFrameCallback = (channel: SpeakerChannel, pcm16: Int16Array) => void;
export type DeviceChangeCallback = (event: AudioDeviceChangeEvent) => void;

/**
 * חוזה JS ללכידת שמע נייטיבית (שלב 2 יחבר את ה-addon של napi-rs;
 * בשלב 0 מסופק MockAudioCapture לבדיקות CI ללא חומרת קול).
 */
export class MockAudioCapture {
  private running = false;
  private frameListeners: AudioFrameCallback[] = [];
  private deviceListeners: DeviceChangeCallback[] = [];

  public isRunning(): boolean {
    return this.running;
  }

  public async start(options: AudioCaptureStartOptions): Promise<void> {
    if (!options.mic && !options.system) {
      throw new Error('חובה להפעיל לפחות ערוץ שמע אחד (mic או system)');
    }
    this.running = true;
  }

  public async stop(): Promise<void> {
    this.running = false;
  }

  public onFrame(cb: AudioFrameCallback): () => void {
    this.frameListeners.push(cb);
    return () => {
      this.frameListeners = this.frameListeners.filter((fn) => fn !== cb);
    };
  }

  public onDeviceChange(cb: DeviceChangeCallback): () => void {
    this.deviceListeners.push(cb);
    return () => {
      this.deviceListeners = this.deviceListeners.filter((fn) => fn !== cb);
    };
  }

  public emitSimulatedFrame(channel: SpeakerChannel, pcm16: Int16Array): void {
    if (!this.running) {
      return;
    }
    for (const listener of this.frameListeners) {
      listener(channel, pcm16);
    }
  }
}
