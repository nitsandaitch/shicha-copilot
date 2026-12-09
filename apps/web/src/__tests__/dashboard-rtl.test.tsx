// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createDemoDashboardApi } from '../api/dashboardApi.js';
import { DashboardApp } from '../components/DashboardApp.js';

afterEach(() => {
  cleanup();
});

describe('שלב 7 — הדשבורד הארגוני בעברית ו-RTL (AC-22, AC-21, AC-28, AC-29)', () => {
  it('מרנדר RTL מלא בעברית ומאפשר סנכרון CRM, ייצוא DSAR, מעבר לאינטגרציות וצפייה ב-Audit Log', async () => {
    const api = createDemoDashboardApi();
    render(<DashboardApp api={api} orgNameHe="אלפא סיילס" />);

    const root = screen.getByTestId('dashboard-root');
    expect(root.getAttribute('dir')).toBe('rtl');
    expect(root.getAttribute('lang')).toBe('he');

    // טעינת שיחות וביצוע סנכרון CRM
    await waitFor(() => {
      expect(screen.getByTestId('call-row-call_demo_101')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('crm-sync-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-status').textContent).toContain('סונכרנה בהצלחה');
      expect(screen.getByTestId('crm-attempts-list').textContent).toContain('hubspot');
    });

    // ייצוא DSAR
    fireEvent.click(screen.getByTestId('export-dsar-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('dsar-export-preview').textContent).toContain('call_demo_101');
    });

    // מעבר ללשונית אינטגרציות ויומן
    fireEvent.click(screen.getByTestId('nav-tab-integrations'));
    await waitFor(() => {
      expect(screen.getByTestId('tab-panel-integrations').textContent).toContain('2026-09');
      expect(screen.getByTestId('tab-panel-integrations').textContent).toContain('2026-10');
      expect(screen.getByTestId('calendar-events-list').textContent).toContain('אלפא טכנולוגיות');
    });

    // מעבר ללשונית פרטיות ו-Audit Log + שמירת הגדרות
    fireEvent.click(screen.getByTestId('nav-tab-privacy'));
    await waitFor(() => {
      expect(screen.getByTestId('audit-log-table').textContent).toContain('crm.synced');
      expect(screen.getByTestId('audit-log-table').textContent).toContain('call.exported');
    });

    fireEvent.click(screen.getByTestId('save-privacy-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-status').textContent).toContain('Audit Log');
    });

    // מעבר לצוות ו-RBAC
    fireEvent.click(screen.getByTestId('nav-tab-team'));
    await waitFor(() => {
      expect(screen.getByTestId('tab-panel-team').textContent).toContain('yael@org.co.il');
    });
  });
});
