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
        <link rel="stylesheet" href="/item-units.css" />
        <link rel="stylesheet" href="/choice-search.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
