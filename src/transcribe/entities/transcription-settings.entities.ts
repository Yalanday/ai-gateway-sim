import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Источник настройки: для какого проекта гейт хранит конфиг аккаунта */
export enum GatewaySettingsSource {
  /** GenAI Calls (транскрибация звонков) */
  GenAICalls = 1,
  /** AI Agent */
  AIAgent = 2,
}

/** Каталог движков транскрибации (ai.transcription_providers, срез 10) */
@Entity({ schema: 'ai', name: 'transcription_providers' })
export class TranscriptionProviderEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'boolean', default: true })
  isEnabled: boolean;

  /** Параметры движка по умолчанию (модель, диаризация, язык) */
  @Column({ type: 'jsonb', nullable: true })
  data: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}

/**
 * Настройки per-account у гейта (ai.account_transcription_settings, срез 10).
 * settings JSONB — непрозрачный конфиг проекта: режимы работы + автотранскрибация,
 * расширяем по мере надобности. Уникальность (account_id, source): у каждого
 * проекта своя настройка на один аккаунт.
 */
@Entity({ schema: 'ai', name: 'account_settings' })
export class AccountTranscriptionSettingsEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** Внутренний ID аккаунта платформы (заголовок x-account-id отправителя) */
  @Column({ type: 'integer' })
  accountId: number;

  /** Для какого проекта настройка (GatewaySettingsSource) */
  @Column({ type: 'smallint' })
  source: number;

  /** Конфиг проекта: {auto_transcription, auto_min_sec, auto_max_sec, ...} */
  @Column({ type: 'jsonb' })
  settings: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
