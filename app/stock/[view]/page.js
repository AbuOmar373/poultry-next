import { notFound } from 'next/navigation';
import { FarmPage } from '../../_components/FarmPage.js';
import { stockViews } from '../../../public/stock-routes.js';

export default async function StockView({ params }) {
  const { view } = await params;
  if (!stockViews.has(view)) notFound();
  return <FarmPage section="stock" view={view} />;
}
