import fs from 'node:fs';

/**
 * כתיבת קובץ WAV (16kHz, 16-bit PCM, Mono) לצורכי אבחון בלבד במצב פיתוח (שלב 2).
 * אוכף באופן קשיח את כלל 6 ו-AC-27: חל איסור מוחלט לכתוב אודיו לדיסק בסביבת ייצור!
 */
export function encodeWavPcm16Mono(
  pcm16: Int16Array,
  sampleRateHz = 16_000
): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRateHz * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataByteLength = pcm16.length * 2;
  const buffer = Buffer.alloc(44 + dataByteLength);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataByteLength, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // AudioFormat = 1 (Linear PCM)
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRateHz, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataByteLength, 40);

  for (let i = 0; i < pcm16.length; i++) {
    buffer.writeInt16LE(pcm16[i] ?? 0, 44 + i * 2);
  }

  return buffer;
}

export function writeDevDiagnosticWav(
  filePath: string,
  pcm16: Int16Array,
  env: string = process.env['NODE_ENV'] ?? 'development'
): void {
  if (env === 'production') {
    throw new Error(
      'Forbidden (AC-27): Writing audio WAV files to disk is strictly disabled in production!'
    );
  }
  const wavBuffer = encodeWavPcm16Mono(pcm16, 16_000);
  fs.writeFileSync(filePath, wavBuffer);
}
