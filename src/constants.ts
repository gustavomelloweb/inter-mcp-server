/**
 * Tudo o que é específico do serviço fica aqui. O scaffold troca "inter"/"Inter"/"INTER"
 * pelo nome do serviço; o restante é ajustado pelo @mcp-engineer na Wave 0, a partir do
 * API Surface Dossier. Cada ponto a decidir está marcado com TODO(scaffold).
 */

export const SERVICE_NAME = "inter";
export const SERVICE_DISPLAY_NAME = "Banco Inter";
export const SERVER_NAME = "inter-mcp-server";
/** Mantenha igual ao package.json (o teste de sanidade confere). */
export const SERVER_VERSION = "0.1.0";

/** Variável de ambiente que guarda a chave da API. */
export const API_KEY_ENV = "INTER_API_KEY";

/**
 * URL base por ambiente. Sandbox é o padrão; produção só com MCP_ENV=production.
 * TODO(scaffold): troque pelas URLs oficiais do dossiê. Enquanto o host terminar em .invalid,
 * o cliente HTTP recusa qualquer chamada (a chave nunca sai para um domínio de placeholder).
 */
export const API_BASE_URLS = {
  sandbox: "https://sandbox.api.inter.invalid/v1",
  production: "https://api.inter.invalid/v1"
} as const;

/** Cabeçalhos de autenticação exigidos pela API. TODO(scaffold): ajuste ao esquema do dossiê. */
export function authHeaders(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}` };
}

/**
 * Confere se a chave combina com o ambiente (ex.: prefixos diferentes para sandbox e produção).
 * Devolve uma mensagem de erro SEM a chave, ou undefined se estiver ok.
 * TODO(scaffold): implemente se o provedor distingue chaves por prefixo; senão, deixe como está.
 */
export function validateApiKeyForEnv(_apiKey: string, _env: "sandbox" | "production"): string | undefined {
  return undefined;
}

/**
 * GET barato usado por `npm run ping` para testar URL e autenticação (o ping nunca mostra o corpo).
 * Caminho relativo, sem "?": parâmetros vão em PING_QUERY (ex.: PING_PATH = "customers", PING_QUERY = { limit: 1 }).
 * TODO(scaffold): defina a partir do dossiê. Vazio = ping desativado.
 */
export const PING_PATH = "";
export const PING_QUERY: Record<string, string | number> = {};

/**
 * Política de retry das LEITURAS (escritas nunca são repetidas automaticamente).
 * TODO(scaffold): ajuste ao dossiê. Se o provedor pede para não repetir em 429 (cota), tire o 429.
 */
export const RETRY_POLICY = {
  /** Status que podem ser repetidos em GET/HEAD. */
  retryStatuses: [429, 502, 503, 504] as readonly number[],
  /** Tentativas no total (1 = sem retry). */
  maxAttempts: 3,
  /** Cabeçalhos lidos, em ordem, para saber quanto esperar (segundos ou data HTTP). */
  waitHeaders: ["retry-after", "ratelimit-reset"] as readonly string[],
  /** Tempo máximo somado de uma leitura com retries; passou disso, desiste. */
  totalBudgetMs: 45_000
};

/**
 * Como garantir que uma escrita confirmada não seja aplicada duas vezes.
 * - header: a API aceita um cabeçalho de idempotência (ex.: "Idempotency-Key").
 * - body-field: a API guarda uma referência sua no recurso (ex.: "externalReference"), que permite
 *   consultar depois se a operação foi aplicada.
 * - none: a API não oferece nada; o servidor só evita repetir sozinho.
 * TODO(scaffold): confirme no dossiê.
 */
export type IdempotencyStrategy =
  | { kind: "header"; name: string }
  | { kind: "body-field"; field: string }
  | { kind: "none" };

export const IDEMPOTENCY: IdempotencyStrategy = { kind: "body-field", field: "externalReference" };

/**
 * Status 4xx que, numa ESCRITA, não provam que nada foi aplicado (além de todo 5xx, sempre incerto):
 * 408 (timeout no caminho) e 409 (conflito: pode ser a própria operação já registrada).
 * O modelo recebe "pode ou não ter sido aplicada; consulte antes" em vez de "corrija e tente de novo".
 * TODO(scaffold): ajuste ao dossiê (ex.: inclua 425 ou o status que a API usa para idempotência repetida).
 */
export const WRITE_INCONCLUSIVE_STATUSES: readonly number[] = [408, 409];

/**
 * Extrai uma mensagem de erro legível do corpo de erro da API, se houver.
 * O resultado passa por redação de segredos e sanitização antes de chegar ao modelo.
 * TODO(scaffold): ajuste ao formato de erro do dossiê.
 */
export function extractUpstreamErrorDetail(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return typeof body === "string" ? body : undefined;
  const record = body as Record<string, unknown>;
  if (Array.isArray(record.errors)) {
    const parts = record.errors
      .map(item => {
        if (typeof item !== "object" || item === null) return undefined;
        const entry = item as Record<string, unknown>;
        const text = entry.description ?? entry.message;
        const code = typeof entry.code === "string" ? `${entry.code}: ` : "";
        return typeof text === "string" ? `${code}${text}` : undefined;
      })
      .filter((text): text is string => Boolean(text));
    if (parts.length > 0) return parts.join("; ");
  }
  for (const key of ["message", "error", "detail"]) {
    const value = record[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

/** Fuso usado para regras de data (ex.: vencimento não pode ser no passado). */
export const SERVICE_TIMEZONE = "America/Sao_Paulo";

/** Tamanho máximo do texto devolvido por uma tool (o modelo paga por cada caractere). */
export const CHARACTER_LIMIT = 25_000;
/** Tamanho máximo aceito de uma resposta da API. */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
/** Tamanho máximo de um campo de texto livre vindo da API, depois de sanitizado. */
export const MAX_EXTERNAL_TEXT = 2_000;
/** Validade do token de confirmação de operações R2/R3. */
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
