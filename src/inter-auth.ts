/**
 * Autenticação do Banco Inter: mTLS (certificado + chave da integração) + OAuth2 client credentials.
 *
 * - Credenciais lidas do disco sob demanda e guardadas em memória só depois de validadas
 *   (par certificado/chave, validade, permissões, pasta sincronizada). Se falharem, a próxima
 *   chamada tenta de novo: o usuário corrige o arquivo sem reiniciar o cliente.
 * - Token OAuth com cache até alguns minutos antes de vencer e UMA renovação concorrente:
 *   o Inter permite só 5 pedidos de token por minuto para a integração inteira (controle C7).
 * - Mensagens nunca contêm client secret, token, conteúdo de certificado/chave nem caminhos
 *   completos (controle C3): só o nome do arquivo.
 */
import { X509Certificate, createPrivateKey } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { Agent, fetch as undiciFetch } from "undici";
import * as z from "zod/v4";
import type { Config } from "./config.js";
import { API_BASE_URLS, CERT_WARNING_DAYS, EXCESSIVE_SCOPE_PATTERNS, SERVER_NAME, SERVER_VERSION, TOKEN_PATH } from "./constants.js";

/** Pausa local depois de 429 ou credencial recusada no token. */
const TOKEN_BLOCK_MS = 60_000;
/** Limite local de pedidos de token por minuto (o Inter aceita 5; deixamos 1 de folga para outros sistemas). */
const TOKEN_REQUESTS_PER_MINUTE = 4;
import { ApiError } from "./http-client.js";
import type { Logger } from "./logger.js";

const MAX_CREDENTIAL_FILE_BYTES = 64 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Pastas sincronizadas com nuvem: certificado e chave não devem ficar nelas (controle C4). */
const SYNCED_FOLDER = /(\/Library\/CloudStorage\/|\/Library\/Mobile Documents\/|\/OneDrive|\/Dropbox|\/Google Drive|\/GoogleDrive|\/iCloud)/i;

export class CredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialError";
  }
}

export interface CredentialInfo {
  validFrom: Date;
  validTo: Date;
  daysLeft: number;
  warnings: string[];
}

export interface LoadedCredentials {
  cert: string;
  key: string;
  info: CredentialInfo;
}

function readCredentialFile(path: string, label: string): string {
  const name = basename(path);
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    throw new CredentialError(`${label} não encontrado ou sem permissão de leitura (${name}). Confira o caminho configurado.`);
  }
  if (size === 0 || size > MAX_CREDENTIAL_FILE_BYTES) {
    throw new CredentialError(`${label} com tamanho inesperado (${name}). Use o arquivo baixado na criação da integração do Inter.`);
  }
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new CredentialError(`${label} não pôde ser lido (${name}).`);
  }
}

/**
 * Lê e valida certificado e chave. Erros bloqueiam (arquivo ausente, par trocado, certificado vencido);
 * avisos não bloqueiam (permissão aberta, pasta sincronizada, vencimento próximo).
 */
export function loadCredentials(paths: { certPath: string; keyPath: string }, now: number = Date.now()): LoadedCredentials {
  const cert = readCredentialFile(paths.certPath, "Certificado (.crt)");
  const key = readCredentialFile(paths.keyPath, "Chave privada (.key)");

  let x509: X509Certificate;
  try {
    x509 = new X509Certificate(cert);
  } catch {
    throw new CredentialError(`O arquivo de certificado (${basename(paths.certPath)}) não é um certificado PEM válido.`);
  }
  let privateKey: ReturnType<typeof createPrivateKey>;
  try {
    privateKey = createPrivateKey(key);
  } catch {
    throw new CredentialError(`O arquivo de chave (${basename(paths.keyPath)}) não é uma chave privada PEM válida (ou está protegido por senha).`);
  }
  if (!x509.checkPrivateKey(privateKey)) {
    throw new CredentialError("Certificado e chave privada não formam um par: confira se os dois arquivos são da mesma integração do Inter.");
  }

  const validFrom = new Date(x509.validFrom);
  const validTo = new Date(x509.validTo);
  const daysLeft = Math.floor((validTo.getTime() - now) / DAY_MS);
  if (validTo.getTime() <= now) {
    throw new CredentialError(
      `O certificado do Inter venceu em ${validTo.toISOString().slice(0, 10)}. Gere um novo certificado na integração (Internet Banking ou Sandbox) e atualize os arquivos.`
    );
  }

  const warnings: string[] = [];
  if (daysLeft <= CERT_WARNING_DAYS) {
    warnings.push(`O certificado vence em ${daysLeft} dia(s) (${validTo.toISOString().slice(0, 10)}). Renove na integração do Inter.`);
  }
  for (const [path, label] of [
    [paths.keyPath, "chave privada"],
    [paths.certPath, "certificado"]
  ] as const) {
    if (SYNCED_FOLDER.test(path)) {
      warnings.push(`A ${label} está numa pasta sincronizada com a nuvem (OneDrive, iCloud, Dropbox ou Google Drive). Mova para uma pasta local.`);
    }
  }
  try {
    if (process.platform !== "win32" && (statSync(paths.keyPath).mode & 0o077) !== 0) {
      warnings.push("A chave privada pode ser lida por outros usuários do computador. Rode: chmod 600 no arquivo .key.");
    }
  } catch {
    // já validado acima; ignorar
  }
  return { cert, key, info: { validFrom, validTo, daysLeft, warnings } };
}

