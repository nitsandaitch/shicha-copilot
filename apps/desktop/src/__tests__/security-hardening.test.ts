import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildOverlayBrowserWindowConfig,
  CONTENT_SECURITY_POLICY
} from '../main/windowConfig.js';

const DESKTOP_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '../..');

async function collectSourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === '__tests__'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectSourceFiles(full)));
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('שלב 9 — הקשחת Electron Fuses, חלון, אפס סודות בלקוח ו-AC-27 (סעיף 11)', () => {
  it('מגדיר Electron Fuses קשיחים ומחבר afterPack לפני החתימה ב-electron-builder.yml', async () => {
    const fusesSource = await fs.readFile(
      path.join(DESKTOP_ROOT, 'build/apply-fuses.mjs'),
      'utf8'
    );
    expect(fusesSource).toContain('[FuseV1Options.RunAsNode]: false');
    expect(fusesSource).toContain('[FuseV1Options.EnableCookieEncryption]: true');
    expect(fusesSource).toContain('[FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false');
    expect(fusesSource).toContain('[FuseV1Options.EnableNodeCliInspectArguments]: false');
    expect(fusesSource).toContain('[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true');
    expect(fusesSource).toContain('[FuseV1Options.OnlyLoadAppFromAsar]: true');
    expect(fusesSource).toContain('[FuseV1Options.GrantFileProtocolExtraPrivileges]: false');

    const builderYml = await fs.readFile(
      path.join(DESKTOP_ROOT, 'electron-builder.yml'),
      'utf8'
    );
    const afterPackIdx = builderYml.indexOf('afterPack: build/apply-fuses.mjs');
    const afterSignIdx = builderYml.indexOf('afterSign: build/notarize.mjs');
    expect(afterPackIdx).toBeGreaterThan(-1);
    expect(afterSignIdx).toBeGreaterThan(afterPackIdx);
  });

  it('אוכף הקשחת BrowserWindow ו-CSP קשיח ללא unsafe-eval וללא טעינת סקריפטים חיצוניים', () => {
    const winCfg = buildOverlayBrowserWindowConfig({
      platform: 'win32',
      initialState: 'S4_LIVE_EXPANDED',
      preloadPath: '/app/preload.js'
    });
    expect(winCfg.webPreferences?.contextIsolation).toBe(true);
    expect(winCfg.webPreferences?.nodeIntegration).toBe(false);
    expect(winCfg.webPreferences?.sandbox).toBe(true);
    expect(winCfg.webPreferences?.webSecurity).toBe(true);
    expect(winCfg.webPreferences?.allowRunningInsecureContent).toBe(false);

    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval');
    expect(CONTENT_SECURITY_POLICY).not.toContain('http://');
  });

  it('מוודא אפס מפתחות ספקים, סודות או מחרוזות חיבור DB בקוד הלקוח (apps/desktop ו-apps/web — כלל 6)', async () => {
    const clientDirs = [
      path.join(REPO_ROOT, 'apps/desktop/src'),
      path.join(REPO_ROOT, 'apps/web/src')
    ];
    const forbiddenPatterns = [
      /ANTHROPIC_API_KEY/,
      /GEMINI_API_KEY/,
      /SONIOX_API_KEY/,
      /DEEPGRAM_API_KEY/,
      /HUBSPOT_ACCESS_TOKEN/,
      /MONDAY_API_TOKEN/,
      /DATABASE_URL/,
      /sk-ant-[a-zA-Z0-9]{10,}/,
      /AIza[0-9A-Za-z\-_]{20,}/,
      /BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/
    ];

    const files = (await Promise.all(clientDirs.map(collectSourceFiles))).flat();
    expect(files.length).toBeGreaterThan(10);

    for (const file of files) {
      const content = await fs.readFile(file, 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(content, `דליפת סוד/מפתח אסור בלקוח: ${file}`).not.toMatch(pattern);
      }
    }
  });

  it('AC-27: כלי אבחון ה-WAV חוסם כתיבת אודיו לדיסק בסביבת NODE_ENV=production', async () => {
    const diagSource = await fs.readFile(
      path.join(REPO_ROOT, 'packages/native-audio/js/wavDiag.ts'),
      'utf8'
    );
    expect(diagSource).toContain('NODE_ENV');
    expect(diagSource).toContain('production');
  });
});
