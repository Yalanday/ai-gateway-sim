import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  TranscriptionJobEntity,
  TranscriptionJobStatus,
} from './entities/transcription-job.entity';
import { TranscribeService } from './transcribe.service';
import { GatewayLogger } from '../shared/console-logger';

/** Период опроса очереди, мс */
const TICK_INTERVAL_MS = 1_000;

/** Дефолт одновременных транскрибаций (GPU-сервис не топчем) */
const DEFAULT_MAX_CONCURRENT = 2;

/**
 * Внутренний воркер шлюза: берёт queued из БД, гонит движок, пишет result/error.
 * MAX_CONCURRENT_TRANSCRIPTIONS ограничивает параллель. При старте processing →
 * queued (краш-восстановление: джобы переживают рестарт шлюза).
 */
@Injectable()
export class TranscribeWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = 0;
  private ticking = false;

  constructor(
    @InjectRepository(TranscriptionJobEntity) private readonly repo: Repository<TranscriptionJobEntity>,
    private readonly transcribe: TranscribeService,
    @Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger,
  ) {}

  async onApplicationBootstrap() {
    // Джобы, застрявшие в processing после краша, — заново в очередь
    const resumed = await this.repo.update({ status: TranscriptionJobStatus.PROCESSING }, {
      status: TranscriptionJobStatus.QUEUED,
    });
    if (resumed.affected) {
      this.logger.log(`[worker] восстановлено в очередь после рестарта: ${resumed.affected}`);
    }

    this.timer = setInterval(() => void this.tick(), TICK_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  private async tick() {
    if (this.ticking) {
      return;
    }
    this.ticking = true;
    try {
      const maxConcurrent = Number(process.env.MAX_CONCURRENT_TRANSCRIPTIONS) || DEFAULT_MAX_CONCURRENT;
      const slots = maxConcurrent - this.running;
      if (slots <= 0) {
        return;
      }

      const jobs = await this.repo.find({
        where: { status: TranscriptionJobStatus.QUEUED },
        order: { createdAt: 'ASC' },
        take: slots,
      });

      for (const job of jobs) {
        this.running++;
        void this.process(job).finally(() => {
          this.running--;
        });
      }
    } finally {
      this.ticking = false;
    }
  }

  private async process(job: TranscriptionJobEntity) {
    await this.repo.update(job.id, { status: TranscriptionJobStatus.PROCESSING });
    this.logger.log(`[worker] processing job=${job.id} provider=${job.provider} url=${job.url}`);

    try {
      const provider = this.transcribe.getProvider(job.provider);
      if (!provider) {
        throw new Error(`Unknown provider "${job.provider}"`);
      }
      const result = await provider.transcribe(job.url);
      await this.repo.update(job.id, {
        status: TranscriptionJobStatus.DONE,
        result,
        error: null,
      });
      this.logger.log(`[worker] done job=${job.id} — сегментов ${result.segments?.length ?? 0}`);
    } catch (error) {
      // В catch только console.* (lessons 2026-12-03)
      const reason = error?.response?.data ?? error?.message ?? String(error);
      this.logger.error(`[worker] failed job=${job.id}`, { reason });
      await this.repo.update(job.id, {
        status: TranscriptionJobStatus.FAILED,
        error: typeof reason === 'string' ? reason : JSON.stringify(reason),
      });
    }
  }
}
