import { Body, Controller, Post } from '@nestjs/common';
import { LlmService } from './llm.service';
import { ChatCompletionRequestDto } from './dto/chat-completion.dto';

@Controller('v1')
export class LlmController {
  constructor(private readonly llm: LlmService) {}

  /** OpenAI-совместимый путь — бэковый ChatGptApi ходит сюда через GTP_BASE_URL */
  @Post('chat/completions')
  chatCompletions(@Body() dto: ChatCompletionRequestDto) {
    return this.llm.complete(dto);
  }
}
