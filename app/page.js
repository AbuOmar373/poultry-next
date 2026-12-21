import React from 'react';
import Script from 'next/script';
import { pageLanguage } from './language';

export default async function Home() {
  const { loading, noscript } = await pageLanguage();
  return (
    <>
      <div id="app">
        <main className="loading">{loading}</main>
      </div>
      <noscript>{noscript}</noscript>
      <Script src="/farm.js" type="module" strategy="afterInteractive" />
    </>
  );
}
