import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { TranscribeModule } from '../transcribe/transcribe.module';

@Module({
  imports: [TranscribeModule],
  controllers: [HealthController],
})
export class HealthModule {}
