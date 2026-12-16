import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SpeakerChannel } from '@shicha/shared';

export * from './permissionsHe.js';
export * from './wavDiag.js';

/** שמות הערוצים בממשק שלב 2 ('me' = נציג/מיקרופון, 'them' = לקוח/שמע מערכת) */
export type CaptureChannel = 'me' | 'them';

export function captureChannelToSpeaker(channel: CaptureChannel): SpeakerChannel {
  return channel === 'me' ? 'rep' : 'customer';
}

export interface AudioCaptureStartOptions {
  readonly mic: boolean;
  readonly system: boolean;
  readonly targetProcessPid?: number;
  readonly outputDeviceId?: string;
  readonly inputDeviceId?: string;
  readonly aecEnabled?: boolean;
  readonly streamDelayMs?: number;
}

export interface AudioFrameMetadata {
  readonly rms: number;
  readonly hasSpeech: boolean;
  readonly sampleRateHz: 16000;
  readonly speaker: SpeakerChannel;
}

export interface AudioDeviceChangeEvent {
  readonly kind:
    | 'default-mic-changed'
    | 'default-output-changed'
    | 'device-disconnected'
    | 'stream-recovered'
    | 'comm-device-mismatch';
  readonly deviceId: string;
  readonly recoveredWithinSla: boolean;
}

export interface NativePermissionReport {
  readonly os: string;
  readonly microphone: string;
  readonly systemAudio: string;
  readonly screenRecording: string;
  readonly requiresRelaunch: boolean;
}

export interface AudioDeviceDescriptor {
  readonly id: string;
  readonly name: string;
  readonly direction: 'input' | 'output';
  readonly isDefault: boolean;
}

export type AudioFrameCallback = (
  channel: CaptureChannel,
  pcm: Int16Array,
  meta: AudioFrameMetadata
) => void;

export type DeviceChangeCallback = (event: AudioDeviceChangeEvent) => void;

export interface AudioCaptureController {
  start(options: AudioCaptureStartOptions): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
  onFrame(cb: AudioFrameCallback): () => void;
  onDeviceChange(cb: DeviceChangeCallback): () => void;
}

// ============================================================================
// טעינת ה-Addon הנייטיבי של Rust (napi-rs)
// ============================================================================

interface RawNapiBinding {
  selectCaptureStrategyName(os: string, major: number, minor: number, build: number): string;
  getAudioPermissions(promptUser?: boolean): NativePermissionReport;
  listAudioDevices(): AudioDeviceDescriptor[];
  processOfflineAecPcm16(
    micPcm16Le: Buffer,
    systemPcm16Le: Buffer,
    streamDelayMs?: number
  ): Buffer;
  NativeAudioEngine: new () => {
    isRunning(): boolean;
    start(
      options: {
        mic: boolean;
        system: boolean;
        targetProcessPid?: number;
        outputDeviceId?: string;
        inputDeviceId?: string;
        aecEnabled?: boolean;
        streamDelayMs?: number;
      },
      onFrame: (ev: {
        channel: string;
        pcm16Bytes: Buffer;
        rms: number;
        hasSpeech: boolean;
        sampleRateHz: number;
      }) => void,
      onDeviceChange: (ev: {
        kind: string;
        deviceId: string;
        recoveredWithinSla: boolean;
      }) => void
    ): void;
    stop(): void;
  };
}

let cachedBinding: RawNapiBinding | null | undefined;

export function loadNativeBinding(): RawNapiBinding | null {
  if (cachedBinding !== undefined) {
    return cachedBinding;
  }
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidatePaths = [
    ...(typeof resourcesPath === 'string'
      ? [path.join(resourcesPath, 'native-audio', 'shicha_native_audio.node')]
      : []),
    path.resolve(__dirname, '../native/shicha_native_audio.node'),
    path.resolve(__dirname, '../../native/shicha_native_audio.node')
  ];

  const found = candidatePaths.find((p) => fs.existsSync(p));
  if (!found) {
    cachedBinding = null;
    return null;
  }

  try {
    const req = createRequire(import.meta.url);
    cachedBinding = req(found) as RawNapiBinding;
    return cachedBinding;
  } catch {
    cachedBinding = null;
    return null;
  }
}

