/**
 * Единый контракт ответа шлюза — формат Nexara verbose_json (task=diarize).
 * Все движки шлюза приводят свой вывод к нему; сырые форматы движков
 * не покидают шлюз (бэк ест только этот контракт — TranscribationNexaraData).
 */
export interface TranscriptionSegment {
  /** Время окончания сегмента в секундах */
  end: number;

  /** Идентификатор спикера */
  speaker: string;

  /** Время начала сегмента в секундах */
  start: number;

  /** Текст сегмента */
  text: string;
}

export interface NexaraTranscriptionData {
  /** Общая длительность аудио в секундах */
  duration: number;

  /** Язык транскрипции */
  language: string;

  /** Массив сегментов разговора */
  segments: TranscriptionSegment[];

  /** Тип задачи (диаризация) */
  task: string;

  /** Полный текст транскрипции */
  text: string;
}
