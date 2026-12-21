import React from 'react';
import Script from 'next/script';
import { pageLanguage } from '../language';

export const metadata = { robots: { index: false, follow: false } };

export default async function AdminPage() {
  const { loading, noscript } = await pageLanguage();
  return (
    <>
      <link rel="stylesheet" href="/admin.css" />
      <div id="admin-app">
        <main className="loading">{loading}</main>
      </div>
      <noscript>{noscript}</noscript>
      <Script src="/admin.js" type="module" strategy="afterInteractive" />
    </>
  );
}
