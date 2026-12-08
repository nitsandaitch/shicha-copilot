import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  captureChannelToSpeaker,
  getHebrewPermissionGuide,
  isNativeAddonLoaded,
  MockAudioCapture,
  runNativeOfflineAec,
  writeDevDiagnosticWav,
  type AudioDeviceChangeEvent
} from '../index.js';

describe('@shicha/native-audio — לכידה דו-ערוצית, החלפת התקן, WebRTC AEC3 וכלי WAV (AC-8,9,10,27)', () => {
  it('מפריד ערוצי me ("אני" / rep) ו-them ("לקוח" / customer) ב-16kHz PCM16 Mono (AC-8)', async () => {
    const capture = new MockAudioCapture();
    const received: Array<{
      channel: 'me' | 'them';
      speaker: string;
      samples: number;
      rate: number;
    }> = [];

    capture.onFrame((channel, pcm, meta) => {
      received.push({
        channel,
        speaker: meta.speaker,
        samples: pcm.length,
        rate: meta.sampleRateHz
      });
    });

    await capture.start({ mic: true, system: true });
    expect(capture.isRunning()).toBe(true);

    capture.emitSimulatedFrame('me', new Int16Array(320));
    capture.emitSimulatedFrame('them', new Int16Array(320));

    expect(received).toEqual([
      { channel: 'me', speaker: 'rep', samples: 320, rate: 16000 },
      { channel: 'them', speaker: 'customer', samples: 320, rate: 16000 }
    ]);
    expect(captureChannelToSpeaker('me')).toBe('rep');
    expect(captureChannelToSpeaker('them')).toBe('customer');

    await capture.stop();
    capture.emitSimulatedFrame('them', new Int16Array(320));
    expect(received).toHaveLength(2);
  });

  it('מתאושש מהחלפת אוזניות/התקן באמצע שיחה תוך פחות מ-3 שניות ללא הפלת הלכידה (AC-9)', async () => {
    const capture = new MockAudioCapture();
    const deviceEvents: AudioDeviceChangeEvent[] = [];
    capture.onDeviceChange((ev) => deviceEvents.push(ev));

    await capture.start({ mic: true, system: true });
    const elapsedMs = await capture.simulateDeviceHotSwap('usb-jabra-evolve2', 60);

    expect(elapsedMs).toBeLessThan(3000);
    expect(capture.isRunning()).toBe(true);
    expect(deviceEvents.map((e) => e.kind)).toEqual([
      'default-mic-changed',
      'stream-recovered'
    ]);
    expect(deviceEvents.every((e) => e.recoveredWithinSla)).toBe(true);
    await capture.stop();
  });

  it('מריץ את ה-Addon הנייטיבי של Rust (WebRTC AEC3) מ-Node.js ומבטל >= 95% מההד האקוסטי ברמקולים (AC-10)', () => {
    expect(isNativeAddonLoaded()).toBe(true);

    const sampleRate = 16_000;
    const totalSamples = sampleRate * 3; // 3 שניות
    const delaySamples = 320; // 20ms השהיית רמקול->מיקרופון

    const themCustomer = new Int16Array(totalSamples);
    const meWithEcho = new Int16Array(totalSamples);

    for (let n = 0; n < totalSamples; n++) {
      const t = n / sampleRate;
      const env = Math.abs(Math.sin(2 * Math.PI * 3 * t));
      const voice =
        0.55 * Math.sin(2 * Math.PI * 210 * t) +
        0.3 * Math.sin(2 * Math.PI * 420 * t) +
        0.15 * Math.sin(2 * Math.PI * 780 * t);
      themCustomer[n] = Math.round(env * voice * 16000);
      if (n >= delaySamples) {
        meWithEcho[n] = Math.round((themCustomer[n - delaySamples] ?? 0) * 0.45);
      }
    }

    const cleanedMe = runNativeOfflineAec(meWithEcho, themCustomer, 20);
    expect(cleanedMe.length).toBe(totalSamples);

    // מדידת אנרגיה במחצית השנייה לאחר התכנסות WebRTC AEC3
    const steadyOffset = Math.floor(totalSamples * 0.4);
    let rawEnergy = 0;
    let cleanEnergy = 0;
    for (let i = steadyOffset; i < totalSamples; i++) {
      const raw = meWithEcho[i] ?? 0;
      const clean = cleanedMe[i] ?? 0;
      rawEnergy += raw * raw;
      cleanEnergy += clean * clean;
    }

    const suppressionRatio = 1 - cleanEnergy / rawEnergy;
    expect(suppressionRatio).toBeGreaterThanOrEqual(0.95);
  });

  it('מספק מסכי הסבר והרשאות בעברית ל-Windows ול-macOS (13 מול 14.4+)', () => {
    const win11 = getHebrewPermissionGuide('win32', 22631);
    expect(win11.requiresScreenRecordingPermission).toBe(false);
    expect(win11.microphoneDeepLink).toBe('ms-settings:privacy-microphone');

    const mac15 = getHebrewPermissionGuide('darwin', 15);
    expect(mac15.captureMechanismLabelHe).toContain('Core Audio Process Tap');
    expect(mac15.requiresScreenRecordingPermission).toBe(false);

    const mac13 = getHebrewPermissionGuide('darwin', 13);
    expect(mac13.captureMechanismLabelHe).toContain('ScreenCaptureKit');
    expect(mac13.requiresScreenRecordingPermission).toBe(true);
    expect(mac13.requiresAppRestartAfterGrant).toBe(true);
  });

  it('כותב קובץ WAV תקין במצב dev בלבד וחוסם כתיבת אודיו לדיסק ב-production (AC-27, כלל 6)', () => {
    const tmpWav = path.join(os.tmpdir(), `shicha-diag-${Date.now()}.wav`);
    const pcm = new Int16Array(320).fill(1024);

    // חובה להיחסם ב-production
    expect(() => writeDevDiagnosticWav(tmpWav, pcm, 'production')).toThrow(/AC-27/);
    expect(fs.existsSync(tmpWav)).toBe(false);

    // מותר אך ורק ב-development לכלי האבחון
    writeDevDiagnosticWav(tmpWav, pcm, 'development');
    const bytes = fs.readFileSync(tmpWav);
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(bytes.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(bytes.readUInt32LE(24)).toBe(16000);
    expect(bytes.byteLength).toBe(44 + 320 * 2);

    fs.rmSync(tmpWav, { force: true });
  });
});