export interface CredentialStore {
  get(): LoadedCredentials;
}

/** Guarda as credenciais só depois de validadas; em erro, tenta de novo na próxima chamada. */
export function createCredentialStore(
  paths: { certPath: string; keyPath: string },
  load: typeof loadCredentials = loadCredentials,
  now: () => number = Date.now
): CredentialStore {
  let loadedAt = 0;
  let cached: LoadedCredentials | undefined;
  return {
    get() {
      // Recarrega a cada hora (ou se venceu): validade, dias restantes e avisos nunca ficam congelados.
      if (!cached || cached.info.validTo.getTime() <= now() || now() - loadedAt >= 60 * 60 * 1000) {
        cached = load(paths, now());
        loadedAt = now();
      }
      return cached;
    }
  };
}

/**
 * fetch com mTLS (undici). O agente é criado na primeira chamada, com as credenciais validadas.
 * Redirects são sempre recusados pelo chamador (redirect: "error").
 */
export function createMtlsFetch(store: CredentialStore): typeof fetch {
  let agent: Agent | undefined;
  let agentCert: string | undefined;
  return async (input: string | URL | Request, init?: RequestInit) => {
    let credentials: LoadedCredentials;
    try {
      credentials = store.get();
    } catch (error) {
      // Erro de credencial vira erro "não aplicado" (nada saiu para a rede), com mensagem segura.
      const message = error instanceof CredentialError ? error.message : "Não foi possível carregar o certificado do Inter.";
      throw new ApiError(0, message, false, "not_applied", { cause: error });
    }
    if (!agent || agentCert !== credentials.cert) {
      await agent?.close().catch(() => undefined);
      agent = new Agent({ connect: { cert: credentials.cert, key: credentials.key, rejectUnauthorized: true } });
      agentCert = credentials.cert;
    }
    const url = input instanceof Request ? input.url : input.toString();
    return undiciFetch(url, { ...(init as object), dispatcher: agent });
  };
}

const TokenResponseSchema = z.object({
  access_token: z.string().min(10).max(8192),
  expires_in: z.coerce.number().int().positive().max(86_400).optional(),
  scope: z.string().max(2000).optional()
});

export interface TokenProvider {
  /** Token válido (do cache ou novo). Lança ApiError com mensagem segura. */
  getToken(): Promise<string>;
  /**
   * Descarta o token em cache depois de um 401. Recebe o token que foi recusado: se outra chamada
   * já renovou, o token novo é preservado (corrida entre chamadas paralelas, auditoria N-01).
   */
  invalidate(rejectedToken?: string): void;
  /** Escopos concedidos pelo Inter no último token (undefined se ainda não houve token). */
  grantedScopes(): string[] | undefined;
  /** Valores sensíveis em uso agora (para redação de mensagens). */
  activeSecrets(): string[];
}

/** Limitador de pedidos de token compartilhável entre provedores (leitura e escrita), controle C15. */
export interface TokenLimiter {
  /** Registra um pedido se houver espaço no último minuto; devolve false se o limite foi atingido. */
  take(now: number): boolean;
}

export function createTokenLimiter(maxPerMinute: number = TOKEN_REQUESTS_PER_MINUTE): TokenLimiter {
  const recent: number[] = [];
  return {
    take(now) {
      while (recent.length > 0 && now - (recent[0] ?? 0) >= 60_000) recent.shift();
      if (recent.length >= maxPerMinute) return false;
      recent.push(now);
      return true;
    }
  };
}

export interface TokenProviderDeps {
  config: Pick<Config, "clientId" | "apiKey" | "mcpEnv" | "timeoutMs">;
  scopes: readonly string[];
  fetch: typeof fetch;
  logger: Logger;
  now?: () => number;
  /** Limitador compartilhado (padrão: um próprio). Use o mesmo para os tokens de leitura e escrita. */
  limiter?: TokenLimiter;
  /** Só para testes: substitui a URL base. */
  baseUrl?: string;
}

