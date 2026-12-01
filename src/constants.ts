/**
 * Tudo o que é específico do Banco Inter fica aqui, a partir do API Surface Dossier
 * (docs/mcp/dossie-api.md). Fontes: developers.inter.co/references (2026-12-01).
 */

export const SERVICE_NAME = "inter";
export const SERVICE_DISPLAY_NAME = "Banco Inter";
export const SERVER_NAME = "inter-mcp-server";
/** Mantenha igual ao package.json (o teste de sanidade confere). */
export const SERVER_VERSION = "0.3.4";

/**
 * Variável de ambiente do segredo principal: o client secret da integração do Inter.
 * É o valor tratado como "chave" pelo template (redação em logs e erros).
 */
export const API_KEY_ENV = "INTER_CLIENT_SECRET";

/** Demais variáveis da integração do Inter (mTLS + OAuth2 client credentials). */
export const INTER_ENV = {
  clientId: "INTER_CLIENT_ID",
  certPath: "INTER_CERT_PATH",
  keyPath: "INTER_KEY_PATH",
  contaCorrente: "INTER_CONTA_CORRENTE",
  pdfDir: "INTER_PDF_DIR",
  valorMaximo: "INTER_VALOR_MAXIMO"
} as const;

/**
 * URL base por ambiente (fonte: developers.inter.co/references, 2026-12-01). Os caminhos começam
 * em oauth/v2, banking/v2 e cobranca/v3, por isso a base não tem caminho. Hosts fixos: nenhuma
 * variável de ambiente troca o host (controle C10).
 */
export const API_BASE_URLS = {
  sandbox: "https://cdpj-sandbox.partners.uatinter.co",
  production: "https://cdpj.partners.bancointer.com.br"
} as const;

