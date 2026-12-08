import { describe, expect, it } from 'vitest';
import { MockAudioCapture } from '../index.js';

describe('@shicha/native-audio — חוזה לכידת שמע דו-ערוצית', () => {
  it('מפריד ערוצי rep ו-customer ומפסיק פליטה לאחר stop', async () => {
    const capture = new MockAudioCapture();
    const received: Array<{ channel: string; samples: number }> = [];

    capture.onFrame((channel, pcm) => {
      received.push({ channel, samples: pcm.length });
    });

    await capture.start({ mic: true, system: true });
    expect(capture.isRunning()).toBe(true);

    capture.emitSimulatedFrame('rep', new Int16Array(320));
    capture.emitSimulatedFrame('customer', new Int16Array(320));
    expect(received).toEqual([
      { channel: 'rep', samples: 320 },
      { channel: 'customer', samples: 320 }
    ]);

    await capture.stop();
    capture.emitSimulatedFrame('customer', new Int16Array(320));
    expect(received).toHaveLength(2);
  });
});
