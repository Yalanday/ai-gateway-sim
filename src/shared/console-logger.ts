/**
 * Минимальный логгер шлюза вместо LokiLogger (приватный gnzs-пакет в симулятор
 * не тянем). Правило lessons 2026-12-03: в catch только console.* — никакой
 * логгер не fail-safe, транспорт может кинуть из catch-пути.
 */
export interface GatewayLogger {
  log(message: string, meta?: Record<string, unknown>): void;

  error(message: string, meta?: Record<string, unknown>): void;
}

export const consoleLogger: GatewayLogger = {
  log(message, meta) {
    if (meta) {
      console.log(`${message} ${JSON.stringify(meta)}`);
    } else {
      console.log(message);
    }
  },

  error(message, meta) {
    if (meta) {
      console.error(`${message} ${JSON.stringify(meta)}`);
    } else {
      console.error(message);
    }
  },
};
