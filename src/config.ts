import * as z from "zod/v4";
import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { API_KEY_ENV, INTER_ENV, validateApiKeyForEnv } from "./constants.js";

/** Erro de configuração. A mensagem nunca contém valores das variáveis, só nomes e regras. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * Vazio vira "não informado". Vale também para o marcador que o instalador (.mcpb) deixa quando um campo
 * opcional não é preenchido, ex.: "${user_config.conta_corrente}".
 */
const blankToUndefined = (value: unknown): unknown =>
  typeof value === "string" && (value.trim() === "" || /^\$\{user_config\.[A-Za-z0-9_]+\}$/.test(value.trim())) ? undefined : value;

/** Opção de lista: aceita maiúsculas e espaços em volta ("Sandbox ", "High"). */
const option = (value: unknown): unknown => {
  const v = blankToUndefined(value);
  return typeof v === "string" ? v.trim().toLowerCase() : v;
};

/**
 * Variáveis de pasta que o instalador (.mcpb) pode deixar sem expandir nos padrões, ex.: "${HOME}/Downloads/x".
 * Só estes nomes fixos; qualquer outro "${...}" continua inválido.
 */
const PASTAS_DO_INSTALADOR: Record<string, string[]> = { HOME: [], DOWNLOADS: ["Downloads"], DOCUMENTS: ["Documents"], DESKTOP: ["Desktop"] };
export function expandInstallerVars(value: string): string {
  const trimmed = value.trim();
  const match = /^\$\{(HOME|DOWNLOADS|DOCUMENTS|DESKTOP)\}(?=\/|$)/.exec(trimmed);
  if (!match?.[1]) return trimmed;
  return join(homedir(), ...(PASTAS_DO_INSTALADOR[match[1]] ?? []), trimmed.slice(match[0].length));
}

/** Caminho de arquivo/pasta local: absoluto ou começando com "~/" (o diretório de trabalho do cliente é imprevisível). */
const localPathString = z
  .string({ error: "é obrigatório" })
  .max(1024, { error: "caminho longo demais" })
  // eslint-disable-next-line no-control-regex
  .refine(value => !/[\u0000-\u001f]/.test(value), { error: "contém caracteres de controle" })
  .refine(value => value.startsWith("~/") || isAbsolute(value), { error: "use um caminho absoluto (ou começando com ~/)" })
  .transform(value => normalize(value.startsWith("~/") ? join(homedir(), value.slice(2)) : value));
const localPath = z.preprocess(value => (typeof value === "string" ? expandInstallerVars(value) : value), localPathString);

const ConfigSchema = z.object({
  /** Client ID da integração do Inter (não é segredo, mas nunca é exibido por inteiro). */
  clientId: z.preprocess(
    blankToUndefined,
    z
      .string({ error: "é obrigatório" })
      .regex(/^[A-Za-z0-9-]{8,100}$/, { error: "formato inválido (esperado o Client ID da integração, letras, números e hífens)" })
  ),
  certPath: z.preprocess(blankToUndefined, localPath),
  keyPath: z.preprocess(blankToUndefined, localPath),
  /** Conta corrente (só números com dígito, sem zeros à esquerda). Só quando a integração tem mais de uma conta. */
  contaCorrente: z.preprocess(
    blankToUndefined,
    z.string().regex(/^[1-9][0-9]{0,19}$/, { error: "use só números com o dígito, sem zeros à esquerda" }).optional()
  ),
  /** Pasta onde os PDFs de boletos são salvos (controle C6). */
  pdfDir: z.preprocess(blankToUndefined, localPath.optional()),
  /** Teto (R$) por cobrança emitida ou alterada pelo MCP (controle C17). */
  valorMaximo: z.preprocess(
    value => {
      const v = blankToUndefined(value);
      // "5.000" no formato brasileiro viraria R$ 5,00: recusa ponto de milhar e vírgula.
      return typeof v === "string" && (/^\d{1,3}(\.\d{3})+$/.test(v.trim()) || v.includes(",")) ? "invalido" : v;
    },
    z.coerce.number({ error: "use um valor em reais, ex.: 5000" }).min(2.5, { error: "mínimo R$ 2,50" }).max(10_000_000).default(5000)
  ),
  apiKey: z.preprocess(
    blankToUndefined,
    z.string({ error: "é obrigatória" }).min(8, { error: "parece curta demais para uma chave válida" })
  ),
  mcpEnv: z.preprocess(option, z.enum(["sandbox", "production"]).default("sandbox")),
  writeLevel: z.preprocess(option, z.enum(["none", "standard", "high"]).default("none")),
  /**
   * Como operações R2/R3 são confirmadas:
   * - elicitation: só com confirmação humana pelo cliente (pergunta direta ao usuário, sem passar pelo modelo);
   *   se o cliente não suportar, a operação é bloqueada.
   * - auto: elicitation quando o cliente suporta; senão, prévia + token.
   * - token: sempre prévia + token (o modelo vê o token; a aprovação humana depende do prompt de permissão do cliente).
   * Padrão: elicitation em produção, auto em sandbox.
   */
  confirmationMode: z.preprocess(option, z.enum(["elicitation", "auto", "token"]).optional()),
  transport: z.preprocess(option, z.enum(["stdio", "http"]).default("stdio")),
  httpHost: z.preprocess(blankToUndefined, z.string().default("127.0.0.1")),
  httpPort: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65_535).default(3000)),
  httpToken: z.preprocess(blankToUndefined, z.string().optional()),
  allowedHosts: z.preprocess(
    value => (typeof value === "string" ? value.split(",").map(item => item.trim().toLowerCase()).filter(Boolean) : value),
    z.array(z.string().regex(HOSTNAME, { error: "use só nomes de host, sem esquema, porta ou caminho" })).default([])
  ),
  timeoutMs: z.preprocess(blankToUndefined, z.coerce.number().int().min(1_000).max(120_000).default(30_000)),
  logLevel: z.preprocess(option, z.enum(["debug", "info", "warn", "error"]).default("info"))
});

type ParsedConfig = z.infer<typeof ConfigSchema>;
export type ConfirmationMode = "elicitation" | "auto" | "token";
export type Config = Omit<ParsedConfig, "confirmationMode" | "pdfDir"> & { confirmationMode: ConfirmationMode; pdfDir: string };
export type WriteLevel = Config["writeLevel"];

/** Nome da variável de ambiente de cada campo, para mensagens de erro úteis. */
const ENV_NAMES: Record<keyof ParsedConfig, string> = {
  apiKey: API_KEY_ENV,
  clientId: INTER_ENV.clientId,
  certPath: INTER_ENV.certPath,
  keyPath: INTER_ENV.keyPath,
  contaCorrente: INTER_ENV.contaCorrente,
  pdfDir: INTER_ENV.pdfDir,
  valorMaximo: INTER_ENV.valorMaximo,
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
    pdfDir: data.pdfDir ?? join(homedir(), "Downloads", "inter-boletos"),
    confirmationMode: data.confirmationMode ?? (data.mcpEnv === "production" ? "elicitation" : "auto")
  };
}
