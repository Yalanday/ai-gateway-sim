import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NexaraTranscriptionData } from './interfaces/nexara-format.interface';
import { TranscribeProvider } from './providers/provider.interface';
import { FakeProvider } from './providers/fake.provider';
import { NexaraProvider } from './providers/nexara.provider';
import { Speech2TextProvider } from './providers/speech2text.provider';
import { GigaamGuiProvider } from './providers/gigaam-gui.provider';
import { TranscribeRequestDto } from './dto/transcribe-request.dto';
import {
  STATUS_NAMES,
  TranscriptionJobEntity,
  TranscriptionJobStatus,
} from './entities/transcription-job.entity';
import { GatewayLogger } from '../shared/console-logger';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ответ POST /transcribe — мгновенное принятие в очередь */
export interface TranscribeAcceptedResponse {
  job_id: string;

  status: 'queued';
}

/** Ответ GET /transcribe/:job_id */
export interface TranscribeStatusResponse {
  id: string;

  status: string;

  result?: NexaraTranscriptionData;

  error?: string;
}

/**
 * Входная точка async-конвейера шлюза: POST кладёт джобу в БД и мгновенно
 * отвечает job_id; воркер (TranscribeWorker) гонит движок и пишет результат;
 * бэк ходит GET по job_id до готовности (решение владельца 2026-12-03).
 */
@Injectable()
export class TranscribeService {
  private readonly providers = new Map<string, TranscribeProvider>();

  constructor(
    private readonly fakeProvider: FakeProvider,
    private readonly nexaraProvider: NexaraProvider,
    private readonly speech2TextProvider: Speech2TextProvider,
    private readonly gigaamGuiProvider: GigaamGuiProvider,
    @Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger,
    @InjectRepository(TranscriptionJobEntity) private readonly repo: Repository<TranscriptionJobEntity>,
  ) {
    for (const provider of [fakeProvider, nexaraProvider, speech2TextProvider, gigaamGuiProvider]) {
      this.providers.set(provider.name, provider);
    }
  }

  get providerNames(): string[] {
    return [...this.providers.keys()];
  }

  getProvider(name: string): TranscribeProvider | undefined {
    return this.providers.get(name);
  }

  async createJob(dto: TranscribeRequestDto): Promise<TranscribeAcceptedResponse> {
    const name = (dto.provider ?? (process.env.GATEWAY_DEFAULT_PROVIDER ?? 'fake')).trim().toLowerCase();
    if (!this.providers.has(name)) {
      throw new BadRequestException(`Unknown provider "${name}". Available: ${this.providerNames.join(', ')}`);
    }

    const job = await this.repo.save(
      this.repo.create({ url: dto.url, provider: name, status: TranscriptionJobStatus.QUEUED }),
    );
    this.logger.log(`[transcribe] queued job=${job.id} provider=${name}`);

    return { job_id: job.id, status: 'queued' };
  }

  async getJob(id: string): Promise<TranscribeStatusResponse> {
    if (!UUID_RE.test(id)) {
      throw new NotFoundException(`No such transcription job: ${id}`);
    }
    const job = await this.repo.findOne({ where: { id } });
    if (!job) {
      throw new NotFoundException(`No such transcription job: ${id}`);
    }

    const response: TranscribeStatusResponse = {
      id: job.id,
      status: STATUS_NAMES[job.status] ?? String(job.status),
    };
    if (job.status === TranscriptionJobStatus.DONE) {
      response.result = job.result;
    }
    if (job.status === TranscriptionJobStatus.FAILED) {
      response.error = job.error ?? 'unknown error';
    }
    return response;
  }
}
