import React from 'react';
import { pageLanguage } from './language';
import { farmStyles } from './farm-assets';

export async function generateMetadata() {
  const { title, description } = await pageLanguage();
  return { title, description, icons: { icon: '/favicon.svg' } };
}

export default async function RootLayout({ children }) {
  const { lang, dir } = await pageLanguage();
  return (
    <html lang={lang} dir={dir}>
      <head>
        <link rel="stylesheet" href={farmStyles} />
        <link rel="stylesheet" href="/accounting.css" />
        <link rel="stylesheet" href="/accounting-lines.css" />
        <link rel="stylesheet" href="/accounting-payments.css" />
        <link rel="stylesheet" href="/accounting-journals.css" />
        <link rel="stylesheet" href="/accounting-ledger.css" />
        <link rel="stylesheet" href="/accounting-trial.css" />
        <link rel="stylesheet" href="/accounting-profit.css" />
        <link rel="stylesheet" href="/accounting-profit-chart.css" />
        <link rel="stylesheet" href="/accounting-receivables.css" />
        <link rel="stylesheet" href="/accounting-customers.css" />
        <link rel="stylesheet" href="/accounting-bank-feed.css" />
        <link rel="stylesheet" href="/accounting-bank-editor.css" />
        <link rel="stylesheet" href="/accounting-bank-directory.css" />
        <link rel="stylesheet" href="/accounting-reconciliation.css" />
        <link rel="stylesheet" href="/accounting-bank-entry-expanded.css" />
        <link rel="stylesheet" href="/accounting-bank-import.css" />
        <link rel="stylesheet" href="/accounting-bank-rules.css" />
        <link rel="stylesheet" href="/item-units.css" />
        <link rel="stylesheet" href="/choice-search.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
