/**
 * Минимальный логгер шлюза вместо LokiLogger (приватный gnzs-пакет в симулятор
 * не тянем). Правило lessons 2026-12-03: в catch только console.* — никакой
 * логгер не fail-safe, транспорт может кинуть из catch-пути.
 */
export interface GatewayLogger {
  log(message: string, meta?: Record<string, unknown>): void;

  error(message: string, meta?: Record<string, unknown>): void;
}

/** JSON.stringify безопасный: circular/BigInt не роняют процесс */
function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const consoleLogger: GatewayLogger = {
  log(message, meta) {
    if (meta) {
      console.log(`${message} ${safeStringify(meta)}`);
    } else {
      console.log(message);
    }
  },

  error(message, meta) {
    if (meta) {
      console.error(`${message} ${safeStringify(meta)}`);
    } else {
      console.error(message);
    }
  },
};
