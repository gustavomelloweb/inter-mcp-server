/**
 * Utilitários de teste: configuração, API falsa (fetch injetado) e conexão MCP em memória.
 * Nenhum teste toca a rede. Use em todos os arquivos de teste de tools (um por domínio).
 */
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { type Config, loadConfig } from "../src/config.js";
import { API_BASE_URLS, API_KEY_ENV, INTER_ENV } from "../src/constants.js";
import { createConfirmationService } from "../src/guards.js";
import { createApiClient } from "../src/http-client.js";
import type { CredentialStore, TokenProvider } from "../src/inter-auth.js";
import { type Logger, createLogger } from "../src/logger.js";
import { createServerFactory } from "../src/server.js";

export const TEST_KEY = "test-key-0123456789";
/** Client ID fictício (formato UUID) e token OAuth fictício. */
export const TEST_CLIENT_ID = "11111111-2222-4333-8444-555555555555";
export const TEST_TOKEN = "tok-test-0123456789abcdef";
/** Token fictício de ESCRITA (deve aparecer só no POST de cancelamento). */
export const WRITE_TOKEN = "tok-write-0123456789abcdef";
/** Variáveis mínimas válidas (os arquivos não são lidos em loadConfig). */
export const BASE_ENV: Record<string, string> = {
  [API_KEY_ENV]: TEST_KEY,
  [INTER_ENV.clientId]: TEST_CLIENT_ID,
  [INTER_ENV.certPath]: "/tmp/inter-test/cert.crt",
  [INTER_ENV.keyPath]: "/tmp/inter-test/key.key"
};

/** Provedor de token falso: conta pedidos e invalidações. */
export function fakeAuth(token: string = TEST_TOKEN): TokenProvider & { requests: number; invalidations: number } {
  const state = { requests: 0, invalidations: 0, current: token as string | undefined };
  return {
    get requests() {
      return state.requests;
    },
    get invalidations() {
      return state.invalidations;
    },
    getToken() {
      state.requests++;
      state.current = token;
      return Promise.resolve(token);
    },
    invalidate() {
      state.invalidations++;
      state.current = undefined;
    },
    grantedScopes() {
      return ["extrato.read", "boleto-cobranca.read"];
    },
    activeSecrets() {
      return state.current ? [state.current] : [];
    }
  };
}

/** Credenciais falsas para o diagnóstico (sem ler disco). */
export function fakeCredentials(daysLeft = 200, warnings: string[] = []): CredentialStore {
  const validTo = new Date(Date.now() + daysLeft * 86_400_000);
  return { get: () => ({ cert: "", key: "", info: { validFrom: new Date(0), validTo, daysLeft, warnings } }) };
}
/** Token HTTP forte para testes (64 hex, como `openssl rand -hex 32`). */
export const STRONG_TOKEN = "9f2c4e7a1b3d5f6081a2c3e4f5061728394a5b6c7d8e9f00112233445566778a";
/** Caminho base da API (ex.: "/v1/"), lido das constantes: os testes sobrevivem à Wave 0. */
export const BASE_PATH = new URL(API_BASE_URLS.sandbox).pathname.replace(/\/?$/, "/");

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ ...BASE_ENV, ...env });
}

export function silentLogger(lines: string[] = []): Logger {
  return createLogger("debug", [TEST_KEY, TEST_CLIENT_ID, TEST_TOKEN], line => lines.push(line));
}

export interface RecordedCall {
  method: string;
  url: URL;
  /** Caminho sem o BASE_PATH (ex.: "customers/cus_1"). */
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export type Route = (call: RecordedCall) => Response | Promise<Response>;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

/** fetch falso que grava as chamadas e responde pela função route. */
export function fakeFetch(route: Route): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const raw = typeof init?.body === "string" ? init.body : undefined;
    const isForm = new Headers(init?.headers).get("content-type")?.includes("x-www-form-urlencoded") ?? false;
    const body = raw === undefined ? undefined : isForm ? Object.fromEntries(new URLSearchParams(raw)) : (JSON.parse(raw) as unknown);
    const path = url.pathname.startsWith(BASE_PATH) ? url.pathname.slice(BASE_PATH.length) : url.pathname;
    const call: RecordedCall = { method: init?.method ?? "GET", url, path, headers, body };
    calls.push(call);
    return route(call);
  };
  return { fetch: impl, calls };
}

export interface Harness {
  client: Client;
  calls: RecordedCall[];
  logs: string[];
  /** Pedidos de confirmação recebidos pelo cliente (elicitation). */
  elicitations: { message: string }[];
  close: () => Promise<void>;
}

export interface ConnectOptions {
  auth?: TokenProvider;
  writeAuth?: TokenProvider;
  credentials?: CredentialStore;
  /** Só para testes de guarda: cria o cliente de escrita mesmo sem WRITE_LEVEL=high. */
  forceApiWrite?: boolean;
  /** Simula um cliente com elicitation: responde a cada pedido de confirmação. */
  elicit?: (message: string) => { action: "accept" | "decline" | "cancel"; content?: Record<string, string | number | boolean | string[]> };
}

/** Sobe o servidor com a API falsa e conecta um cliente MCP em memória. */
export async function connect(route: Route, env: Record<string, string> = {}, options: ConnectOptions = {}): Promise<Harness> {
  const config = testConfig(env);
  const logs: string[] = [];
  const logger = silentLogger(logs);
  const { fetch, calls } = fakeFetch(route);
  const auth = options.auth ?? fakeAuth();
  const api = createApiClient({ config, logger, auth, fetch, sleep: async () => {}, allowPlaceholderUrls: true });
  const confirmations = createConfirmationService({ scope: `${config.mcpEnv}|test` });
  const credentials = options.credentials ?? fakeCredentials();
  // Como em index.ts: cliente de escrita (token próprio) só com WRITE_LEVEL=high.
  const writeAuth = options.writeAuth ?? fakeAuth(WRITE_TOKEN);
  const apiWrite =
    config.writeLevel === "high" || options.forceApiWrite ? createApiClient({ config, logger, auth: writeAuth, fetch, sleep: async () => {}, allowPlaceholderUrls: true }) : undefined;
  const server = createServerFactory({ config, api, apiWrite, confirmations, logger, inter: { credentials, auth, writeAuth: apiWrite ? writeAuth : undefined } })();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const elicitations: { message: string }[] = [];
  const client = options.elicit
    ? new Client({ name: "test-client", version: "1.0.0" }, { capabilities: { elicitation: { form: {} } } })
    : new Client({ name: "test-client", version: "1.0.0" });
  const answer = options.elicit;
  if (answer) {
    client.setRequestHandler("elicitation/create", request => {
      const raw = (request.params as { message?: unknown }).message;
      const message = typeof raw === "string" ? raw : "";
      elicitations.push({ message });
      return Promise.resolve(answer(message));
    });
  }
  await client.connect(clientTransport);
  return {
    client,
    calls,
    logs,
    elicitations,
    close: async () => {
      await client.close();
      await server.close();
    }
  };
}

export function textOf(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.map(item => item.text ?? "").join("\n");
}
