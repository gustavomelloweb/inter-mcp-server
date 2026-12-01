/**
 * Este projeto foi gerado apenas com transporte stdio (uso local), sem dependências HTTP.
 * Para servir por HTTP, gere o projeto com --transport http ou siga a seção "Migrar para HTTP"
 * de references/padroes-codigo.md do velosite-mcp-builder (exige nova auditoria de segurança).
 */
import type { Server } from "node:http";
import type { McpServer } from "@modelcontextprotocol/server";
import type { Config } from "./config.js";
import type { Logger } from "./logger.js";

export function startHttpServer(_factory: () => McpServer, _config: Config, _logger: Logger): Promise<Server> {
  return Promise.reject(new Error("Este servidor foi gerado apenas com transporte stdio. Use TRANSPORT=stdio."));
}
