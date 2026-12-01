/**
 * Logger em stderr (stdout é do protocolo MCP em stdio), uma linha JSON por evento.
 * Redige chaves sensíveis por nome e qualquer ocorrência dos segredos registrados.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
/**
 * Chaves de log sempre redigidas: credenciais, documentos, dados pessoais e de cartão (LGPD/PCI).
 * Regra de ouro: logue só metadados (método, caminho, status, tempo). Nunca corpos de requisição ou resposta.
 */
const SENSITIVE_KEY =
  /(api[-_]?key|access[-_]?token|token|secret|password|passwd|private[-_]?key|authorization|cookie|cpf|cnpj|document|card|ccv|cvv|cvc|email|phone|mobile|pix|address|postal|zip|holder|birth|iban|account)/i;
export const REDACTED = "[REDACTED]";

/** Remove os segredos e suas formas codificadas em URL (ex.: "$" vira "%24"). */
export function redactString(value: string, secrets: readonly string[]): string {
  let result = value;
  for (const secret of secrets) {
    if (secret.length < 8) continue;
    for (const form of new Set([secret, encodeURIComponent(secret), encodeURI(secret)])) {
      result = result.split(form).join(REDACTED);
    }
  }
  return result;
}

export function redact(value: unknown, secrets: readonly string[], depth = 0): unknown {
  if (depth > 6) return "[...]";
  if (typeof value === "string") return redactString(value, secrets);
  if (Array.isArray(value)) return value.map(item => redact(item, secrets, depth + 1));
  if (value instanceof Error) return { name: value.name, message: redactString(value.message, secrets) };
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) ? REDACTED : redact(item, secrets, depth + 1)
      ])
    );
  }
  return value;
}

export function createLogger(
  level: LogLevel,
  secrets: readonly (string | undefined)[] = [],
  write: (line: string) => void = line => process.stderr.write(`${line}\n`)
): Logger {
  const known = secrets.filter((secret): secret is string => typeof secret === "string" && secret.length >= 8);
  const emit = (eventLevel: LogLevel, message: string, data?: Record<string, unknown>): void => {
    if (LEVELS[eventLevel] < LEVELS[level]) return;
    const entry = {
      ts: new Date().toISOString(),
      level: eventLevel,
      msg: redactString(message, known),
      ...(data ? (redact(data, known) as Record<string, unknown>) : {})
    };
    write(JSON.stringify(entry));
  };
  return {
    debug: (message, data) => emit("debug", message, data),
    info: (message, data) => emit("info", message, data),
    warn: (message, data) => emit("warn", message, data),
    error: (message, data) => emit("error", message, data)
  };
}
