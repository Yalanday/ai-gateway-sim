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
import {
  AccountTranscriptionSettingsEntity,
  GatewaySettingsSource,
  TranscriptionProviderEntity,
} from './entities/transcription-settings.entities';
import { GatewayLogger } from '../shared/console-logger';

/** Числовые id движков шлюза: 0 — тестовый fake, 1–3 — каталог ai.transcription_providers */
export enum TranscriptionProviderId {
  Fake = 0,
  Nexara = 1,
  Speech2Text = 2,
  GigaamGui = 3,
}

/** Имена движков для логов/ответов шлюза */
export const PROVIDER_NAMES: Record<TranscriptionProviderId, string> = {
  [TranscriptionProviderId.Fake]: 'fake',
  [TranscriptionProviderId.Nexara]: 'nexara',
  [TranscriptionProviderId.Speech2Text]: 'speech2text',
  [TranscriptionProviderId.GigaamGui]: 'gigaam_gui',
};

/**
 * Входная точка async-конвейера шлюза: POST кладёт джобу в БД и мгновенно
 * отвечает job_id; воркер (TranscribeWorker) гонит движок и пишет результат.
 * Движки — ЧИСЛОВЫЕ id (TranscriptionProviderId): выбор по per-account настройкам
 * (ai.account_settings, срез 10), бэк движок не указывает.
 */
@Injectable()
export class TranscribeService {
  private readonly providers = new Map<TranscriptionProviderId, TranscribeProvider>();

  constructor(
    private readonly fakeProvider: FakeProvider,
    private readonly nexaraProvider: NexaraProvider,
    private readonly speech2TextProvider: Speech2TextProvider,
    private readonly gigaamGuiProvider: GigaamGuiProvider,
    @Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger,
    @InjectRepository(TranscriptionJobEntity) private readonly repo: Repository<TranscriptionJobEntity>,
    @InjectRepository(AccountTranscriptionSettingsEntity)
    private readonly accountSettingsRepo: Repository<AccountTranscriptionSettingsEntity>,
    @InjectRepository(TranscriptionProviderEntity)
    private readonly providerCatalogRepo: Repository<TranscriptionProviderEntity>,
  ) {
    this.providers.set(TranscriptionProviderId.Fake, fakeProvider);
    this.providers.set(TranscriptionProviderId.Nexara, nexaraProvider);
    this.providers.set(TranscriptionProviderId.Speech2Text, speech2TextProvider);
    this.providers.set(TranscriptionProviderId.GigaamGui, gigaamGuiProvider);
  }

  get providerIds(): TranscriptionProviderId[] {
    return [...this.providers.keys()];
  }

  getProvider(id: TranscriptionProviderId): TranscribeProvider | undefined {
    return this.providers.get(id);
  }

  async createJob(dto: TranscribeRequestDto, accountId: number | null): Promise<TranscribeAcceptedResponse> {
    const providerId = await this.resolveProviderId(dto.provider, accountId);
    if (!this.providers.has(providerId)) {
      throw new BadRequestException(
        `Unknown provider ${providerId}. Available: ${this.providerIds.join(', ')}`,
      );
    }

    const job = await this.repo.save(
      this.repo.create({
        accountId,
        link: dto.link,
        webhook: dto.webhook,
        providerId,
        status: TranscriptionJobStatus.QUEUED,
      }),
    );
    this.logger.log(
      `[transcribe] queued job=${job.id} provider=${PROVIDER_NAMES[providerId]} account=${accountId ?? '—'}`,
    );

    return { job_id: job.id, status: 'queued' };
  }

  async getJob(id: string): Promise<TranscribeStatusResponse> {
    if (!BIGINT_RE.test(id)) {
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

  /**
   * Выбор движка (срез 10, решение владельца): явный id в запросе (ручные тесты)
   * → settings проекта (source=GenAICalls) в ai.account_settings, поле provider_id →
   * первый enabled каталога → env-дефолт (fake). Выключенный аккаунт → 403
   */
  private async resolveProviderId(explicit: number | undefined, accountId: number | null): Promise<TranscriptionProviderId> {
    if (explicit !== undefined) {
      return explicit;
    }
    if (accountId != null) {
      const row = await this.accountSettingsRepo.findOne({
        where: { accountId, source: GatewaySettingsSource.GenAICalls },
      });
      const settings = (row?.settings ?? {}) as { provider?: number; enabled?: boolean };
      if (settings.enabled === false) {
        throw new BadRequestException(`Транскрибация выключена для аккаунта ${accountId}`);
      }
      if (typeof settings.provider === 'number') {
        this.logger.log(`[transcribe] движок из настроек аккаунта ${accountId}: ${settings.provider}`);
        return settings.provider;
      }
    }
    const catalogDefault = await this.providerCatalogRepo.findOne({
      where: { isEnabled: true },
      order: { id: 'ASC' },
    });
    if (catalogDefault) {
      return catalogDefault.id;
    }
    return TranscriptionProviderId.Fake;
  }
}

/** id джобы — bigserial, pg-драйвер отдаёт строкой */
const BIGINT_RE = /^\d{1,19}$/;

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
