/**
 * Single Upstream Client: o único ponto que fala com a API externa.
 * - Autenticação, timeout, cancelamento e tradução de erros num lugar só.
 * - Retry automático APENAS em leituras (GET/HEAD), conforme RETRY_POLICY. Nunca em escritas:
 *   repetir uma escrita pode duplicar uma cobrança.
 * - Toda falha de ESCRITA é classificada: não aplicada, aplicada ou inconclusiva. O modelo recebe
 *   a instrução certa (corrigir e tentar, não repetir, ou consultar o estado antes de qualquer coisa).
 * - Caminhos são validados para não escapar da URL base.
 */
import type { Config } from "./config.js";
import {
  API_BASE_URLS,
  CONTA_CORRENTE_HEADER,
  MAX_RESPONSE_BYTES,
  RETRY_POLICY,
  SERVICE_DISPLAY_NAME,
  SERVER_NAME,
  SERVER_VERSION,
  WRITE_INCONCLUSIVE_STATUSES,
  authHeaders,
  extractUpstreamErrorDetail
} from "./constants.js";
import type { TokenProvider } from "./inter-auth.js";
import { type Logger, redactString } from "./logger.js";
import { markdownSafe, sanitizeExternalText } from "./output.js";

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
export type QueryValue = string | number | boolean | undefined;

export interface ApiRequest {
  method: HttpMethod;
  /** Caminho relativo à URL base. Monte com apiPath() para validar e codificar segmentos. */
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal: AbortSignal;
  /** Cabeçalho de idempotência, quando a API suportar (ver idempotencyFor em guards.ts). */
  idempotency?: { name: string; value: string };
  /** Referência da operação (ex.: externalReference) citada nas mensagens de resultado incerto. */
  reference?: string;
}

export interface ApiClient {
  request(req: ApiRequest): Promise<unknown>;
}

/**
 * Resultado de uma escrita que falhou:
 * - not_applied: a API recusou (4xx) ou a chamada nem saiu; pode corrigir e tentar de novo.
 * - applied: a API aceitou (2xx), mas a resposta não pôde ser lida; NÃO repita.
 * - inconclusive: não dá para saber (timeout, rede, 5xx); consulte o estado antes de qualquer nova tentativa.
 * Em leituras, é sempre "read".
 */
export type WriteOutcome = "not_applied" | "applied" | "inconclusive" | "read";

export class ApiError extends Error {
  /** Referência da operação (escritas confirmadas), para registrar e verificar resultados incertos. */
  readonly reference: string | undefined;
  constructor(
    readonly status: number,
    message: string,
    readonly retryable: boolean,
    readonly outcome: WriteOutcome = "read",
    options?: { cause?: unknown; reference?: string | undefined }
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ApiError";
    this.reference = options?.reference;
  }
}

