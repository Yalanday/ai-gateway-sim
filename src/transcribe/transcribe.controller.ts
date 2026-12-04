import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { TranscribeService } from './transcribe.service';
import { TranscribeRequestDto } from './dto/transcribe-request.dto';

@Controller('transcribe')
export class TranscribeController {
  constructor(private readonly transcribeService: TranscribeService) {}

  /** Принять ссылку в обработку: мгновенный ответ job_id, движок гонит воркер */
  @Post()
  transcribe(@Body() dto: TranscribeRequestDto) {
    return this.transcribeService.createJob(dto);
  }

  /** Статус джобы: queued | processing | done (result) | failed (error) */
  @Get(':id')
  status(@Param('id') id: string) {
    return this.transcribeService.getJob(id);
  }
}
