import { Controller, Get } from '@nestjs/common';
import { TranscribeService } from '../transcribe/transcribe.service';

@Controller('health')
export class HealthController {
  constructor(private readonly transcribe: TranscribeService) {}

  @Get()
  get() {
    return {
      status: 'ok',
      service: 'ai-gateway-sim',
      providers: this.transcribe.providerNames,
      default_provider: (process.env.GATEWAY_DEFAULT_PROVIDER ?? 'fake').trim().toLowerCase(),
      llm_mode: process.env.LLM_MODE ?? 'fake',
    };
  }
}
