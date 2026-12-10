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
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
