import { applyDecorators, RequestMethod, SetMetadata } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';

const data = Symbol('farmData');
const text = Symbol('translatedInput');
const guest = Symbol('publicFarmOperation');

// Only trusted controller metadata selects the transaction policy. Farm routes
// require a session unless explicitly public. Admin sessions use their own cookie.
export const FarmData = () => SetMetadata(data, true);
export const TranslatedInput = () => SetMetadata(text, true);
export const PublicFarmOperation = () => SetMetadata(guest, true);
export const FarmEntry = () => applyDecorators(FarmData(), TranslatedInput());

export function routeFor(controller: Function, handler: Function) {
  const prefix: string = Reflect.getMetadata(PATH_METADATA, controller);
  const path: string = Reflect.getMetadata(PATH_METADATA, handler);
  const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)];
  if (!['api', 'api/admin'].includes(prefix) || !path || !['GET', 'POST'].includes(method)) {
    throw new Error('Unsupported API route');
  }
  const enabled = (key: symbol) => (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller)) === true;
  return {
    key: method + ' ' + path,
    platform: prefix === 'api/admin',
    dataset: enabled(data),
    translatedInput: method === 'POST' && enabled(text),
    anonymous: Reflect.getMetadata(guest, handler) === true,
  };
}

export type Route = ReturnType<typeof routeFor>;
