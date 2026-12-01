import * as z from "zod/v4";
import { API_KEY_ENV, validateApiKeyForEnv } from "./constants.js";

/** Erro de configuração. A mensagem nunca contém valores das variáveis, só nomes e regras. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

const blankToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const ConfigSchema = z.object({
  apiKey: z.preprocess(
    blankToUndefined,
    z.string({ error: "é obrigatória" }).min(8, { error: "parece curta demais para uma chave válida" })
  ),
  mcpEnv: z.preprocess(blankToUndefined, z.enum(["sandbox", "production"]).default("sandbox")),
  writeLevel: z.preprocess(blankToUndefined, z.enum(["none", "standard", "high"]).default("none")),
  /**
   * Como operações R2/R3 são confirmadas:
   * - elicitation: só com confirmação humana pelo cliente (pergunta direta ao usuário, sem passar pelo modelo);
   *   se o cliente não suportar, a operação é bloqueada.
   * - auto: elicitation quando o cliente suporta; senão, prévia + token.
   * - token: sempre prévia + token (o modelo vê o token; a aprovação humana depende do prompt de permissão do cliente).
   * Padrão: elicitation em produção, auto em sandbox.
   */
  confirmationMode: z.preprocess(blankToUndefined, z.enum(["elicitation", "auto", "token"]).optional()),
  transport: z.preprocess(blankToUndefined, z.enum(["stdio", "http"]).default("stdio")),
  httpHost: z.preprocess(blankToUndefined, z.string().default("127.0.0.1")),
  httpPort: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65_535).default(3000)),
  httpToken: z.preprocess(blankToUndefined, z.string().optional()),
  allowedHosts: z.preprocess(
    value => (typeof value === "string" ? value.split(",").map(item => item.trim().toLowerCase()).filter(Boolean) : value),
    z.array(z.string().regex(HOSTNAME, { error: "use só nomes de host, sem esquema, porta ou caminho" })).default([])
  ),
  timeoutMs: z.preprocess(blankToUndefined, z.coerce.number().int().min(1_000).max(120_000).default(30_000)),
  logLevel: z.preprocess(blankToUndefined, z.enum(["debug", "info", "warn", "error"]).default("info"))
});

type ParsedConfig = z.infer<typeof ConfigSchema>;
export type ConfirmationMode = "elicitation" | "auto" | "token";
export type Config = Omit<ParsedConfig, "confirmationMode"> & { confirmationMode: ConfirmationMode };
export type WriteLevel = Config["writeLevel"];

/** Nome da variável de ambiente de cada campo, para mensagens de erro úteis. */
const ENV_NAMES: Record<keyof ParsedConfig, string> = {
  apiKey: API_KEY_ENV,
  mcpEnv: "MCP_ENV",
  writeLevel: "WRITE_LEVEL",
  confirmationMode: "CONFIRMATION_MODE",
  transport: "TRANSPORT",
  httpHost: "HTTP_HOST",
  httpPort: "HTTP_PORT",
  httpToken: "MCP_HTTP_TOKEN",
  allowedHosts: "HTTP_ALLOWED_HOSTS",
  timeoutMs: "REQUEST_TIMEOUT_MS",
  logLevel: "LOG_LEVEL"
};

/**
 * Token aleatório o bastante: 43+ caracteres (32 bytes em base64url) e alguma variedade.
 * Gere com `openssl rand -hex 32` (64 caracteres) ou `openssl rand -base64 32`.
 */
export function isStrongToken(token: string): boolean {
  return token.length >= 43 && new Set(token).size >= 10;
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

/** Lê e valida a configuração. Falha cedo, com mensagem clara e sem expor valores. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const raw = Object.fromEntries(
    (Object.keys(ENV_NAMES) as (keyof ParsedConfig)[]).map(field => [field, env[ENV_NAMES[field]]])
  );
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(issue => {
      const field = issue.path[0] as keyof ParsedConfig | undefined;
      const name = field ? ENV_NAMES[field] : "configuração";
      return `- ${name}: ${issue.message}`;
    });
    throw new ConfigError(`Configuração inválida:\n${lines.join("\n")}`);
  }

  const data = parsed.data;
  const keyProblem = validateApiKeyForEnv(data.apiKey, data.mcpEnv);
  if (keyProblem) throw new ConfigError(`Configuração inválida:\n- ${API_KEY_ENV}: ${keyProblem}`);

  if (data.transport === "http") {
    // Toda execução HTTP exige token, inclusive em loopback: atrás de um proxy reverso,
    // qualquer um que alcance o proxy (ou qualquer processo local) alcançaria o servidor.
    const problems: string[] = [];
    if (!data.httpToken) problems.push("- MCP_HTTP_TOKEN: obrigatório com TRANSPORT=http (gere com: openssl rand -hex 32)");
    else if (!isStrongToken(data.httpToken)) {
      problems.push("- MCP_HTTP_TOKEN: fraco demais; use 43+ caracteres aleatórios (ex.: openssl rand -hex 32)");
    }
    if (!isLoopbackHost(data.httpHost) && data.allowedHosts.length === 0) {
      problems.push("- HTTP_ALLOWED_HOSTS: obrigatório quando HTTP_HOST não é loopback");
    }
    if (problems.length > 0) {
      throw new ConfigError(`Configuração insegura para TRANSPORT=http:\n${problems.join("\n")}`);
    }
  }

  return {
    ...data,
    confirmationMode: data.confirmationMode ?? (data.mcpEnv === "production" ? "elicitation" : "auto")
  };
}
