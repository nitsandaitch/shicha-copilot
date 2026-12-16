'use client';

import React, { useEffect, useState } from 'react';
import {
  createDemoDashboardApi,
  DashboardApiClient,
  type DashboardApiPort
} from '../api/dashboardApi.js';
import { DashboardApp } from './DashboardApp.js';

/**
 * מעטפת חכמה לדשבורד הארגוני:
 * כאשר מריצים מקומית (`localhost` / `127.0.0.1`) או מול `NEXT_PUBLIC_GATEWAY_URL`,
 * מתחברת אוטומטית ל-Gateway החי (`tenant_local`) כך שכל קובץ PDF/TXT/MD שמועלה
 * במרכז הבקרה זמין מיד בחלון הצף בזמן שיחה חיה!
 * בפריסה סטטית (כגון GitHub Pages) עוברת אוטומטית למצב הדגמה מקומי.
 */
export function LiveDashboardShell(): React.JSX.Element {
  const [api, setApi] = useState<DashboardApiPort | null>(null);
  const [orgNameHe, setOrgNameHe] = useState('החברה שלי');

  useEffect(() => {
    let cancelled = false;
    const rawConfigured = process.env.NEXT_PUBLIC_GATEWAY_URL?.trim();
    const configuredGateway = rawConfigured
      ? /^https?:\/\//i.test(rawConfigured)
        ? rawConfigured
        : `https://${rawConfigured}`
      : '';
    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const gatewayUrl = configuredGateway || (isLocalHost ? 'http://127.0.0.1:4000' : '');

    if (!gatewayUrl) {
      setApi(createDemoDashboardApi());
      setOrgNameHe('ארגון הדגמה (GitHub Pages)');
      return;
    }

    const fetchDevToken = async (): Promise<string> => {
      const res = await globalThis.fetch(`${gatewayUrl.replace(/\/+$/, '')}/auth/dev-token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sub: 'admin_desktop_local',
          tid: 'tenant_local',
          role: 'admin'
        })
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { token?: string };
      if (!data.token) {
        throw new Error('Missing token');
      }
      return data.token;
    };

    const connectLive = async (): Promise<void> => {
      try {
        let cachedToken = await fetchDevToken();
        let issuedAt = Date.now();
        const getToken = async (forceRefresh?: boolean): Promise<string> => {
          if (forceRefresh || Date.now() - issuedAt > 45 * 60_000) {
            cachedToken = await fetchDevToken();
            issuedAt = Date.now();
          }
          return cachedToken;
        };
        if (!cancelled) {
          setApi(
            new DashboardApiClient({
              baseUrl: gatewayUrl,
              getToken
            })
          );
          setOrgNameHe('הארגון שלי (מחובר ל-Gateway חי)');
        }
      } catch {
        if (!cancelled) {
          setApi(createDemoDashboardApi());
          setOrgNameHe('ארגון הדגמה (Gateway לא פעיל)');
        }
      }
    };

    void connectLive();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!api) {
    return (
      <div
        dir="rtl"
        lang="he"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          fontSize: 14,
          color: '#475569'
        }}
      >
        מתחבר למרכז הבקרה של «שיחה»...
      </div>
    );
  }

  return <DashboardApp api={api} orgNameHe={orgNameHe} initialTab="knowledge" />;
}
