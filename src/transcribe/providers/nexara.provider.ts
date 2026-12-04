import { Inject, Injectable } from '@nestjs/common';
import axios from 'axios';
import FormData from 'form-data';
import { NexaraTranscriptionData } from '../interfaces/nexara-format.interface';
import { TranscribeProvider } from './provider.interface';
import { GatewayLogger } from '../../shared/console-logger';

/** Таймаут постановки async-джобы и GET статуса: запросы короткие */
const SUBMIT_TIMEOUT_MS = 60_000;
const POLL_TIMEOUT_MS = 30_000;
/** Таймаут скачивания аудио для file-fallback: файл качаем сами — минуты */
const DOWNLOAD_TIMEOUT_MS = 600_000;
/** Интервал опроса статуса async-джобы (дока: «раз в несколько секунд») */
const POLL_INTERVAL_MS = 5_000;
/** Максимум ожидания одной джобы (результат Nexara хранит 12 ч; наши звонки — минуты) */
const MAX_WAIT_MS = 60 * 60_000;

const NEXARA_BASE = 'https://api.nexara.ru';
/**
 * Async-пути: дока даёт `/v1/...`, синхронный ходил через `/api/v1/...` —
 * пробуем оба, какой принял постановку, тот и поллим (терпим оба формата).
 */
const ASYNC_PATHS = ['/v1/audio/transcriptions/async', '/api/v1/audio/transcriptions/async'];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Nexara (облако, api.nexara.ru) — РОДНОЙ ASYNC (срез 9): постановка
 * POST /v1/audio/transcriptions/async → {job_id} → свой поллинг
 * GET .../async/{job_id} до complete/error. HTTP наружу не держим —
 * таймауты на длинных аудио не страшны. Лимиты Nexara: 200 задач параллельно,
 * 10 rps, результат хранится 12 ч, error не тарифицируются.
 * Режим ссылки — приоритет (Nexara качает сама); fallback — качаем стримом
 * и ставим джобу файлом (в т.ч. если Nexara вернула error по ссылке).
 * Результат — verbose_json (task=diarize) из result джобы.
 */
@Injectable()
export class NexaraProvider implements TranscribeProvider {
  readonly name = 'nexara';

  private readonly apiKey: string;

  constructor(@Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger) {
    this.apiKey = (process.env.NEXARA_API_KEY ?? '').trim();
  }

  async transcribe(url: string): Promise<NexaraTranscriptionData> {
    if (!this.apiKey) {
      throw new Error('NEXARA_API_KEY не задан: провайдер nexara не настроен');
    }

    try {
      return await this.transcribeByPassedUrl(url);
    } catch (urlError) {
      this.logger.log(`NEXARA: URL-режим не сработал, fallback на скачивание стримом`, {
        reason: describe(urlError),
      });
      return await this.transcribeByDownloadedFile(url);
    }
  }

  /** Приоритетный путь: ссылка уходит в Nexara, файл качает она сама */
  private async transcribeByPassedUrl(url: string): Promise<NexaraTranscriptionData> {
    const { jobId, basePath } = await this.submitJob((form) => {
      form.append('url', url);
      this.appendCommonParams(form);
    });
    return await this.waitForResult(jobId, basePath);
  }

  /** Fallback: качаем аудио стримом сами и ставим джобу файлом */
  private async transcribeByDownloadedFile(url: string): Promise<NexaraTranscriptionData> {
    const audioResponse = await axios.get(url, { responseType: 'stream', timeout: DOWNLOAD_TIMEOUT_MS });

    const { jobId, basePath } = await this.submitJob((form) => {
      form.append('file', audioResponse.data);
      form.append('experimental', 'true');
      this.appendCommonParams(form);
    });
    return await this.waitForResult(jobId, basePath);
  }

  /** Общие параметры транскрибации — те же, что у синхронного режима */
  private appendCommonParams(form: FormData): void {
    form.append('model', 'whisper-1');
    form.append('diarization_setting', 'telephonic');
    form.append('language', 'ru');
    form.append('task', 'diarize');
    form.append('response_format', 'verbose_json');
  }

  /**
   * Постановка async-джобы. Форма строится фабрикой на каждый путь:
   * file-стрим съедается первым же POST, повтору нужен свежий FormData.
   */
  private async submitJob(buildForm: (form: FormData) => void): Promise<{ jobId: string; basePath: string }> {
    let lastError: unknown;
    for (const basePath of ASYNC_PATHS) {
      const form = new FormData();
      buildForm(form);
      try {
        const resp = await axios.post<{ job_id?: string }>(`${NEXARA_BASE}${basePath}`, form, {
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            ...form.getHeaders(),
          },
          timeout: SUBMIT_TIMEOUT_MS,
        });
        const jobId = resp.data?.job_id;
        if (!jobId) {
          throw new Error(`в ответе нет job_id: ${JSON.stringify(resp.data)}`);
        }
        this.logger.log(`NEXARA: async-джоба поставлена job_id=${jobId} (${basePath})`);
        return { jobId, basePath };
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`Nexara async: постановка не удалась (${describe(lastError)})`);
  }

  /** Свой поллинг: in_progress — ждём, complete — забираем result, error — падаем */
  private async waitForResult(jobId: string, basePath: string): Promise<NexaraTranscriptionData> {
    const deadline = Date.now() + MAX_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      let payload: { status?: string; result?: NexaraTranscriptionData; error?: unknown };
      try {
        const resp = await axios.get(`${NEXARA_BASE}${basePath}/${jobId}`, {
          headers: { Authorization: `Bearer ${this.apiKey}` },
          timeout: POLL_TIMEOUT_MS,
        });
        payload = resp.data ?? {};
      } catch (pollError) {
        // Сетевой сбой отдельного GET не роняет джобу — Nexara считает дальше
        this.logger.log(`NEXARA: поллинг job_id=${jobId} ошибся, продолжаем`, {
          reason: describe(pollError),
        });
        continue;
      }

      if (payload.status === 'complete') {
        if (!payload.result) {
          throw new Error(`Nexara async job ${jobId}: status=complete, но result пуст`);
        }
        return payload.result;
      }
      if (payload.status === 'error') {
        const reason =
          typeof payload.error === 'string' ? payload.error : JSON.stringify(payload.error ?? 'без причины');
        throw new Error(`Nexara async job ${jobId}: error: ${reason}`);
      }
    }
    throw new Error(`Nexara async job ${jobId}: не завершилась за ${MAX_WAIT_MS / 60_000} мин`);
  }
}

/** Единое описание ошибки для логов/ответа шлюза */
function safeReason(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function describe(error: unknown): string {
  const reason = (error as { response?: { data?: unknown } })?.response?.data ?? (error as Error)?.message ?? String(error);
  return typeof reason === 'string' ? reason : safeReason(reason);
}