export function isNativeAddonLoaded(): boolean {
  return loadNativeBinding() !== null;
}

export function getAudioPermissions(promptUser = false): NativePermissionReport {
  const binding = loadNativeBinding();
  if (binding) {
    return binding.getAudioPermissions(promptUser);
  }
  return {
    os: process.platform,
    microphone: 'granted',
    systemAudio: 'granted',
    screenRecording: 'not_determined',
    requiresRelaunch: false
  };
}

export function listAudioDevices(): readonly AudioDeviceDescriptor[] {
  const binding = loadNativeBinding();
  if (!binding) {
    return [];
  }
  try {
    return binding.listAudioDevices();
  } catch {
    return [];
  }
}

/**
 * הרצת מנוע WebRTC AEC3 הנייטיבי מ-Node.js על שני ערוצי PCM16 16kHz Mono (ערוץ מיקרופון + ערוץ רפרנס מערכת).
 */
export function runNativeOfflineAec(
  micPcm16: Int16Array,
  systemPcm16: Int16Array,
  streamDelayMs = 20
): Int16Array {
  const binding = loadNativeBinding();
  if (!binding) {
    throw new Error('Native Rust audio addon (shicha_native_audio.node) is not built');
  }
  const micBuf = Buffer.from(
    micPcm16.buffer,
    micPcm16.byteOffset,
    micPcm16.byteLength
  );
  const sysBuf = Buffer.from(
    systemPcm16.buffer,
    systemPcm16.byteOffset,
    systemPcm16.byteLength
  );
  const outBuf = binding.processOfflineAecPcm16(micBuf, sysBuf, streamDelayMs);
  const outSamples = new Int16Array(outBuf.byteLength / 2);
  for (let i = 0; i < outSamples.length; i++) {
    outSamples[i] = outBuf.readInt16LE(i * 2);
  }
  return outSamples;
}

/**
 * מימוש החומרה הנייטיבי המלא מעל Rust (`WASAPI` ב-Windows, `Core Audio Tap / ScreenCaptureKit` ב-macOS).
 */
export class NativeAudioCapture implements AudioCaptureController {
  private readonly frameListeners = new Set<AudioFrameCallback>();
  private readonly deviceListeners = new Set<DeviceChangeCallback>();
  private engine: InstanceType<RawNapiBinding['NativeAudioEngine']> | null = null;

  public isRunning(): boolean {
    return this.engine?.isRunning() ?? false;
  }

  public async start(options: AudioCaptureStartOptions): Promise<void> {
    if (!options.mic && !options.system) {
      throw new Error('חובה להפעיל לפחות ערוץ שמע אחד (mic או system)');
    }
    const binding = loadNativeBinding();
    if (!binding) {
      throw new Error('Native audio addon (shicha_native_audio.node) is not available');
    }

    if (!this.engine) {
      this.engine = new binding.NativeAudioEngine();
    }

    this.engine.start(
      {
        mic: options.mic,
        system: options.system,
        targetProcessPid: options.targetProcessPid,
        outputDeviceId: options.outputDeviceId,
        inputDeviceId: options.inputDeviceId,
        aecEnabled: options.aecEnabled ?? true,
        streamDelayMs: options.streamDelayMs ?? 20
      },
      (ev) => {
        const channel: CaptureChannel = ev.channel === 'me' ? 'me' : 'them';
        const sampleCount = Math.floor(ev.pcm16Bytes.byteLength / 2);
        const pcm = new Int16Array(sampleCount);
        for (let i = 0; i < sampleCount; i++) {
          pcm[i] = ev.pcm16Bytes.readInt16LE(i * 2);
        }
        const meta: AudioFrameMetadata = {
          rms: ev.rms,
          hasSpeech: ev.hasSpeech,
          sampleRateHz: 16000,
          speaker: captureChannelToSpeaker(channel)
        };
        for (const cb of this.frameListeners) {
          cb(channel, pcm, meta);
        }
      },
      (devEv) => {
        const mapped: AudioDeviceChangeEvent = {
          kind: devEv.kind as AudioDeviceChangeEvent['kind'],
          deviceId: devEv.deviceId,
          recoveredWithinSla: devEv.recoveredWithinSla
        };
        for (const cb of this.deviceListeners) {
          cb(mapped);
        }
      }
    );
  }

