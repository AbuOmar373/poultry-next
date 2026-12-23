import { Injectable, type OnModuleInit, type BeforeApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { executeOperation, type Operation } from '../../lib/server.mjs';
import { ensureStore, runBankSchedules, runRateSchedules } from '../../lib/store.mjs';
import { translator } from '../../lib/server-locales.mjs';

type Delivery = () => Promise<void>;
const limit = 1024 * 1024;

@Injectable()
export class ApiService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly jobs = new Set<Promise<void>>();
  private scheduleTimer?: NodeJS.Timeout;
  private readonly schedules = new Set<Promise<void>>();
  private readonly streams = new Set<AbortController>();

  constructor(@InjectDataSource() private readonly database: DataSource) {}

  async onModuleInit() {
    await ensureStore(this.database);
    const task = (run: (db: DataSource) => Promise<void>, message: string) => {
      let running = false;
      return () => {
        if (running) return;
        running = true;
        const job = run(this.database)
          .catch(() => console.error(message))
          .finally(() => {
            this.schedules.delete(job);
            running = false;
          });
        this.schedules.add(job);
      };
    };
    const rates = task(runRateSchedules, 'تعذّر تشغيل جدولة أسعار الصرف.');
    const bank = task(runBankSchedules, 'تعذّر تشغيل جدولة المزامنة البنكية.');
    const tick = () => { rates(); bank(); };
    this.scheduleTimer = setInterval(tick, 15 * 60_000);
    this.scheduleTimer.unref();
    tick();
  }

  async beforeApplicationShutdown() {
    clearInterval(this.scheduleTimer);
    for (const stream of this.streams) stream.abort();
    await Promise.allSettled([...this.jobs, ...this.schedules]);
  }

  farm(req: Request, res: Response, action: Operation) {
    return this.respond(req, res, false, action);
  }

  platform(req: Request, res: Response, action: Operation) {
    return this.respond(req, res, true, action);
  }

  private dispatchMail(send: Delivery) {
    const task = Promise.resolve()
      .then(send)
      .catch(() => {
        console.error('تعذّر إتمام عملية إرسال البريد.');
      })
      .finally(() => this.jobs.delete(task));
    this.jobs.add(task);
  }

  private async respond(req: Request, res: Response, platform: boolean, action: Operation) {
    const controller = new AbortController();
    const deferred: Delivery[] = [];
    const translate = translator(req.header('X-Farm-Language'));
    const tooLarge = () => {
      req.resume();
      return res.status(413).json({ error: translate('حجم الطلب كبير') });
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
      const response: globalThis.Response = await executeOperation(
        request,
        platform,
        action,
        this.database,
        (send: Delivery) => deferred.push(send),
      );
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (!response.body) return res.end();
      if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
        this.streams.add(controller);
        res.flushHeaders();
      }
      await pipeline(response.body, res, { signal: controller.signal });
    } catch {
      if (!controller.signal.aborted && !res.headersSent)
        res.status(500).json({ error: translate('تعذرت العملية') });
      else if (!res.writableEnded) res.end();
    } finally {
      this.streams.delete(controller);
      // Send only after transaction commit, without revealing account existence
      // through SMTP response time. A disconnect must not discard queued jobs.
      for (const send of deferred) this.dispatchMail(send);
    }
  }
}
