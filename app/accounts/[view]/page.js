import { notFound } from 'next/navigation';
import { FarmPage } from '../../_components/FarmPage.js';
import { accountingViews } from '../_components/menu.js';

export default async function AccountingView({ params }) {
  const { view } = await params;
  if (!accountingViews.has(view)) notFound();
  return <FarmPage section="accounts" view={view} />;
}
