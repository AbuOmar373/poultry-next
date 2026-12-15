import { after } from 'next/server';
import { handle } from '../../../lib/server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  return handle(request);
}
export async function POST(request) {
  return handle(request, after);
}
