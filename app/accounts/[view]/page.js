import { notFound } from 'next/navigation';
import Home from '../../page';
import { accountingViews } from '../../../public/accounting-menu.js';

export default async function AccountingView({ params }) {
  const { view } = await params;
  if (!accountingViews.has(view)) notFound();
  return <Home />;
}