export function createTokenProvider(deps: TokenProviderDeps): TokenProvider {
  const now = deps.now ?? Date.now;
  const baseUrl = deps.baseUrl ?? API_BASE_URLS[deps.config.mcpEnv];
  const tokenUrl = new URL(TOKEN_PATH, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  let cached: { token: string; refreshAt: number; scopes: string[] } | undefined;
  let lastScopes: string[] | undefined;
  let inflight: Promise<string> | undefined;
  /** Depois de 429 ou credencial recusada, nenhum pedido sai até este instante (cota de 5 tokens/min, C7). */
  let blocked: { until: number; error: ApiError } | undefined;
  /** No máximo TOKEN_REQUESTS_PER_MINUTE pedidos por minuto, somando os provedores que compartilham o limitador. */
  const limiter = deps.limiter ?? createTokenLimiter();
  /** Momento em que o token atual foi emitido (evita renovar de novo logo depois de um 401). */
  let issuedAt = 0;

  function block(error: ApiError): ApiError {
    blocked = { until: now() + TOKEN_BLOCK_MS, error };
    return error;
  }

  async function requestToken(): Promise<string> {
    if (!limiter.take(now())) {
      throw new ApiError(
        429,
        "Muitos pedidos de token ao Inter no último minuto (a integração aceita 5). Aguarde 1 minuto antes de nova consulta.",
        false,
        "read"
      );
    }
    const body = new URLSearchParams({
      client_id: deps.config.clientId,
      client_secret: deps.config.apiKey,
      grant_type: "client_credentials",
      scope: deps.scopes.join(" ")
    });
    const started = now();
    let response: Response;
    try {
      response = await deps.fetch(tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": `${SERVER_NAME}/${SERVER_VERSION}`
        },
        body: body.toString(),
        redirect: "error",
        // Não atrelado ao cancelamento de quem pediu: outras chamadas podem estar esperando o mesmo token.
        signal: AbortSignal.timeout(Math.min(deps.config.timeoutMs, 20_000))
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      deps.logger.warn("falha ao pedir token ao Inter", { path: tokenUrl.pathname });
      throw new ApiError(
        0,
        "Não foi possível conectar ao Inter para obter o token (rede ou certificado mTLS recusado). Confira certificado, chave e ambiente com inter_verificar_configuracao.",
        true,
        "read",
        { cause: error }
      );
    }
    deps.logger.info("pedido de token ao Inter", { status: response.status, ms: now() - started });
    if (response.status === 429) {
      await response.body?.cancel();
      throw block(
        new ApiError(
          429,
          "O Inter limita a 5 pedidos de token por minuto para esta integração e o limite foi atingido. Aguarde 1 minuto antes de nova consulta.",
          false,
          "read"
        )
      );
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      throw block(
        new ApiError(
          response.status,
          `O Inter recusou as credenciais (HTTP ${response.status}): confira Client ID, Client Secret, se certificado e chave são desta integração e se ela tem os escopos pedidos (${deps.scopes.join(", ")}). Depois de corrigir, aguarde 1 minuto ou reinicie o cliente.`,
          false,
          "read"
        )
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ApiError(response.status, `O Inter não emitiu o token (HTTP ${response.status}). Tente novamente em alguns minutos.`, response.status >= 500, "read");
    }
    let parsed: z.infer<typeof TokenResponseSchema>;
    try {
      parsed = TokenResponseSchema.parse(await response.json());
    } catch (error) {
      throw new ApiError(response.status, "O Inter devolveu o token num formato inesperado.", false, "read", { cause: error });
    }
    const ttlMs = Math.max(60, parsed.expires_in ?? 3600) * 1000;
    // Renova antes de vencer: 5 min de folga (ou 1/4 do prazo, se o prazo for curto).
    const refreshAt = now() + ttlMs - Math.min(5 * 60 * 1000, Math.floor(ttlMs / 4));
    const scopes = (parsed.scope ?? "").split(/\s+/).filter(Boolean);
    lastScopes = scopes;
    cached = { token: parsed.access_token, refreshAt, scopes };
    issuedAt = now();
    return parsed.access_token;
  }

  return {
    async getToken() {
      if (cached && now() < cached.refreshAt) return cached.token;
      if (blocked && now() < blocked.until) {
        const seconds = Math.ceil((blocked.until - now()) / 1000);
        throw new ApiError(blocked.error.status, `${blocked.error.message} (pausa local: mais ${seconds} s)`, false, "read");
      }
      if (!inflight) {
        inflight = requestToken().finally(() => {
          inflight = undefined;
        });
      }
      return inflight;
    },
    invalidate(rejectedToken?: string) {
      if (rejectedToken !== undefined && cached && cached.token !== rejectedToken) return;
      // Token emitido há menos de 1 minuto e já recusado: renovar de novo não resolve e gasta a cota.
      if (cached && now() - issuedAt < 60_000) {
        blocked = { until: issuedAt + 60_000, error: new ApiError(401, `O Inter recusou um token recém-emitido: confira se a integração tem os escopos pedidos (${deps.scopes.join(", ")}).`, false, "read") };
      }
      cached = undefined;
    },
    grantedScopes() {
      return lastScopes;
    },
    activeSecrets() {
      return cached ? [cached.token] : [];
    }
  };
}

/** Escopos concedidos que vão além do que o MCP precisa e movem dinheiro ou alteram a integração (C2). */
export function excessiveScopes(scopes: readonly string[]): string[] {
  return scopes.filter(scope => EXCESSIVE_SCOPE_PATTERNS.some(pattern => pattern.test(scope)));
}
