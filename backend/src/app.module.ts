import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { getDataSource, ormOptions } from '../../lib/database.mjs';
import { ApiService } from './api.service.js';
import { AccountsController } from './accounts.controller.js';
import { FarmController } from './farm.controller.js';
import { PlatformController } from './platform.controller.js';
import { SubscriptionController } from './subscription.controller.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...ormOptions(), retryAttempts: 1 }),
      dataSourceFactory: (options) => getDataSource(options),
    }),
  ],
  controllers: [AccountsController, FarmController, PlatformController, SubscriptionController],
  providers: [ApiService],
})
export class AppModule {}
