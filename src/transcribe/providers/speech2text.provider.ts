import { Inject, Injectable } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import FormData from 'form-data';
import { NexaraTranscriptionData, TranscriptionSegment } from '../interfaces/nexara-format.interface';
import { TranscribeProvider } from './provider.interface';
import { GatewayLogger } from '../../shared/console-logger';
import { normalizeSpeakerLabel, parseClock } from './speaker.utils';
import { describe } from './nexara.provider';

/** Таймаут на скачивание аудио с внешнего линка (fallback file-режима) */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Таймаут HTTP на вызовы API Speech2Text: постановка/поллинг — короткие */
const API_TIMEOUT_MS = 30_000;

/** Пауза между опросами статуса задачи */
const POLL_INTERVAL_MS = 5_000;

/** 60 опросов × 5 с = до 5 минут на задачу */
const POLL_MAX_ATTEMPTS = 60;

/** Статус задачи при опросе GET /{taskId} (openapi описывает массив, живой API отдаёт объект) */
interface S2tTaskStatus {
  status?: { code?: number; description?: string } | { code?: number; description?: string }[];

  /** link-режим: meta появляется только в статусе (при постановке file_meta пуст) */
  file_meta?: { duration?: string };
}

/** Коды статусов Speech2Text: 80 получен, 100 в работе, 200 готов, 501 ошибка (0 — создана) */
const S2T_CODE = { RECEIVED: 80, PROCESSING: 100, COMPLETED: 200, ERROR: 501 } as const;

/**
 * Speech2Text (speech2text.ru) — схема 1-в-1 с nexara: ССЫЛКА приоритетно
 * (POST /task/link {lang, url} → id → свой поллинг GET /{taskId} → result/json),
 * S2T качает сам. Fallback — качаем стримом и ставим задачу файлом
 * (POST /task/file), в т.ч. если задача по ссылке вернула 501.
 * Коды статусов: 80 получен → 100 в работе → 200 готов / 501 ошибка.
 * Ответ приводится к формату Nexara verbose_json (task=diarize).
 * multi_channel=0 — монорежим с авто-спикерами (поканальный дублирует звук, проверено 24.11).
 */
@Injectable()
export class Speech2TextProvider implements TranscribeProvider {
  readonly name = 'speech2text';

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly api: AxiosInstance;
  private readonly downloadApi: AxiosInstance;

  constructor(@Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger) {
    this.baseUrl = (process.env.TRANSCRIBER_S2T_URL ?? '').trim().replace(/\/+$/, '');
    this.apiKey = (process.env.TRANSCRIBER_S2T_KEY ?? '').trim();
    this.api = axios.create({
      baseURL: this.baseUrl,
      timeout: API_TIMEOUT_MS,
      headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' } : {},
    });
    this.downloadApi = axios.create({ timeout: DOWNLOAD_TIMEOUT_MS });
  }

  async transcribe(url: string): Promise<NexaraTranscriptionData> {
    if (!this.baseUrl || !this.apiKey) {
      throw new Error('TRANSCRIBER_S2T_URL / TRANSCRIBER_S2T_KEY не заданы: провайдер speech2text не настроен');
    }

    try {
      return await this.transcribeByLink(url);
    } catch (linkError) {
      this.logger.log(`S2T: link-режим не сработал, fallback на скачивание файлом`, {
        reason: describe(linkError),
      });
      return await this.transcribeByDownloadedFile(url);
    }
  }

  /** Приоритетный путь: ссылка уходит в S2T, файл качает он сам */
  private async transcribeByLink(url: string): Promise<NexaraTranscriptionData> {
    const { taskId } = await this.createLinkTask(url);
    return await this.pollAndGetResult(taskId);
  }

  /** Fallback: качаем аудио сами и ставим задачу файлом */
  private async transcribeByDownloadedFile(url: string): Promise<NexaraTranscriptionData> {
    const audio = await this.downloadAudio(url);
    const { taskId, metaDurationSec } = await this.createFileTask(audio);
    return await this.pollAndGetResult(taskId, metaDurationSec);
  }

  /** Скачивание в Buffer: пакет form-data не понимает глобальный Blob (source.on is not a function) */
  private async downloadAudio(link: string): Promise<{ buffer: Buffer; contentType: string }> {
    try {
      const resp = await this.downloadApi.get(link, { responseType: 'arraybuffer' });
      const contentType = String(resp.headers?.['content-type'] ?? 'audio/mpeg');
      return { buffer: Buffer.from(resp.data), contentType };
    } catch (error) {
      this.logger.error(`S2T: не удалось скачать аудио ${link}`, { reason: describe(error) });
      throw error;
    }
  }

  /** POST /task/link: JSON с ссылкой, S2T качает сам. file_meta при постановке пустой */
  private async createLinkTask(url: string): Promise<{ taskId: string }> {
    try {
      const resp = await this.api.post<{ id?: string }>('/task/link', { lang: 'ru', url });
      if (!resp.data?.id) {
        throw new Error(`Speech2Text не вернул id задачи: ${JSON.stringify(resp.data)}`);
      }
      this.logger.log(`S2T: link-задача поставлена id=${resp.data.id}`);
      return { taskId: resp.data.id };
    } catch (error) {
      this.logger.error('S2T: не удалось поставить link-задачу', { reason: describe(error) });
      throw error;
    }
  }

