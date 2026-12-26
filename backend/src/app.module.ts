import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ApplicationJobs } from './common/application-jobs.js';
import { OperationInterceptor } from './common/operation.interceptor.js';
import { DatabaseModule } from './database/database.module.js';
import { FeaturesModule } from './modules/features.module.js';

@Module({
  imports: [DatabaseModule, FeaturesModule],
  providers: [
    ApplicationJobs,
    { provide: APP_INTERCEPTOR, useClass: OperationInterceptor },
  ],
})
export class AppModule {}
