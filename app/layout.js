import React from 'react';
import { pageLanguage } from './language';

export async function generateMetadata() {
  const { title, description } = await pageLanguage();
  return { title, description, icons: { icon: '/favicon.svg' } };
}

export default async function RootLayout({ children }) {
  const { lang, dir } = await pageLanguage();
  return (
    <html lang={lang} dir={dir}>
      <head>
        <link rel="stylesheet" href="/farm.css" />
        <link rel="stylesheet" href="/item-units.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
