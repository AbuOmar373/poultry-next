import { pageLanguage } from '../language.js';
import { farmEntry } from '../farm-assets.js';
import FarmClient from './FarmClient.js';

export async function FarmPage({ section, view }) {
  const { loading, noscript } = await pageLanguage();
  return (
    <>
      <FarmClient section={section} view={view} loading={loading} entry={farmEntry} />
      <noscript>{noscript}</noscript>
    </>
  );
}
