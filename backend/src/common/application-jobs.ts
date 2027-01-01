import { Injectable, type OnModuleInit, type BeforeApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ensureStore, runBankSchedules, runJournalSchedules, runRateSchedules } from '../../../lib/store.mjs';
import { runFrappeSchedules } from '../../../lib/stock-frappe-sync.mjs';
import { runShippingSchedules } from '../../../lib/stock-tracking-jobs.mjs';
import { runShippingNotifications } from '../../../lib/stock-notifications.mjs';

type Delivery = () => Promise<void>;

@Injectable()
export class ApplicationJobs implements OnModuleInit, BeforeApplicationShutdown {
  private readonly jobs = new Set<Promise<void>>();
  private scheduleTimer?: NodeJS.Timeout;
  private shippingTimer?: NodeJS.Timeout;
  private noticeTimer?: NodeJS.Timeout;
  private readonly shippingStop = new AbortController();
  private readonly schedules = new Set<Promise<void>>();
  private readonly streams = new Set<AbortController>();

  constructor(@InjectDataSource() readonly database: DataSource) {}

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
    const journals = task(runJournalSchedules, 'تعذّر تشغيل جدولة القيود اليومية.');
    const tick = () => { rates(); bank(); journals(); };
    this.scheduleTimer = setInterval(tick, 15 * 60_000);
    this.scheduleTimer.unref();
    tick();
    // The worker persists the due time for each shipment across restarts.
    const shipping = task(
      db => runShippingSchedules(db, new Date(), this.shippingStop.signal),
      'تعذّر تحديث تتبّع الشحنات.',
    );
    const frappe = task(
      db => runFrappeSchedules(db, new Date(), this.shippingStop.signal),
      'تعذّرت مزامنة تخصيصات Frappe.',
    );
    this.shippingTimer = setInterval(() => { shipping(); frappe(); }, 60_000);
    this.shippingTimer.unref();
    shipping();
    frappe();
    const notify = task(
      db => runShippingNotifications(db, this.shippingStop.signal),
      'تعذّرت معالجة إشعارات التسليم.',
    );
    this.noticeTimer = setInterval(notify, 30_000);
    this.noticeTimer.unref();
    notify();
  }

  async beforeApplicationShutdown() {
    clearInterval(this.scheduleTimer);
    clearInterval(this.shippingTimer);
    clearInterval(this.noticeTimer);
    this.shippingStop.abort();
    for (const stream of this.streams) stream.abort();
    await Promise.allSettled([...this.jobs, ...this.schedules]);
  }

  defer(send: Delivery) {
    const task = Promise.resolve()
      .then(send)
      .catch(() => {
        console.error('تعذّر إتمام مهمة بعد حفظ العملية.');
      })
      .finally(() => this.jobs.delete(task));
    this.jobs.add(task);
  }

  trackStream(controller: AbortController) {
    this.streams.add(controller);
    return () => this.streams.delete(controller);
  }
}
