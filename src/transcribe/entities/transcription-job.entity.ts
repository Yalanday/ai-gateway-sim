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

@Entity('transcription_jobs')
export class TranscriptionJobEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'varchar', length: 32 })
  provider: string;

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
