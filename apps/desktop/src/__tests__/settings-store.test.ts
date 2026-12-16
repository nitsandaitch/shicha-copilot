import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DesktopSettingsStore, httpUrlToLiveWsUrl } from '../main/settingsStore.js';

describe('DesktopSettingsStore — הגדרות שרת והתקן שמע עצמאי ל-Windows/macOS', () => {
  it('ממיר כתובת HTTP/HTTPS לכתובת WebSocket חיה (/ws/live)', () => {
    expect(httpUrlToLiveWsUrl('http://127.0.0.1:4000')).toBe('ws://127.0.0.1:4000/ws/live');
    expect(httpUrlToLiveWsUrl('https://api.shicha.co.il/')).toBe('wss://api.shicha.co.il/ws/live');
  });

  it('שומר וטוען מחדש כתובת Gateway, כתובת Dashboard ומזהה אוזנייה מהדיסק', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shicha-settings-'));
    const filePath = path.join(tmpDir, 'server-settings.json');
    try {
      const store = new DesktopSettingsStore(filePath);
      store.update({
        gatewayHttpUrl: 'https://gateway.callcenter.co.il/',
        dashboardUrl: 'https://dash.callcenter.co.il/',
        outputDeviceId: 'jabra-engage-65-comm'
      });

      const reloaded = new DesktopSettingsStore(filePath);
      expect(reloaded.get()).toEqual({
        gatewayHttpUrl: 'https://gateway.callcenter.co.il',
        dashboardUrl: 'https://dash.callcenter.co.il',
        outputDeviceId: 'jabra-engage-65-comm'
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
