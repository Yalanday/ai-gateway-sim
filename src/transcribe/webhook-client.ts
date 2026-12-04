import { Inject, Injectable } from '@nestjs/common';
import axios from 'axios';
import * as https from 'https';
import { STATUS_NAMES, TranscriptionJobEntity, TranscriptionJobStatus } from './entities/transcription-job.entity';
import { GatewayLogger } from '../shared/console-logger';
import { describe } from './providers/nexara.provider';

/** Таймаут одного POST хука */
const HOOK_TIMEOUT_MS = 10_000;

/** Ретраев на недоступный URL */
const HOOK_ATTEMPTS = 3;

/** Пауза между ретраями */
const HOOK_RETRY_DELAY_MS = 5_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Хук-клиент шлюза (задача gateway-kronos-webhook): при done/failed воркер
 * уведомляет отправителя POST — {status, webhook} где webhook — passthrough-JSON
 * джобы, дополненный job_id (PK) для прямого забора результата.
 * Адрес хука: webhook_url из passthrough-джобы (отправитель сам говорит, куда слать —
 * хуки принимают разные сервисы); нет его — глобальный WEBHOOK_URL из env.
 * Fire-and-forget: недоступный URL НЕ роняет джобу (она уже done в БД,
 * отправитель заберёт fallback-поллингом). Некуда слать → хук пропускается.
 */
@Injectable()
export class WebhookClient {
  private readonly defaultUrl = (process.env.WEBHOOK_URL ?? '').trim();

  constructor(@Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger) {}

  /** Пустить хук в фон (воркер не ждёт отправки); статус передаётся явно —
   *  объект джобы в памяти ещё держит старый статус (update в БД его не меняет) */
  send(job: TranscriptionJobEntity, status: TranscriptionJobStatus): void {
    const url = this.resolveUrl(job);
    if (!url) {
      return;
    }
    void this.deliver(job, status, url);
  }

  /** Приоритет: webhook_url из passthrough-джобы, иначе глобальный env */
  private resolveUrl(job: TranscriptionJobEntity): string {
    const fromJob = typeof job.webhook?.webhook_url === 'string' ? (job.webhook.webhook_url as string).trim() : '';
    return fromJob || this.defaultUrl;
  }

  private async deliver(job: TranscriptionJobEntity, status: TranscriptionJobStatus, url: string): Promise<void> {
    const body = {
      status: STATUS_NAMES[status] ?? String(status),
      webhook: { ...job.webhook, job_id: job.id },
    };
    for (let attempt = 1; attempt <= HOOK_ATTEMPTS; attempt++) {
      try {
        await axios.post(url, body, {
          timeout: HOOK_TIMEOUT_MS,
          // dev-стенд: бэк слушает https с self-signed; реальному гейту — валидный серт
          httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        });
        this.logger.log(`[webhook] доставлен job=${job.id} → ${url}`);
        return;
      } catch (error) {
        this.logger.error(`[webhook] попытка ${attempt}/${HOOK_ATTEMPTS} job=${job.id} не удалась`, {
          reason: describe(error),
        });
        if (attempt < HOOK_ATTEMPTS) {
          await sleep(HOOK_RETRY_DELAY_MS);
        }
      }
    }
    this.logger.error(`[webhook] сдался job=${job.id} — отправитель заберёт fallback-поллингом`);
  }
}
