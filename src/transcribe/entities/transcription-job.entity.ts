import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { NexaraTranscriptionData } from '../interfaces/nexara-format.interface';

/** Статусы внутренней джобы транскрибации шлюза */
export enum TranscriptionJobStatus {
  QUEUED = 0,
  PROCESSING = 1,
  DONE = 2,
  FAILED = -1,
}

/** Имена статусов для API-ответа */
export const STATUS_NAMES: Record<TranscriptionJobStatus, string> = {
  [TranscriptionJobStatus.QUEUED]: 'queued',
  [TranscriptionJobStatus.PROCESSING]: 'processing',
  [TranscriptionJobStatus.DONE]: 'done',
  [TranscriptionJobStatus.FAILED]: 'failed',
};

/**
 * Джоба транскрибации в AI-схеме базы Кроноса (gnzs_platform_pg, задача
 * gateway-kronos-webhook). PK id — bigserial, pg-драйвер отдаёт его строкой.
 * webhook — непрозрачный JSON-passthrough отправителя ({call_id, account_id,...}),
 * гейтвей его не интерпретирует; перед отправкой хука дополняет job_id.
 */
@Entity({ schema: 'ai', name: 'transcription_jobs' })
export class TranscriptionJobEntity {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: string;

  /** Внутренний ID аккаунта платформы (заголовок x-account-id); null — тест без аккаунта */
  @Column({ type: 'integer', nullable: true })
  accountId: number | null;

  /** Ссылка на аудио (качает движок или сам шлюз — зависит от провайдера) */
  @Column({ type: 'text' })
  link: string;

  /** Passthrough-данные отправителя + job_id перед хуком */
  @Column({ type: 'jsonb' })
  webhook: Record<string, unknown>;

  /** Числовой id движка (enum TranscriptionProviderId; 0 = fake) */
  @Column({ type: 'smallint' })
  providerId: number;

  @Column({ type: 'smallint', default: TranscriptionJobStatus.QUEUED })
  status: TranscriptionJobStatus;

  /** Результат в Nexara-формате (при done) */
  @Column({ type: 'jsonb', nullable: true })
  result: NexaraTranscriptionData | null;

  /** Причина падения движка (при failed) */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
