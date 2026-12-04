import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';
import { TranscriptionJobEntity } from '../transcribe/entities/transcription-job.entity';
import {
  AccountTranscriptionSettingsEntity,
  TranscriptionProviderEntity,
} from '../transcribe/entities/transcription-settings.entities';

/**
 * База Кроноса gnzs_platform_pg, схема ai (задача gateway-kronos-webhook).
 * env зеркалит бэк: DB_PLATFORM_* (локальный контейнер postgres-kronos :5432).
 * Схема руками (sql/1-create-ai-schema.sql из папки задачи) — synchronize: false.
 */
@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_PLATFORM_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PLATFORM_PORT) || 5432,
      username: process.env.DB_PLATFORM_USER ?? 'postgres',
      password: process.env.DB_PLATFORM_PASSWORD ?? '',
      database: process.env.DB_PLATFORM_NAME ?? 'gnzs_platform_pg',
      entities: [TranscriptionJobEntity, AccountTranscriptionSettingsEntity, TranscriptionProviderEntity],
      synchronize: false,
      logging: false,
      namingStrategy: new SnakeNamingStrategy(),
    }),
  ],
})
export class DatabaseModule {}
