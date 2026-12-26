// CLI/test requests have no Express server or scheduled jobs. Resolve the same
// Nest providers and routes once, keeping their stores scoped to each request.
import 'reflect-metadata';
import { NestFactory, ModulesContainer } from '@nestjs/core';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { FeaturesModule } from '../modules/features.module.js';
import { routeFor, type Route } from './route.js';

interface LocalRoute extends Route {
  run: (ctx: { body?: object }) => Promise<unknown>;
}

async function createRoutes() {
  const app = await NestFactory.createApplicationContext(FeaturesModule, { logger: false, abortOnError: false });
  const routes = new Map<string, LocalRoute>();
  for (const module of app.get(ModulesContainer).values()) {
    for (const { instance, metatype } of module.controllers.values()) {
      if (!metatype) continue;
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        const handler = metatype.prototype[name];
        if (!Reflect.hasMetadata(METHOD_METADATA, handler)) continue;
        const route = routeFor(metatype, handler);
        const id = (route.platform ? 'admin/' : '') + route.key;
        if (routes.has(id)) throw new Error('Duplicate API route ' + id);
        routes.set(id, { ...route, run: (ctx) => handler.call(instance, ctx, ctx.body) });
      }
    }
  }
  return routes;
}

let routes: ReturnType<typeof createRoutes> | undefined;
export async function resolveRoute(platform: boolean, key: string) {
  routes ??= createRoutes();
  return (await routes).get((platform ? 'admin/' : '') + key);
}
