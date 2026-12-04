import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { TranscribeService } from './transcribe.service';
import { TranscribeRequestDto } from './dto/transcribe-request.dto';

@Controller('transcribe')
export class TranscribeController {
  constructor(private readonly transcribeService: TranscribeService) {}

  /**
   * Принять ссылку в обработку: мгновенный ответ job_id, движок гонит воркер.
   * Заголовок x-account-id — внутренний ID аккаунта платформы: по нему шлюз берёт
   * per-account настройки движка (ai.account_transcription_settings). Без заголовка —
   * дефолт каталога (ручные тесты). Провайдер в body — только для ручного оверрайда
   */
  @Post()
  transcribe(@Body() dto: TranscribeRequestDto, @Headers('x-account-id') accountHeader?: string) {
    const accountId = Number(accountHeader);
    return this.transcribeService.createJob(dto, Number.isFinite(accountId) && accountHeader ? accountId : null);
  }

  /** Статус джобы: queued | processing | done (result) | failed (error) */
  @Get(':id')
  status(@Param('id') id: string) {
    return this.transcribeService.getJob(id);
  }
}
