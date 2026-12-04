import { BadGatewayException, Injectable } from '@nestjs/common';
import axios from 'axios';
import { ChatCompletionRequestDto } from './dto/chat-completion.dto';

/** Синхронный форвард в LLM: часовые конвейерные вызовы — таймаут 10+ мин */
const PROXY_TIMEOUT_MS = 600_000;

/**
 * OpenAI-совместимый endpoint /v1/chat/completions.
 * Режимы (env LLM_MODE): fake — детерминированная заглушка для тестов без ключей;
 * proxy — форвард в реальный OpenAI-совместимый API (GLM api.z.ai).
 * Бэк переключается на шлюз одной env GTP_BASE_URL — без правок кода.
 */
@Injectable()
export class LlmService {
  private get mode(): string {
    return (process.env.LLM_MODE ?? 'fake').trim().toLowerCase();
  }

  get llmMode(): string {
    return this.mode;
  }

  async complete(dto: ChatCompletionRequestDto) {
    if (this.mode === 'proxy') {
      return await this.proxy(dto);
    }
    return this.fake(dto);
  }

  /** Форвард в реальный API: ответ отдаём как есть (он уже OpenAI-совместимый) */
  private async proxy(dto: ChatCompletionRequestDto) {
    const upstreamBase = (process.env.LLM_UPSTREAM_URL ?? '').trim().replace(/\/+$/, '');
    const apiKey = (process.env.LLM_API_KEY ?? '').trim();
    if (!upstreamBase || !apiKey) {
      throw new BadGatewayException('LLM_MODE=proxy, но LLM_UPSTREAM_URL / LLM_API_KEY не заданы');
    }

    const model = dto.model || (process.env.LLM_MODEL ?? '').trim() || 'glm-4.6';
    // env может задавать и base (…/v4), и полный URL до /chat/completions — терпим оба
    const upstreamUrl = /\/chat\/completions\/?$/.test(upstreamBase)
      ? upstreamBase
      : `${upstreamBase}/chat/completions`;
    try {
      const resp = await axios.post(
        upstreamUrl,
        { ...dto, model },
        { headers: { Authorization: `Bearer ${apiKey}` }, timeout: PROXY_TIMEOUT_MS },
      );
      return resp.data;
    } catch (error) {
      // В catch только console.* (lessons 2026-12-03)
      const reason = error?.response?.data ?? error?.message ?? String(error);
      console.error('[llm:proxy] upstream failed:', reason);
      const message = typeof reason === 'string' ? reason : JSON.stringify(reason);
      throw new BadGatewayException(`LLM upstream failed: ${message}`);
    }
  }

  /** Детерминированная заглушка: эхо последнего user-сообщения, валидный OpenAI-формат */
  private fake(dto: ChatCompletionRequestDto) {
    const model = dto.model || (process.env.LLM_MODEL ?? 'fake-llm');
    const lastUser = [...dto.messages].reverse().find((m) => m.role === 'user');
    const preview = (lastUser?.content ?? '').replace(/\s+/g, ' ').slice(0, 300);
    const content =
      `[ai-gateway-sim] fake LLM. Сообщений: ${dto.messages.length}. ` +
      `Последнее user: «${preview}${(lastUser?.content ?? '').length > 300 ? '…' : ''}»`;

    const promptTokens = dto.messages.reduce((sum, m) => sum + Math.ceil((m.content?.length ?? 0) / 4), 0);
    const completionTokens = Math.ceil(content.length / 4);

    return {
      id: `chatcmpl-fake-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content },
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
  }
}
