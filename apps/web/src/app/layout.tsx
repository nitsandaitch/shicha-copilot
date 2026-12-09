import type { Metadata } from 'next';
import type React from 'react';
import { getDashboardShellMeta } from '../index.js';
import './globals.css';

const meta = getDashboardShellMeta('he');

export const metadata: Metadata = {
  title: meta.title,
  description: 'דשבורד ארגוני לשיחות מכירה, מאגר ידע (RAG), פלייבוקים, אנליטיקה, אינטגרציות CRM ופרטיות'
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>): React.JSX.Element {
  return (
    <html lang={meta.lang} dir={meta.dir}>
      <body>{children}</body>
    </html>
  );
}