const IDEMPOTENT: ReadonlySet<HttpMethod> = new Set(["GET", "HEAD"]);
const MAX_WAIT_MS = 10_000;
const SAFE_PATH = /^[A-Za-z0-9\-._~%!$&'()*+,;=:@/]+$/;
/** Segmento de caminho inseguro: separadores, "%" (nada pré-codificado) ou caracteres de controle. */
function isUnsafeSegment(value: string): boolean {
  return /[/\\%]/.test(value) || [...value].some(char => (char.codePointAt(0) ?? 0) < 32 || char.codePointAt(0) === 127);
}

/** Valida, codifica e junta segmentos de caminho. Rejeita vazios, ".", ".." e separadores. */
export function apiPath(...segments: (string | number)[]): string {
  return segments
    .map(segment => {
      const value = String(segment);
      if (value === "" || value === "." || value === ".." || isUnsafeSegment(value)) {
        throw new Error("Segmento de caminho inválido.");
      }
      return encodeURIComponent(value);
    })
    .join("/");
}

export function buildUrl(baseUrl: string, path: string, query?: Record<string, QueryValue>): URL {
  if (
    !SAFE_PATH.test(path) ||
    path.startsWith("/") ||
    path.includes("//") ||
    /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(path)
  ) {
    throw new Error("Caminho de API inválido.");
  }
  const base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  const url = new URL(path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    throw new Error("Caminho de API fora da URL base.");
  }
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url;
}

/** Lê um cabeçalho de espera em segundos ou data HTTP. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_WAIT_MS);
  const date = Date.parse(header);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - now, 0), MAX_WAIT_MS);
}

function waitFromHeaders(headers: Headers, now: number): number | undefined {
  for (const name of RETRY_POLICY.waitHeaders) {
    const wait = parseRetryAfter(headers.get(name), now);
    if (wait !== undefined) return wait;
  }
  return undefined;
}

export function httpErrorMessage(status: number, detail?: string): string {
  const suffix = detail ? ` Detalhe da API: ${detail}` : "";
  switch (status) {
    case 400:
    case 422:
      return `A API ${SERVICE_DISPLAY_NAME} recusou os dados enviados (HTTP ${status}). Revise os argumentos.${suffix}`;
    case 401:
      return `A API ${SERVICE_DISPLAY_NAME} recusou a autenticação (HTTP 401). Verifique se a chave configurada é válida para o ambiente atual (sandbox ou produção).${suffix}`;
    case 403:
      return `A API ${SERVICE_DISPLAY_NAME} negou o acesso (HTTP 403): falta de permissão da chave ou bloqueio temporário.${suffix}`;
    case 404:
      return `Não encontrado (HTTP 404). Confira o ID; use a tool de listagem ou busca para obter IDs válidos.${suffix}`;
    case 409:
      return `Conflito (HTTP 409): o recurso mudou ou já existe.${suffix}`;
    case 429:
      return `Limite de uso da API ${SERVICE_DISPLAY_NAME} atingido (HTTP 429). Não repita agora; aguarde antes de novas consultas.${suffix}`;
    default:
      if (status >= 500) {
        return `A API ${SERVICE_DISPLAY_NAME} está com instabilidade (HTTP ${status}).${suffix}`;
      }
      return `A API ${SERVICE_DISPLAY_NAME} retornou HTTP ${status}.${suffix}`;
  }
}

function referenceHint(reference: string | undefined): string {
  return reference ? ` Referência da operação: ${reference}.` : "";
}

function inconclusiveMessage(cause: string, reference: string | undefined): string {
  return (
    `${cause} A operação PODE OU NÃO ter sido aplicada. NÃO repita: primeiro consulte o estado na API` +
    `${reference ? " pela referência informada" : ""}.${referenceHint(reference)}`
  );
}

function appliedMessage(status: number, reason: string, reference: string | undefined): string {
  return `A API ${SERVICE_DISPLAY_NAME} ACEITOU a operação (HTTP ${status}), mas ${reason}. NÃO repita; consulte o estado.${referenceHint(reference)}`;
}

async function readText(response: Response): Promise<string> {
  const tooLarge = () => new RangeError("resposta grande demais");
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return "";
  // Lê em fluxo contando bytes: aborta antes de acumular uma resposta gigante na memória.
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseBody(text: string, contentType: string): unknown {
  if (text === "") return undefined;
  if (contentType.includes("json")) return JSON.parse(text) as unknown;
  return text;
}

function unreadableReason(error: unknown): string {
  if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "a resposta não chegou inteira a tempo";
  }
  if (error instanceof SyntaxError) return "a resposta veio com JSON inválido";
  if (error instanceof RangeError) return "a resposta é grande demais para ler";
  return "a resposta não pôde ser lida";
}

/** Host de placeholder (.invalid): a URL ainda não foi configurada a partir do dossiê. */
export function isPlaceholderUrl(url: string): boolean {
  return new URL(url).hostname.endsWith(".invalid");
}

export interface ApiClientDeps {
  config: Pick<Config, "apiKey" | "mcpEnv" | "timeoutMs"> & Partial<Pick<Config, "clientId" | "contaCorrente">>;
  logger: Logger;
  /** Token OAuth do Inter (mTLS). Obrigatório: o client secret nunca vai como Bearer. */
  auth: Pick<TokenProvider, "getToken" | "invalidate" | "activeSecrets">;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Só para testes: permite usar as URLs .invalid do template com fetch falso. */
  allowPlaceholderUrls?: boolean;
  /** Só para testes: substitui a URL base vinda de API_BASE_URLS. */
  baseUrl?: string;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Chamada cancelada pelo cliente."));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("Chamada cancelada pelo cliente."));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createApiClient(deps: ApiClientDeps): ApiClient {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? abortableSleep;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const baseUrl = deps.baseUrl ?? API_BASE_URLS[deps.config.mcpEnv];
  const staticSecrets = [deps.config.apiKey, ...(deps.config.clientId ? [deps.config.clientId] : [])];
  const secrets = (): string[] => [...staticSecrets, ...deps.auth.activeSecrets()];

  /** Detalhe da API para o modelo: primeiro remove segredos, depois sanitiza e corta. */
  const cleanDetail = (raw: string | undefined): string | undefined =>
    raw ? markdownSafe(sanitizeExternalText(redactString(raw, secrets()), 500)) || undefined : undefined;

  return {
    async request(req: ApiRequest): Promise<unknown> {
      if (isPlaceholderUrl(baseUrl) && !deps.allowPlaceholderUrls) {
        throw new ApiError(0, "A URL da API ainda não foi configurada em src/constants.ts. Nenhuma chamada foi feita.", false, "not_applied");
      }
      const url = buildUrl(baseUrl, req.path, req.query);
      const isRead = IDEMPOTENT.has(req.method);
      const attempts = isRead ? Math.max(1, RETRY_POLICY.maxAttempts) : 1;
      const headers: Record<string, string> = {
        // O Inter devolve erros como application/problem+json; sem aceitá-lo, ele responde 406 e esconde o erro real.
        Accept: "application/json, application/problem+json",
        "User-Agent": `${SERVER_NAME}/${SERVER_VERSION}`
      };
      if (deps.config.contaCorrente) headers[CONTA_CORRENTE_HEADER] = deps.config.contaCorrente;
      if (req.body !== undefined) headers["Content-Type"] = "application/json";
      if (req.idempotency) headers[req.idempotency.name] = req.idempotency.value;
      const startedAll = now();
      const notSent = isRead ? "read" : "not_applied";
      /** Token renovado no máximo UMA vez por chamada, depois de um 401 (cota de 5 tokens/min). */
      let authRetried = false;

      for (let attempt = 1; attempt <= attempts + (authRetried ? 1 : 0); attempt++) {
        if (req.signal.aborted) {
          throw new ApiError(0, "Chamada cancelada pelo cliente. Nada foi enviado à API.", false, notSent);
        }
        let token: string;
        try {
          token = await deps.auth.getToken();
        } catch (error) {
          if (error instanceof ApiError) {
            // Falha no token: nada da operação foi enviado.
            throw new ApiError(error.status, error.message, error.retryable, notSent, { cause: error });
          }
          throw new ApiError(0, "Não foi possível obter o token do Inter.", false, notSent, { cause: error });
        }
        Object.assign(headers, authHeaders(token));
        const started = now();
        // Escritas não recebem o cancelamento do cliente depois de enviadas: cancelar no meio deixaria
        // o resultado desconhecido. Só o timeout vale para elas.
        const timeout = AbortSignal.timeout(deps.config.timeoutMs);
        const signal = isRead ? AbortSignal.any([req.signal, timeout]) : timeout;

        let response: Response;
        try {
          response = await doFetch(url, {
            method: req.method,
            headers,
            ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
            signal,
            redirect: "error"
          });
        } catch (error) {
          // Falha local antes de qualquer envio (ex.: certificado ilegível ou vencido): nada saiu, não é resultado incerto.
          if (error instanceof ApiError && error.outcome === "not_applied") throw error;
          if (isRead && req.signal.aborted) throw new ApiError(0, "Chamada cancelada pelo cliente.", false, "read", { cause: error });
          const timedOut = error instanceof DOMException && error.name === "TimeoutError";
          deps.logger.warn("falha ao chamar a API", { method: req.method, path: url.pathname, attempt, timedOut });
          const delay = backoff(attempt, random);
          // O orçamento conta a espera E o pior caso da próxima tentativa (timeout inteiro).
          if (attempt < attempts && now() - startedAll + delay + deps.config.timeoutMs <= RETRY_POLICY.totalBudgetMs) {
            await sleep(delay, req.signal);
            continue;
          }
          const cause = timedOut
            ? `A API ${SERVICE_DISPLAY_NAME} não respondeu em ${Math.round(deps.config.timeoutMs / 1000)}s.`
            : `Falha de rede ao contatar a API ${SERVICE_DISPLAY_NAME}.`;
          if (isRead) throw new ApiError(0, `${cause} Tente novamente${timedOut ? " ou reduza a consulta" : ""}.`, true, "read", { cause: error });
          throw new ApiError(0, inconclusiveMessage(cause, req.reference), false, "inconclusive", { cause: error, reference: req.reference });
        }

        deps.logger.info("chamada à API", { method: req.method, path: url.pathname, status: response.status, ms: now() - started, attempt });

        if (response.status === 401 && !authRetried) {
          // Token recusado (vencido ou revogado): descarta e tenta UMA vez com token novo.
          // Vale também para escrita: 401 significa que a operação não foi processada.
          await response.body?.cancel();
          deps.auth.invalidate(token);
          authRetried = true;
          continue;
        }

        if (response.ok) {
          try {
            return parseBody(await readText(response), response.headers.get("content-type") ?? "");
          } catch (error) {
            const reason = unreadableReason(error);
            if (isRead) {
              throw new ApiError(
                response.status,
                `Não foi possível ler a resposta da API ${SERVICE_DISPLAY_NAME}: ${reason}. Tente novamente com filtros ou paginação menor.`,
                false,
                "read",
                { cause: error }
              );
            }
            throw new ApiError(response.status, appliedMessage(response.status, reason, req.reference), false, "applied", {
              cause: error,
              reference: req.reference
            });
          }
        }

        const retryableStatus = RETRY_POLICY.retryStatuses.includes(response.status);
        if (isRead && retryableStatus && attempt < attempts) {
          const delay = waitFromHeaders(response.headers, now()) ?? backoff(attempt, random);
          if (now() - startedAll + delay + deps.config.timeoutMs <= RETRY_POLICY.totalBudgetMs) {
            await response.body?.cancel();
            await sleep(delay, req.signal);
            continue;
          }
        }

        let detail: string | undefined;
        try {
          const text = await readText(response);
          const raw = extractUpstreamErrorDetail(parseBody(text, response.headers.get("content-type") ?? ""));
          detail = cleanDetail(raw);
        } catch {
          detail = undefined;
        }
        const message = httpErrorMessage(response.status, detail);
        if (!isRead && (response.status >= 500 || WRITE_INCONCLUSIVE_STATUSES.includes(response.status))) {
          throw new ApiError(response.status, inconclusiveMessage(message, req.reference), false, "inconclusive", { reference: req.reference });
        }
        if (isRead && response.status >= 500) {
          throw new ApiError(response.status, `${message} Tente novamente em alguns minutos.`, retryableStatus, "read");
        }
        throw new ApiError(response.status, message, isRead && retryableStatus, notSent, { reference: req.reference });
      }
      throw new ApiError(0, "Número de tentativas esgotado.", false, notSent);
    }
  };
}

function backoff(attempt: number, random: () => number): number {
  return Math.min(500 * 2 ** (attempt - 1) + Math.floor(random() * 250), MAX_WAIT_MS);
}
