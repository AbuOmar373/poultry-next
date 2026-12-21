import { notFound } from 'next/navigation';
import Home from '../page';
import { farmPage } from '../../public/farm-routes.js';

export default async function FarmSection({ params }) {
  const { section } = await params;
  if (!farmPage('/' + section)) notFound();
  return <Home />;
}
