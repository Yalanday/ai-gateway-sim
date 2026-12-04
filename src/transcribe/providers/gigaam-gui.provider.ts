import { Inject, Injectable } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import FormData from 'form-data';
import { NexaraTranscriptionData, TranscriptionSegment } from '../interfaces/nexara-format.interface';
import { TranscribeProvider } from './provider.interface';
import { GatewayLogger } from '../../shared/console-logger';
import { describe } from './nexara.provider';

/** Таймаут на скачивание аудио с внешнего линка */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Синхронный вызов: часовой звонок считается минуты — таймаут 10+ мин */
const API_TIMEOUT_MS = 600_000;

/** Ретраи: 1 повтор на 5xx/таймаут/сеть; на 4xx не ретраим (детерминированные) */
const RETRY_ATTEMPTS = 2;
const RETRY_PAUSE_MS = 5_000;

/** Ответ GigaAMGUI (OpenAI-совместимый, response_format=diarized_json) */
interface GigaamGuiTranscription {
  task: string;
  duration: number;
  text: string;
  segments: {
    start: number;
    end: number;
    /** произвольные метки спикеров ("A"/"B"…) — НЕ роли */
    speaker: string;
    text: string;
  }[];
}

/**
 * GigaAMGUI — локальный GUI-сервис на GPU (REST API; в будущем — Docker-контейнер).
 * Аудио принимается ТОЛЬКО файлом — шлюз скачивает по ссылке сам и льёт multipart.
 * Метки спикеров ("A"/"B") приводим к speaker_N по порядку первого появления:
 * первый говоривший → speaker_0, роли раскладывает LLM-шаг бэка как раньше
 * (портировано из бэка libs/gigaam-gui).
 */
@Injectable()
export class GigaamGuiProvider implements TranscribeProvider {
  readonly name = 'gigaam_gui';

  private readonly api: AxiosInstance;
  private readonly downloadApi: AxiosInstance;

  constructor(@Inject('GATEWAY_LOGGER') private readonly logger: GatewayLogger) {
    const url = (process.env.GIGAAM_GUI_URL ?? '').trim().replace(/\/+$/, '');
    const apiKey = (process.env.GIGAAM_GUI_KEY ?? '').trim();
    this.api = axios.create({
      baseURL: url,
      timeout: API_TIMEOUT_MS,
      headers: apiKey ? { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } : {},
    });
    this.downloadApi = axios.create({ timeout: DOWNLOAD_TIMEOUT_MS });
  }

  /** Транскрибация звонка по ссылке: скачиваем сами, отправляем файлом. Nexara-формат */
  async transcribe(link: string): Promise<NexaraTranscriptionData> {
    if (!(process.env.GIGAAM_GUI_URL ?? '').trim()) {
      throw new Error('GIGAAM_GUI_URL не задан: провайдер gigaam_gui не настроен');
    }

    const audio = await this.downloadAudio(link);
    const t0 = Date.now();
    const raw = await this.transcribeWithRetries(audio);
    const elapsedMs = Date.now() - t0;

    const mapped = this.mapToNexaraFormat(raw);
    const durationSec = mapped.duration || 0;
    const rtf = durationSec > 0 ? (elapsedMs / 1000 / durationSec).toFixed(3) : null;
    this.logger.log(
      `GIGAAMGUI: готово за ${(elapsedMs / 1000).toFixed(1)}с — аудио ${durationSec}с, ` +
        `сегментов ${mapped.segments.length}, rtf ${rtf ?? '—'}`,
    );
    return mapped;
  }

  /** Скачивание в Buffer: пакет form-data не понимает глобальный Blob (source.on is not a function) */
  private async downloadAudio(link: string): Promise<{ buffer: Buffer; contentType: string }> {
    try {
      const resp = await this.downloadApi.get(link, { responseType: 'arraybuffer' });
      const contentType = String(resp.headers?.['content-type'] ?? 'audio/mpeg');
      return { buffer: Buffer.from(resp.data), contentType };
    } catch (error) {
      this.logger.error(`GIGAAMGUI: не удалось скачать аудио ${link}`, { reason: describe(error) });
      throw error;
    }
  }

  /** POST /v1/audio/transcriptions multipart-ом; ретраи 5xx/сеть, 4xx — сразу наружу */
  private async transcribeWithRetries(
    audio: { buffer: Buffer; contentType: string },
  ): Promise<GigaamGuiTranscription> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= RETRY_ATTEMPTS + 1; attempt++) {
      try {
        const form = new FormData();
        form.append('file', audio.buffer, {
          filename: 'audio.mp3',
          contentType: audio.contentType,
        });
        form.append('model', 'v3_e2e_rnnt');
        form.append('diarize', 'true');
        form.append('diarization_backend', 'pyannote');
        form.append('response_format', 'diarized_json');
        const resp = await this.api.post<GigaamGuiTranscription>('/v1/audio/transcriptions', form);
        return resp.data;
      } catch (error) {
        lastError = error;
        const status = (error as { response?: { status?: number } })?.response?.status;
        const isRetryable = !status || status >= 500;
        this.logger.error(`GIGAAMGUI: попытка ${attempt}/${RETRY_ATTEMPTS + 1} не удалась (status ${status ?? 'сеть'})`, {
          reason: describe(error).slice(0, 300),
        });
        if (!isRetryable || attempt > RETRY_ATTEMPTS) {
          throw error;
        }
        await this.pause(RETRY_PAUSE_MS);
      }
    }
    throw lastError;
  }

  /**
   * Маппинг в Nexara verbose_json (task=diarize). Метки спикеров приводим
   * к speaker_N по порядку ПЕРВОГО появления (портировано из бэка)
   */
  protected mapToNexaraFormat(raw: GigaamGuiTranscription): NexaraTranscriptionData {
    const speakerMap = new Map<string, string>();
    const mapSpeaker = (label: string): string => {
      if (!speakerMap.has(label)) {
        speakerMap.set(label, `speaker_${speakerMap.size}`);
      }
      return speakerMap.get(label);
    };

    const segments: TranscriptionSegment[] = (raw.segments ?? []).map((seg) => ({
      start: seg.start,
      end: seg.end,
      speaker: mapSpeaker(seg.speaker),
      text: seg.text,
    }));

    return {
      task: 'diarize',
      duration: raw.duration || segments[segments.length - 1]?.end || 0,
      language: 'ru',
      segments,
      text: raw.text || segments.map((seg) => seg.text).join(' '),
    };
  }

  /** Пауза (protected — переопределяется в тестах) */
  protected pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
