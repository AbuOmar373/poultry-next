import { pageLanguage } from '../../language.js';
import AdminClient from './AdminClient.js';

export default async function AdminPage({ section }) {
  const { loading, noscript } = await pageLanguage();
  return (
    <>
      <link rel="stylesheet" href="/admin.css" />
      <AdminClient section={section} loading={loading} />
      <noscript>{noscript}</noscript>
    </>
  );
}
