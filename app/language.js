import { cookies } from 'next/headers';
import { shell } from '../lib/shell.mjs';

export async function pageLanguage() {
  return shell((await cookies()).get('farmLanguage')?.value);
}
