import 'reflect-metadata';
import { createRequire } from 'node:module';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'node:http';
import { parseArgs } from 'node:util';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const { values } = parseArgs({
    options: {
      dev: { type: 'boolean' },
      preview: { type: 'boolean' },
      'api-only': { type: 'boolean' },
      port: { type: 'string', short: 'p' },
      hostname: { type: 'string', short: 'H' },
    },
  });
  const dev = Boolean(values.dev);
  Object.assign(process.env, { NODE_ENV: dev ? 'development' : 'production' });
  const hostname = values.hostname || '127.0.0.1';
  const port = Number(values.port ?? process.env.PORT ?? 3000);
  if (process.env.FARM_PUBLIC_ORIGIN) {
    const origin = new URL(process.env.FARM_PUBLIC_ORIGIN);
    if (origin.protocol !== 'https:' || origin.origin !== process.env.FARM_PUBLIC_ORIGIN)
      throw new Error('FARM_PUBLIC_ORIGIN');
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: false,
    abortOnError: false,
  });
  app.disable('x-powered-by');
  const server: Server = app.getHttpServer();
  let render: ((req: Request, res: Response) => Promise<void>) | undefined;
  let closeUi: (() => Promise<void>) | undefined;
  if (values.preview) {
    render = (await import('../../scripts/preview.mjs')).servePreview;
  } else if (!values['api-only']) {
    const next: typeof import('next').default = createRequire(import.meta.url)('next');
    const ui = next({ dev, hostname, port, httpServer: server, webpack: true });
    await ui.prepare();
    render = ui.getRequestHandler();
    closeUi = () => ui.close();
  }

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    const host = req.headers.host;
    if (!host || !/^[a-z0-9.-]+(:[0-9]+)?$/i.test(host)) return res.sendStatus(403);
    const localOnly = values.preview || (hostname === '127.0.0.1' && !process.env.FARM_PUBLIC_ORIGIN);
    if (localOnly && !['127.0.0.1:', 'localhost:'].some((prefix) => host === prefix + req.socket.localPort))
      return res.sendStatus(403);
    if (/^\/api(\/|$)/i.test(req.path)) {
      res.setHeader('Cache-Control', 'no-store');
      return next();
    }
    if (!render) return next();
    return render(req, res).catch(next);
  });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    await closeUi?.();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  await app.listen(port, hostname);
  console.log('NestJS — ' + (await app.getUrl()));
}

bootstrap().catch((error) => {
  // Driver errors can contain connection details. Never print a connection URI.
  console.error('تعذّر تشغيل الخادم', error.code || error.name);
  process.exit(1);
});
