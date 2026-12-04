import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { TranscribeModule } from './transcribe/transcribe.module';
import { LlmModule } from './llm/llm.module';

@Module({
  imports: [DatabaseModule, HealthModule, TranscribeModule, LlmModule],
})
export class AppModule {}