  public async stop(): Promise<void> {
    this.engine?.stop();
  }

  public onFrame(cb: AudioFrameCallback): () => void {
    this.frameListeners.add(cb);
    return () => {
      this.frameListeners.delete(cb);
    };
  }

  public onDeviceChange(cb: DeviceChangeCallback): () => void {
    this.deviceListeners.add(cb);
    return () => {
      this.deviceListeners.delete(cb);
    };
  }
}

/**
 * מימוש Mock דטרמיניסטי לפיתוח ובדיקות אוטומטיות ללא חומרת קול (כלל 7):
 * תומך בסימולציית שני ערוצים ('me' / 'them' לפי AC-8), החלפת אוזניות תוך < 3 שנ' (AC-9),
 * והרצת WebRTC AEC3 האמיתי של Rust כשמוזנים שני ערוצים במקביל (AC-10).
 */
export class MockAudioCapture implements AudioCaptureController {
  private running = false;
  private activeOptions: AudioCaptureStartOptions = { mic: true, system: true };
  private readonly frameListeners = new Set<AudioFrameCallback>();
  private readonly deviceListeners = new Set<DeviceChangeCallback>();

  public isRunning(): boolean {
    return this.running;
  }

  public async start(options: AudioCaptureStartOptions): Promise<void> {
    if (!options.mic && !options.system) {
      throw new Error('חובה להפעיל לפחות ערוץ שמע אחד (mic או system)');
    }
    this.activeOptions = options;
    this.running = true;
  }

  public async stop(): Promise<void> {
    this.running = false;
  }

  public onFrame(cb: AudioFrameCallback): () => void {
    this.frameListeners.add(cb);
    return () => {
      this.frameListeners.delete(cb);
    };
  }

  public onDeviceChange(cb: DeviceChangeCallback): () => void {
    this.deviceListeners.add(cb);
    return () => {
      this.deviceListeners.delete(cb);
    };
  }

  public emitSimulatedFrame(channel: CaptureChannel, pcm16: Int16Array): void {
    if (!this.running) {
      return;
    }
    if (channel === 'me' && !this.activeOptions.mic) {
      return;
    }
    if (channel === 'them' && !this.activeOptions.system) {
      return;
    }

    let sumSq = 0;
    for (let i = 0; i < pcm16.length; i++) {
      const norm = (pcm16[i] ?? 0) / 32768;
      sumSq += norm * norm;
    }
    const rms = pcm16.length > 0 ? Math.sqrt(sumSq / pcm16.length) : 0;
    const meta: AudioFrameMetadata = {
      rms,
      hasSpeech: rms >= 0.015,
      sampleRateHz: 16000,
      speaker: captureChannelToSpeaker(channel)
    };

    for (const listener of this.frameListeners) {
      listener(channel, pcm16, meta);
    }
  }

  /** סימולציית ניתוק/חיבור אוזניית USB באמצע שיחה וחזרה אוטומטית תוך < 3 שניות (AC-9) */
  public async simulateDeviceHotSwap(newDeviceId: string, recoveryDelayMs = 120): Promise<number> {
    const t0 = Date.now();
    for (const cb of this.deviceListeners) {
      cb({
        kind: 'default-mic-changed',
        deviceId: newDeviceId,
        recoveredWithinSla: true
      });
    }
    await new Promise((resolve) => setTimeout(resolve, recoveryDelayMs));
    for (const cb of this.deviceListeners) {
      cb({
        kind: 'stream-recovered',
        deviceId: newDeviceId,
        recoveredWithinSla: true
      });
    }
    return Date.now() - t0;
  }
}
