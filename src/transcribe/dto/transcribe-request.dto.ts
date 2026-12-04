import { IsIn, IsOptional, IsUrl } from 'class-validator';

export class TranscribeRequestDto {
  /** Ссылка на аудио (шлюз всегда принимает ссылку; движку отдаёт как он хочет) */
  @IsUrl({ require_tld: false })
  url: string;

  /** Движок транскрибации; не задан → GATEWAY_DEFAULT_PROVIDER из env */
  @IsOptional()
  @IsIn(['fake', 'nexara', 'speech2text', 'gigaam_gui'])
  provider?: string;
}
