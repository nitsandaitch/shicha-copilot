import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { loadGatewayConfig } from './config.js';
import { startGatewayServer } from './server.js';

function loadDotEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env')
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) {
      continue;
    }
    const content = fs.readFileSync(file, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      const eq = line.indexOf('=');
      if (eq <= 0) {
        continue;
      }
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadGatewayConfig({
    JWT_SECRET:
      process.env['JWT_SECRET'] ??
      'dev-only-jwt-secret-replace-with-32-byte-random-key',
    ...process.env,
    GATEWAY_PORT: process.env['GATEWAY_PORT'] ?? process.env['PORT'] ?? '4000'
  });

  const server = await startGatewayServer({ config, logger: true });
  console.log(
    `[shicha-gateway] listening on ${server.address()} (WS: ${server.wsUrl()}, STT: ${config.STT_PROVIDER}→${config.STT_FALLBACK_PROVIDER}, LLM: ${config.LLM_PROVIDER})`
  );

  const shutdown = async (): Promise<void> => {
    await server.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

void main().catch((err: unknown) => {
  console.error('[shicha-gateway] failed to start:', err);
  process.exit(1);
});
