import { ArrayNotEmpty, IsArray, IsIn, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ChatMessageDto {
  @IsIn(['system', 'user', 'assistant', 'tool'])
  role: string;

  @IsString()
  content: string;
}

export class ChatCompletionRequestDto {
  /** Модель; не задана → LLM_MODEL из env (proxy-режим) */
  @IsOptional()
  @IsString()
  model?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages: ChatMessageDto[];

  @IsOptional()
  @IsNumber()
  temperature?: number;

  @IsOptional()
  @IsNumber()
  max_tokens?: number;
}
