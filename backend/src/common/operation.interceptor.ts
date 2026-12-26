import { Injectable, StreamableFile, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { from, lastValueFrom } from 'rxjs';
import { executeOperation } from '../../../lib/server.mjs';
import { translator } from '../../../lib/server-locales.mjs';
import { ApplicationJobs } from './application-jobs.js';
import { operationContext } from './context.js';
import { routeFor } from './route.js';

const limit = 1024 * 1024;

@Injectable()
export class OperationInterceptor implements NestInterceptor {
  constructor(private readonly jobs: ApplicationJobs) {}

  intercept(execution: ExecutionContext, next: CallHandler) {
    return from(this.respond(execution, next));
  }

  private async respond(execution: ExecutionContext, next: CallHandler) {
    const http = execution.switchToHttp();
    const req = http.getRequest<Request & { [operationContext]?: unknown }>();
    const res = http.getResponse<Response>();
    const route = routeFor(execution.getClass(), execution.getHandler());
    const controller = new AbortController();
    const deferred: Array<() => Promise<void>> = [];
    const translate = translator(req.header('X-Farm-Language'));
    const tooLarge = () => {
      req.resume();
      res.status(413).setHeader('Cache-Control', 'no-store');
      return { error: translate('حجم الطلب كبير') };
    };
    res.once('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    try {
      // Enforce the byte limit for chunked requests as well as Content-Length.
      let body: Uint8Array<ArrayBuffer> | undefined;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        let length = 0;
        if (Number(req.headers['content-length']) > limit) return tooLarge();
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          length += chunk.length;
          if (length > limit) return tooLarge();
          chunks.push(chunk);
        }
        body = new Uint8Array(Buffer.concat(chunks));
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const origin = process.env.FARM_PUBLIC_ORIGIN || req.protocol + '://' + req.headers.host;
      const request = new globalThis.Request(origin + req.originalUrl, {
        method: req.method,
        headers,
        body,
        signal: controller.signal,
      });
      const response = await executeOperation(
        request, route,
        async (ctx) => {
          // Resolve @Context and @Body only after authentication and inside
          // the tenant transaction. Propagate exceptions to trigger rollback.
          req[operationContext] = ctx;
          req.body = ctx.body;
          try {
            return await lastValueFrom(next.handle());
          } finally {
            delete req[operationContext];
          }
        },
        this.jobs.database,
        (send) => deferred.push(send),
      );
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (!response.body) return;
      if (response.headers.get('content-type')?.startsWith('text/event-stream') && !res.destroyed) {
        res.once('close', this.jobs.trackStream(controller));
        res.flushHeaders();
      }
      const stream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      return new StreamableFile(stream).setErrorLogger((error) => {
        if (!controller.signal.aborted) console.error('تعذّر إرسال الاستجابة.', error.name);
      });
    } catch {
      res.status(500);
      return { error: translate('تعذرت العملية') };
    } finally {
      // Nest starts writing the StreamableFile after this interceptor returns.
      // Keep SMTP and remaining PDFs off the response path, even on disconnect.
      if (deferred.length) {
        const flush = () => {
          for (const send of deferred.splice(0)) this.jobs.defer(send);
        };
        if (res.destroyed || res.writableFinished) flush();
        else {
          res.once('finish', flush);
          res.once('close', flush);
        }
      }
    }
  }
}
