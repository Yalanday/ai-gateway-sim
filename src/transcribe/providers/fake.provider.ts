import { Injectable } from '@nestjs/common';
import { NexaraTranscriptionData } from '../interfaces/nexara-format.interface';
import { TranscribeProvider } from './provider.interface';

/** Задержка имитации работы движка, мс */
const FAKE_DELAY_MS = 2_000;

/**
 * Заглушка для смоук-тестов шлюза без внешних сервисов и ключей:
 * пауза ~2с + фиксированный диалог двух спикеров в Nexara-формате.
 */
@Injectable()
export class FakeProvider implements TranscribeProvider {
  readonly name = 'fake';

  async transcribe(url: string): Promise<NexaraTranscriptionData> {
    await new Promise((resolve) => setTimeout(resolve, FAKE_DELAY_MS));

    const segments = [
      { start: 0.4, end: 6.2, speaker: 'speaker_0', text: 'Компания Гинезис, Евгения, здравствуйте.' },
      { start: 6.8, end: 12.5, speaker: 'speaker_1', text: 'Здравствуйте, я по поводу вашего тарифа, сколько стоит?' },
      { start: 13.1, end: 31.0, speaker: 'speaker_0', text: 'На одного пользователя сумма три тысячи шестьдесят рублей на сто восемьдесят четыре дня.' },
      { start: 31.6, end: 44.2, speaker: 'speaker_1', text: 'А скидки какие-нибудь есть для новых клиентов?' },
      { start: 44.8, end: 58.0, speaker: 'speaker_0', text: 'Да, при оплате сразу за год — десять процентов. Сейчас всё посчитаю и вышлю счёт.' },
    ];

    return {
      task: 'diarize',
      language: 'ru',
      duration: 58.0,
      segments,
      text: segments.map((s) => s.text).join(' '),
    };
  }
}
