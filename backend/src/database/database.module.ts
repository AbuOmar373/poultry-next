import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { getDataSource, ormOptions } from '../../../lib/database.mjs';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...ormOptions(), retryAttempts: 1 }),
      dataSourceFactory: (options) => getDataSource(options),
    }),
  ],
})
export class DatabaseModule {}
