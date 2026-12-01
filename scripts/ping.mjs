/**
 * Teste de conexão REAL com a API (uma única leitura em PING_PATH), usando a mesma configuração e o
 * mesmo cliente HTTP do servidor. Mostra só ambiente, status e tempo: nunca o corpo da resposta nem a chave.
 * Uso (desenvolvimento): coloque a chave no .env e rode `npm run ping` (faz o build antes).
 * Use a chave do sandbox: com MCP_ENV=production, a chamada vai à API de produção.
 */
import { loadConfig } from "../dist/config.js";
import { API_BASE_URLS, PING_PATH, PING_QUERY } from "../dist/constants.js";
import { createApiClient } from "../dist/http-client.js";
import { createLogger } from "../dist/logger.js";

function fail(message) {
  console.error(`ping: ${message}`);
  process.exit(1);
}

if (!PING_PATH) {
  fail('PING_PATH está vazio em src/constants.ts. Defina um endpoint de leitura barato na Wave 0 (ex.: PING_PATH = "customers" e PING_QUERY = { limit: 1 }).');
}

let config;
try {
  config = loadConfig();
} catch (error) {
  fail(error instanceof Error ? error.message : "configuração inválida");
}

const silent = createLogger("error", [config.apiKey], () => {});
const api = createApiClient({ config, logger: silent });
const origin = new URL(API_BASE_URLS[config.mcpEnv]).origin;
const started = Date.now();
try {
  await api.request({ method: "GET", path: PING_PATH, query: PING_QUERY, signal: AbortSignal.timeout(config.timeoutMs) });
  console.error(`ping OK: ambiente ${config.mcpEnv} (${origin}), ${Date.now() - started} ms`);
} catch (error) {
  const status = typeof error === "object" && error !== null && "status" in error ? error.status : "?";
  // A mensagem do cliente HTTP já vem sem a chave e sanitizada.
  const message = error instanceof Error ? error.message : "falha desconhecida";
  fail(`falhou no ambiente ${config.mcpEnv} (${origin}): status ${status}, ${Date.now() - started} ms. ${message}`);
}
