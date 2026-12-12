import { spawn } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const GATEWAY_URL = 'http://127.0.0.1:4000';
const GATEWAY_WS_URL = 'ws://127.0.0.1:4000/ws/live';
const DASHBOARD_URL = 'http://127.0.0.1:3000';
const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const children = [];

function startChild(label, args, extraEnv = {}) {
  const child = spawn(pnpmCmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv }
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${label}] exited with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

async function waitForUrl(url, label, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await globalThis.fetch(url);
      if (res.ok) {
        console.log(`[shicha] ✓ ${label} ready at ${url}`);
        return;
      }
    } catch {
      // ממתין שהשרת יעלה
    }
    await sleep(500);
  }
  throw new Error(`Timeout waiting for ${label} at ${url}`);
}

function shutdownAll() {
  for (const ch of children) {
    if (!ch.killed) {
      ch.kill('SIGTERM');
    }
  }
}

process.once('SIGINT', () => {
  shutdownAll();
  process.exit(0);
});
process.once('SIGTERM', () => {
  shutdownAll();
  process.exit(0);
});

function runSyncStep(label, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(pnpmCmd, args, { stdio: 'inherit', env: process.env });
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`[${label}] exited with code ${code ?? 'unknown'}`));
      }
    });
    child.on('error', reject);
  });
}

async function main() {
  console.log('[shicha] מפעיל את המערכת המלאה: Gateway (:4000) + מרכז בקרה (:3000) + חלון צף...');

  await runSyncStep('gateway-build', ['--filter', '@shicha/gateway', 'build']);
  startChild('gateway', ['--filter', '@shicha/gateway', 'start']);
  await waitForUrl(`${GATEWAY_URL}/health`, 'Gateway');

  startChild('web', ['--filter', '@shicha/web', 'dev'], {
    NEXT_PUBLIC_GATEWAY_URL: GATEWAY_URL
  });
  await waitForUrl(DASHBOARD_URL, 'Control Center');

  const desktop = startChild('desktop', ['--filter', '@shicha/desktop', 'start'], {
    SHICHA_GATEWAY_WS_URL: GATEWAY_WS_URL,
    SHICHA_GATEWAY_HTTP_URL: GATEWAY_URL,
    SHICHA_DASHBOARD_URL: DASHBOARD_URL
  });

  desktop.on('exit', () => {
    shutdownAll();
    process.exit(0);
  });
}

void main().catch((err) => {
  console.error('[shicha] שגיאה בהפעלה:', err);
  shutdownAll();
  process.exit(1);
});