  /** Fallback-постановка: multipart с файлом (Buffer + contentType) */
  private async createFileTask(
    audio: { buffer: Buffer; contentType: string },
  ): Promise<{ taskId: string; metaDurationSec: number }> {
    const form = new FormData();
    form.append('file', audio.buffer, {
      filename: 'audio.mp3',
      contentType: audio.contentType,
    });
    form.append('lang', 'ru');
    form.append('multi_channel', '0');

    try {
      const resp = await this.api.post<{ id?: string; file_meta?: { duration?: string } }>('/task/file', form);
      if (!resp.data?.id) {
        throw new Error(`Speech2Text не вернул id задачи: ${JSON.stringify(resp.data)}`);
      }
      return { taskId: resp.data.id, metaDurationSec: parseClock(resp.data.file_meta?.duration) };
    } catch (error) {
      this.logger.error('S2T: не удалось создать задачу', { reason: describe(error) });
      throw error;
    }
  }

  private async pollAndGetResult(taskId: string, metaDurationSec?: number): Promise<NexaraTranscriptionData> {
    for (let attempt = 1; attempt <= POLL_MAX_ATTEMPTS; attempt++) {
      let status: S2tTaskStatus;
      try {
        status = (await this.api.get<S2tTaskStatus>(`/${taskId}`)).data;
      } catch (error) {
        const httpStatus = (error as { response?: { status?: number } })?.response?.status;
        if (httpStatus && httpStatus < 500) {
          throw error;
        }
        await this.pause(POLL_INTERVAL_MS);
        continue;
      }

      const rawStatus = status?.status;
      const normalized = Array.isArray(rawStatus) ? rawStatus[rawStatus.length - 1] : rawStatus;
      const code = normalized?.code;
      if (code === S2T_CODE.COMPLETED) {
        // link-режим: duration появляется только здесь (при постановке file_meta пуст)
        const statusDurationSec = parseClock(status?.file_meta?.duration);
        return await this.fetchResult(taskId, metaDurationSec ?? statusDurationSec);
      }
      if (code === S2T_CODE.ERROR) {
        const description = normalized?.description ?? 'unknown';
        this.logger.error(`S2T: задача ${taskId} упала на их стороне`, { description });
        throw new Error(`Speech2Text task ${taskId} failed: ${description}`);
      }
      // 0 / 80 / 100 / без кода — ещё в работе
      await this.pause(POLL_INTERVAL_MS);
    }
    throw new Error(`Speech2Text task ${taskId}: не дождались результата за ${POLL_MAX_ATTEMPTS} опросов`);
  }

  private async fetchResult(taskId: string, metaDurationSec?: number): Promise<NexaraTranscriptionData> {
    const resp = await this.api.get<unknown>(`/${taskId}/result/json`);
    const mapped = this.mapUnknownJsonToNexara(resp.data, metaDurationSec);
    if (!mapped) {
      const head = JSON.stringify(resp.data)?.slice(0, 1500) ?? String(resp.data);
      this.logger.error(`S2T: незнакомая структура result/json для задачи ${taskId}`, { head });
      throw new Error('Speech2Text: структура result/json не распознана — см. лог (сырой JSON)');
    }
    return mapped;
  }

  /**
   * Терпимый разбор недокументированного result/json: ищем массив сегментов
   * в корне или в известных полях, у строк вытаскиваем text/speaker/start/end
   * в разных написаниях (портировано из бэка libs/speech2text)
   */
  protected mapUnknownJsonToNexara(data: unknown, metaDurationSec?: number): NexaraTranscriptionData | null {
    const candidates: unknown[][] = [];
    if (Array.isArray(data)) {
      candidates.push(data);
    } else if (data && typeof data === 'object') {
      for (const key of ['segments', 'rows', 'items', 'result', 'phrases', 'chunks']) {
        const value = (data as Record<string, unknown>)[key];
        if (Array.isArray(value) && value.length > 0) {
          candidates.push(value);
        }
      }
    }

    for (const rows of candidates) {
      const segments = rows
        .map((row) => this.rowToSegment(row))
        .filter((seg): seg is TranscriptionSegment => seg !== null);
      if (segments.length > 0) {
        return {
          duration: metaDurationSec || segments[segments.length - 1].end,
          language: 'ru',
          segments,
          task: 'diarize',
          text: segments.map((seg) => seg.text).join('. '),
        };
      }
    }
    return null;
  }

  /** Одна строка результата → сегмент Nexara-формата, или null если строка не похожа */
  protected rowToSegment(row: unknown): TranscriptionSegment | null {
    if (!row || typeof row !== 'object') {
      return null;
    }
    const r = row as Record<string, unknown>;
    const text = firstString(r, ['text', 'Text', 'content', 'phrase']);
    if (!text) {
      return null;
    }
    const time = (r.time && typeof r.time === 'object' ? r.time : {}) as Record<string, unknown>;
    const speakerRaw = firstString(r, ['speaker', 'Speaker', 'speaker_name', 'who']) ?? 'unknown';
    // S2T даёт спикера числом канала (0/1) — приводим к метке speaker_N Nexara-формата
    const channelNum = Number(speakerRaw);
    const speakerLabel = Number.isFinite(channelNum) && speakerRaw.trim() !== '' ? `speaker_${channelNum}` : speakerRaw;
    const start = firstTime(time, ['from', 'start', 'begin']) ?? firstTime(r, ['start', 'Start', 'begin', 'from']);
    const end = firstTime(time, ['to', 'end', 'finish']) ?? firstTime(r, ['end', 'End', 'finish', 'to']);
    return {
      start: start ?? 0,
      end: end ?? start ?? 0,
      speaker: normalizeSpeakerLabel(speakerLabel),
      text,
    };
  }

  /** Пауза (protected — переопределяется в тестах) */
  protected pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
    if (typeof value === 'number') {
      return String(value);
    }
  }
  return undefined;
}

/** Число секунд ИЛИ строка «ч:мм:сс»/«мм:сс» → секунды; иначе undefined */
function firstTime(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string') {
      const seconds = parseClock(value);
      if (seconds !== undefined) {
        return seconds;
      }
    }
  }
  return undefined;
}
