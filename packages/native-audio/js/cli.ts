#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getAudioPermissions,
  isNativeAddonLoaded,
  listAudioDevices,
  NativeAudioCapture,
  runNativeOfflineAec,
  writeDevDiagnosticWav
} from './index.js';

function parseArg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1]!;
  }
  return fallback;
}

async function main(): Promise<void> {
  const env = process.env['NODE_ENV'] ?? 'development';
  if (env === 'production') {
    console.error('שגיאה (AC-27): כלי אבחון WAV חסום לחלוטין בסביבת production.');
    process.exit(1);
  }

  const mode = process.argv.includes('--live') ? 'live' : 'self-test';
  const durationSec = Math.max(1, Number.parseInt(parseArg('--seconds', '3'), 10));
  const outDir = parseArg('--out-dir', path.join(os.tmpdir(), 'shicha-audio-diag'));
  fs.mkdirSync(outDir, { recursive: true });

  console.log('=== «שיחה» · כלי אבחון שמע נייטיבי (מצב פיתוח בלבד) ===');
  console.log(`Native Rust Addon loaded: ${isNativeAddonLoaded()}`);
  console.log('OS Permissions:', getAudioPermissions(false));
  console.log('Detected Endpoints:', listAudioDevices().length);

  if (mode === 'self-test') {
    const sampleRate = 16_000;
    const totalSamples = sampleRate * durationSec;
    const delaySamples = 320; // 20ms speaker-to-mic acoustic echo delay

    const themCustomer = new Int16Array(totalSamples);
    const meWithEcho = new Int16Array(totalSamples);

    for (let n = 0; n < totalSamples; n++) {
      const t = n / sampleRate;
      const envWave = Math.abs(Math.sin(2 * Math.PI * 3 * t));
      const voice =
        0.55 * Math.sin(2 * Math.PI * 210 * t) +
        0.3 * Math.sin(2 * Math.PI * 420 * t) +
        0.15 * Math.sin(2 * Math.PI * 780 * t);
      themCustomer[n] = Math.round(envWave * voice * 16000);
      if (n >= delaySamples) {
        meWithEcho[n] = Math.round((themCustomer[n - delaySamples] ?? 0) * 0.45);
      }
    }

    const meCleaned = runNativeOfflineAec(meWithEcho, themCustomer, 20);
    const meFile = path.join(outDir, 'diag-me-clean-16k.wav');
    const themFile = path.join(outDir, 'diag-them-customer-16k.wav');

    writeDevDiagnosticWav(meFile, meCleaned, env);
    writeDevDiagnosticWav(themFile, themCustomer, env);

    console.log(`נכתבו קובצי אבחון WAV ב-16kHz Mono (מצב פיתוח בלבד):`);
    console.log(`  ערוץ "אני" (אחרי WebRTC AEC3): ${meFile}`);
    console.log(`  ערוץ "לקוח" (Loopback):        ${themFile}`);
    return;
  }

  // מצב Live מול חומרת המחשב המקומית
  const capture = new NativeAudioCapture();
  const meChunks: number[] = [];
  const themChunks: number[] = [];

  capture.onFrame((channel, pcm) => {
    const target = channel === 'me' ? meChunks : themChunks;
    for (let i = 0; i < pcm.length; i++) {
      target.push(pcm[i] ?? 0);
    }
  });

  capture.onDeviceChange((ev) => {
    console.log('[DeviceChange]', ev);
  });

  console.log(`מקליט ${durationSec} שניות משני הערוצים (mic + system)...`);
  await capture.start({ mic: true, system: true, aecEnabled: true });
  await new Promise((resolve) => setTimeout(resolve, durationSec * 1000));
  await capture.stop();

  const meFile = path.join(outDir, 'live-me-16k.wav');
  const themFile = path.join(outDir, 'live-them-16k.wav');
  writeDevDiagnosticWav(meFile, Int16Array.from(meChunks), env);
  writeDevDiagnosticWav(themFile, Int16Array.from(themChunks), env);
  console.log(`הסתיימה לכידת אבחון חיה:\n  ${meFile}\n  ${themFile}`);
}

void main();