/** Cabeçalho de autenticação: o token OAuth (60 min) obtido com mTLS em src/inter-auth.ts. */
export function authHeaders(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}` };
}

/** Cabeçalho opcional da conta corrente (integração com mais de uma conta). */
export const CONTA_CORRENTE_HEADER = "x-conta-corrente";

/** Caminho do token OAuth (relativo à URL base). */
export const TOKEN_PATH = "oauth/v2/token";

/**
 * Escopos pedidos no token. A v0.1 só lê (controle C1): o token NUNCA traz escopo de escrita com
 * WRITE_LEVEL=none. Escopos de escrita entram só quando houver tools R2/R3 (v0.2+).
 */
export const READ_SCOPES = ["extrato.read", "boleto-cobranca.read"] as const;
export const WRITE_SCOPES = ["boleto-cobranca.write"] as const;

/**
 * Escopos que movem dinheiro ou alteram a integração. Se o Inter devolver algum deles no token,
 * o diagnóstico alerta: a integração tem permissões a mais para este MCP (controle C2).
 */
export const EXCESSIVE_SCOPE_PATTERNS: readonly RegExp[] = [
  /^pagamento/i,
  /^pix\.write$/i,
  /^cob\.write$/i,
  /^cobv\.write$/i,
  /^lotecobv\.write$/i,
  /^webhook\.write$/i,
  /^webhook-banking\.write$/i,
  /^pagamento-pix/i,
  /^pagamento-boleto/i,
  /^pagamento-lote/i,
  /^payloadlocation\.write$/i
];

/**
 * Confere se a chave combina com o ambiente. O Inter não distingue client secret por prefixo;
 * certificado e chave são conferidos em src/inter-auth.ts (validade, par e permissões).
 */
export function validateApiKeyForEnv(_apiKey: string, _env: "sandbox" | "production"): string | undefined {
  return undefined;
}

/** Data de hoje (AAAA-MM-DD) em São Paulo, sem depender de output.ts (evita import circular). */
function todaySaoPaulo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date()
  );
}

/**
 * GET barato usado por `npm run ping`: o sumário de cobranças de hoje (só leitura, 120/min).
 * O ping nunca mostra o corpo.
 */
export const PING_PATH = "cobranca/v3/cobrancas/sumario";
export const PING_QUERY: Record<string, string | number> = { dataInicial: todaySaoPaulo(), dataFinal: todaySaoPaulo() };

/**
 * Política de retry das LEITURAS (escritas nunca são repetidas automaticamente).
 * O Inter não documenta Retry-After; os limites são baixos (10/min em extrato e saldo), então no
 * máximo 2 tentativas (controle C8). 500 entra porque o Inter devolve 500 esporádico em GET.
 * 429 NÃO entra: sem Retry-After, a segunda tentativa quase sempre falha e gasta mais cota.
 */
export const RETRY_POLICY = {
  /** Status que podem ser repetidos em GET/HEAD. */
  retryStatuses: [500, 502, 503, 504] as readonly number[],
  /** Tentativas no total (1 = sem retry). */
  maxAttempts: 2,
  /** Cabeçalhos lidos, em ordem, para saber quanto esperar (segundos ou data HTTP). */
  waitHeaders: ["retry-after"] as readonly string[],
  /** Tempo máximo somado de uma leitura com retries (2 tentativas de até 30 s + espera). */
  totalBudgetMs: 70_000
};

/**
 * Como garantir que uma escrita confirmada não seja aplicada duas vezes.
 * Sem efeito na v0.1 (nenhuma escrita). NÃO usar body-field em "seuNumero": a referência "mcp-<nonce>"
 * (20 caracteres) passa do limite de 15 do Inter, sobrescreve o número do usuário (quebra conciliação) e
 * anula a deduplicação do Inter (seuNumero + valor + vencimento + CPF/CNPJ, 30 min). Decidir na v0.3
 * (auditoria N-03): manter "none" e verificar resultado incerto pelo seuNumero informado pelo usuário.
 */
export type IdempotencyStrategy =
  | { kind: "header"; name: string }
  | { kind: "body-field"; field: string }
  | { kind: "none" };

export const IDEMPOTENCY: IdempotencyStrategy = { kind: "none" };

/**
 * Status 4xx que, numa ESCRITA, não provam que nada foi aplicado (além de todo 5xx, sempre incerto).
 */
export const WRITE_INCONCLUSIVE_STATUSES: readonly number[] = [408, 409];

/**
 * Extrai uma mensagem de erro legível do corpo de erro do Inter:
 * { title, detail, violacoes: [{ razao, propriedade, valor }] }. O "valor" nunca é repassado
 * (pode conter dado pessoal). O resultado passa por redação de segredos e sanitização.
 */
export function extractUpstreamErrorDetail(body: unknown): string | undefined {
  // Corpo que não é JSON (ex.: página HTML de um gateway) não vira detalhe.
  if (typeof body !== "object" || body === null) return undefined;
  const record = body as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["title", "detail", "message", "error_description", "error"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "" && !parts.includes(value)) parts.push(value);
  }
  if (Array.isArray(record.violacoes)) {
    const violations = record.violacoes
      .slice(0, 3)
      .map(item => {
        if (typeof item !== "object" || item === null) return undefined;
        const entry = item as Record<string, unknown>;
        const reason = typeof entry.razao === "string" ? entry.razao : undefined;
        const field = typeof entry.propriedade === "string" ? `${entry.propriedade}: ` : "";
        return reason ? `${field}${reason}` : undefined;
      })
      .filter((text): text is string => Boolean(text));
    if (violations.length > 0) parts.push(violations.join("; "));
  }
  return parts.length > 0 ? parts.join(" — ") : undefined;
}

/** Fuso usado para regras de data (ex.: vencimento não pode ser no passado). */
export const SERVICE_TIMEZONE = "America/Sao_Paulo";

/** Tamanho máximo do texto devolvido por uma tool (o modelo paga por cada caractere). */
export const CHARACTER_LIMIT = 25_000;
/** Tamanho máximo aceito de uma resposta da API. */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
/** Tamanho máximo de um campo de texto livre vindo da API, depois de sanitizado. */
export const MAX_EXTERNAL_TEXT = 2_000;
/** Tamanho máximo de um PDF de boleto salvo em disco (controle C6). */
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
/** Dias antes do vencimento do certificado em que o diagnóstico passa a avisar (controle C4). */
export const CERT_WARNING_DAYS = 15;
/** Validade do token de confirmação de operações R2/R3. */
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
