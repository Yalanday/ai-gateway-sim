import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  TranscriptionJobEntity,
  TranscriptionJobStatus,
} from './entities/transcription-job.entity';
import { PROVIDER_NAMES, TranscriptionProviderId, TranscribeService } from './transcribe.service';
import { WebhookClient } from './webhook-client';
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
    private readonly webhook: WebhookClient,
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
    this.logger.log(`[worker] processing job=${job.id} provider=${PROVIDER_NAMES[job.providerId as TranscriptionProviderId] ?? job.providerId} link=${job.link}`);

    try {
      const provider = this.transcribe.getProvider(job.providerId as TranscriptionProviderId);
      if (!provider) {
        throw new Error(`Unknown provider ${job.providerId}`);
      }
      const result = await provider.transcribe(job.link);
      await this.repo.update(job.id, {
        status: TranscriptionJobStatus.DONE,
        result,
        error: null,
      });
      this.logger.log(`[worker] done job=${job.id} — сегментов ${result.segments?.length ?? 0}`);
      this.webhook.send(job, TranscriptionJobStatus.DONE);
    } catch (error) {
      // В catch только console.* (lessons 2026-12-03)
      const reason = error?.response?.data ?? error?.message ?? String(error);
      this.logger.error(`[worker] failed job=${job.id}`, { reason });
      await this.repo.update(job.id, {
        status: TranscriptionJobStatus.FAILED,
        error: typeof reason === 'string' ? reason : safeReason(reason),
      });
      this.webhook.send(job, TranscriptionJobStatus.FAILED);
    }
  }
}

/** JSON.stringify безопасный: circular/BigInt не роняют процесс */
function safeReason(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
