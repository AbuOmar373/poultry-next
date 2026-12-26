import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { TranslationsModule } from './translations/translations.module.js';
import { MastersModule } from './masters/masters.module.js';
import { EventsModule } from './events/events.module.js';
import { AccountingModule } from './accounting/accounting.module.js';
import { PeriodsModule } from './periods/periods.module.js';
import { BankingModule } from './banking/banking.module.js';
import { ExchangeRatesModule } from './exchange-rates/exchange-rates.module.js';
import { TaxModule } from './tax/tax.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { AuditModule } from './audit/audit.module.js';
import { MonthlyReportsModule } from './monthly-reports/monthly-reports.module.js';
import { AdminAuthModule } from './admin-auth/admin-auth.module.js';
import { AdminTenantsModule } from './admin-tenants/admin-tenants.module.js';
import { AdminPlansModule } from './admin-plans/admin-plans.module.js';
import { AdminMailModule } from './admin-mail/admin-mail.module.js';
import { AdminRenewalsModule } from './admin-renewals/admin-renewals.module.js';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    SubscriptionsModule,
    DashboardModule,
    TranslationsModule,
    MastersModule,
    EventsModule,
    AccountingModule,
    PeriodsModule,
    BankingModule,
    ExchangeRatesModule,
    TaxModule,
    SettingsModule,
    AuditModule,
    MonthlyReportsModule,
    AdminAuthModule,
    AdminTenantsModule,
    AdminPlansModule,
    AdminMailModule,
    AdminRenewalsModule,
  ],
})
export class FeaturesModule {}
