import React from 'react';
import Script from 'next/script';
import { pageLanguage } from './language';
import { farmScript } from './farm-assets';

export default async function Home() {
  const { loading, noscript } = await pageLanguage();
  return (
    <>
      <div id="app">
        <main className="loading">{loading}</main>
      </div>
      <noscript>{noscript}</noscript>
      <Script src={farmScript} type="module" strategy="afterInteractive" />
    </>
  );
}
