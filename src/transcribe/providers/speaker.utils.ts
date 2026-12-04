/**
 * Нормализация метки спикера движка в Nexara-формат.
 * SPEAKER_00 → speaker_0, SPEAKER_01 → speaker_1, speaker_0 → speaker_0.
 * Незнакомые метки проходят насквозь (портировано из бэка libs/gigaam).
 */
export function normalizeSpeakerLabel(raw: string): string {
  const match = /^SPEAKER_?(\d+)$/i.exec(raw ?? '');
  return match ? `speaker_${parseInt(match[1], 10)}` : raw;
}

/** «00:01:14» / «01:14» / «14» → секунды; мусор → undefined */
export function parseClock(value: string | undefined): number | undefined {
  if (!value || typeof value !== 'string') {
    return undefined;
  }
  const parts = value.split(':').map((p) => parseInt(p, 10));
  if (parts.some((p) => Number.isNaN(p))) {
    return undefined;
  }
  return parts.reduce((acc, part) => acc * 60 + part, 0);
}
