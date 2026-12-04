import { IsInt, IsObject, IsOptional, IsString } from 'class-validator';

export class TranscribeRequestDto {
  /** Ссылка на аудио (шлюз всегда принимает ссылку; движку отдаёт как он хочет) */
  @IsString()
  link: string;

  /**
   * Непрозрачный passthrough-JSON отправителя (например {call_id, account_id}).
   * Гейтвей хранит как есть и возвращает в хуке, дополнив job_id.
   */
  @IsObject()
  webhook: Record<string, unknown>;

  /** Ручной оверрайд движка (числовой id, enum TranscriptionProviderId); в конвейере не шлётся */
  @IsOptional()
  @IsInt()
  provider?: number;
}
