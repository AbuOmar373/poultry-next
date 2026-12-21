import { notFound } from 'next/navigation';
import { adminPaths } from '../../../public/admin-routes';
import AdminPage from '../page';

export { metadata } from '../page';

export default async function AdminSection({ params }) {
  const { section } = await params;
  if (!adminPaths.includes('/admin/' + section)) notFound();
  return <AdminPage />;
}
