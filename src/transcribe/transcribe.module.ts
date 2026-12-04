import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TranscribeController } from './transcribe.controller';
import { TranscribeService } from './transcribe.service';
import { TranscribeWorker } from './transcribe.worker';
import { FakeProvider } from './providers/fake.provider';
import { NexaraProvider } from './providers/nexara.provider';
import { Speech2TextProvider } from './providers/speech2text.provider';
import { GigaamGuiProvider } from './providers/gigaam-gui.provider';
import { TranscriptionJobEntity } from './entities/transcription-job.entity';
import { consoleLogger } from '../shared/console-logger';

/** Логгер шлюза (console-based) — общий инстанс для всех провайдеров */
const GATEWAY_LOGGER = { provide: 'GATEWAY_LOGGER', useValue: consoleLogger };

@Module({
  imports: [TypeOrmModule.forFeature([TranscriptionJobEntity])],
  controllers: [TranscribeController],
  providers: [
    GATEWAY_LOGGER,
    TranscribeService,
    TranscribeWorker,
    FakeProvider,
    NexaraProvider,
    Speech2TextProvider,
    GigaamGuiProvider,
  ],
  exports: [TranscribeService],
})
export class TranscribeModule {}
