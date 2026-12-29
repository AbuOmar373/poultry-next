import { readFileSync } from 'node:fs';

export const reportFont = 'IBM Plex Sans Arabic';
export const reportFontFamily = `'${reportFont}', 'Noto Sans Devanagari', 'Noto Sans Arabic', sans-serif`;

// Sandboxed previews and offline Chromium cannot fetch the app's stylesheets.
function fontFace(weight) {
  const file = new URL(`../public/fonts/ibm-plex-sans-arabic-${weight}.woff2`, import.meta.url);
  const data = readFileSync(file, 'base64');
  return `@font-face{font-family:'${reportFont}';font-weight:${weight};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
}

export const regularFace = fontFace(400);
export const reportFaces = regularFace + fontFace(700);
