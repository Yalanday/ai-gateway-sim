import { NexaraTranscriptionData } from '../interfaces/nexara-format.interface';

/**
 * Движок транскрибации внутри шлюза. Контракт входа — ВСЕГДА ссылка на аудио:
 * движок (или шлюз за него) сам решает, тянуть по ссылке или пересылать файлом.
 * Выход — единый Nexara-формат.
 */
export interface TranscribeProvider {
  readonly name: string;

  transcribe(url: string): Promise<NexaraTranscriptionData>;
}
