import { fail, TYPES } from '../../../lib/engine.mjs';
import type { FarmUser } from './context.js';

const operational = ['daily', 'mortality', 'consume', 'egg_waste'];
const warehouse = [...operational, 'purchase', 'transfer', 'waste', 'adjust'];

export const owner = (user: FarmUser) => user.role === 'owner';
export const finance = (user: FarmUser) => owner(user) || user.role === 'accountant';
export function allowedTypes(user: FarmUser) {
  return finance(user) ? Object.keys(TYPES) : user.role === 'warehouse' ? warehouse : operational;
}
export function requireRole(ok: boolean) {
  if (!ok) fail('ليست لديك صلاحية لهذه العملية');
}
