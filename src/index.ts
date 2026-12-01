#!/usr/bin/env node
/**
 * Ponto de entrada. stdio por padrão (uso local); HTTP com TRANSPORT=http.
 * Nunca escreva em stdout: em stdio ele transporta o protocolo. Use o logger (stderr).
 */
import { writeSync } from "node:fs";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createConfigErrorServer } from "./config-error-server.js";
import { ConfigError, loadConfig } from "./config.js";
import { API_BASE_URLS, RETRY_POLICY, SERVER_NAME } from "./constants.js";
import { createConfirmationService } from "./guards.js";
import { createApiClient } from "./http-client.js";
import { CredentialError, createCredentialStore, createMtlsFetch } from "./inter-auth.js";
import { createInterAuth } from "./inter-clients.js";
import { createLogger } from "./logger.js";
import { createServerFactory } from "./server.js";

/**
 * Escreve no stderr de forma síncrona. No macOS, o stderr ligado a um pipe (como o Claude Desktop faz) é
 * assíncrono: process.stderr.write seguido de process.exit perde a mensagem e o log fica sem a causa.
 */
function stderrSync(text: string): void {
  try {
    writeSync(2, `${text}\n`);
  } catch {
    // sem stderr: nada a fazer
  }
}

async function main(): Promise<void> {
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    // Configuração inválida: em vez de sair (o Claude Desktop só mostraria "Server disconnected"), sobe um servidor
    // mínimo que só explica o que corrigir. Nenhuma credencial é carregada e nada é enviado ao Inter.
    stderrSync(error.message);
    serveStdio(() => createConfigErrorServer(error.message));
    return;
  }
  const logger = createLogger(config.logLevel, [config.apiKey, config.clientId, config.httpToken]);

  if (config.mcpEnv === "production") {
    logger.warn("ATENÇÃO: conectado ao ambiente de PRODUÇÃO", { writeLevel: config.writeLevel });
  }
  if (RETRY_POLICY.maxAttempts > 1 && config.timeoutMs * 2 > RETRY_POLICY.totalBudgetMs) {
    logger.warn("REQUEST_TIMEOUT_MS alto para o orçamento de retry: leituras que estourarem o tempo não serão repetidas", {
      timeoutMs: config.timeoutMs,
      totalBudgetMs: RETRY_POLICY.totalBudgetMs
    });
  }
  if (config.writeLevel === "high") {
    logger.info("confirmação de operações R2/R3", { mode: config.confirmationMode });
    if (config.mcpEnv === "production" && config.confirmationMode !== "elicitation") {
      logger.warn("PRODUÇÃO com CONFIRMATION_MODE diferente de elicitation: a confirmação humana depende do cliente");
    }
    if (config.transport === "http") {
      logger.warn("Escrita de alto risco via HTTP: rode UMA instância (ou sessão fixa); tokens valem só no processo que os emitiu");
    }
  }

  // Credenciais lidas sob demanda: um problema no certificado não impede o servidor de subir,
  // para que inter_verificar_configuracao explique o que corrigir. Aqui só avisamos cedo no log.
  const credentials = createCredentialStore({ certPath: config.certPath, keyPath: config.keyPath });
  try {
    for (const warning of credentials.get().info.warnings) logger.warn(warning);
  } catch (error) {
    logger.warn(error instanceof CredentialError ? error.message : "Certificado do Inter não pôde ser carregado.");
  }
  const mtlsFetch = createMtlsFetch(credentials);
  // Token de leitura sempre; token de escrita só com WRITE_LEVEL=high, usado só no POST de cancelamento (C14).
  // Os dois dividem um limitador: somados, nunca passam da cota do Inter (C15).
  const { auth, writeAuth } = createInterAuth({ config, fetch: mtlsFetch, logger });
  const api = createApiClient({ config, logger, auth, fetch: mtlsFetch });
  const apiWrite = writeAuth ? createApiClient({ config, logger, auth: writeAuth, fetch: mtlsFetch }) : undefined;
  const scope = `${config.mcpEnv}|${new URL(API_BASE_URLS[config.mcpEnv]).origin}`;
  const confirmations = createConfirmationService({ scope });
  const factory = createServerFactory({ config, api, apiWrite, confirmations, logger, inter: { credentials, auth, writeAuth } });

  if (config.transport === "http") {
    const { startHttpServer } = await import("./http.js");
    await startHttpServer(factory, config, logger);
    return;
  }

  serveStdio(factory);
  logger.info(`${SERVER_NAME} em stdio`, { env: config.mcpEnv, writeLevel: config.writeLevel });
}

main().catch((error: unknown) => {
  stderrSync("Falha ao iniciar o servidor.");
  if (error instanceof Error) stderrSync(`${error.name}: ${error.message}`);
  process.exitCode = 1;
});
