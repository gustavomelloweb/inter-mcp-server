/**
 * Servidor de emergência: sobe quando a configuração é inválida. Sem ele, o processo sairia e o Claude Desktop
 * mostraria só "Server disconnected", sem dizer o que corrigir. Expõe UMA tool, inter_verificar_configuracao,
 * que devolve os problemas. Não carrega credenciais nem fala com o Inter. As mensagens de ConfigError trazem só
 * nomes de variáveis e regras, nunca valores.
 */
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";

/** Nome de cada variável e o campo correspondente no instalador (.mcpb). */
const CAMPOS_DO_INSTALADOR: Record<string, string> = {
  INTER_CLIENT_ID: "Client ID",
  INTER_CLIENT_SECRET: "Client Secret",
  INTER_CERT_PATH: "Certificado (.crt)",
  INTER_KEY_PATH: "Chave privada (.key)",
  INTER_CONTA_CORRENTE: "Conta corrente",
  INTER_PDF_DIR: "Pasta dos PDFs",
  INTER_VALOR_MAXIMO: "Teto por cobrança (R$)",
  MCP_ENV: "Ambiente",
  WRITE_LEVEL: "Nível de escrita"
};

export function configErrorText(message: string): string {
  const comCampo = message
    .split("\n")
    .map(line => {
      const nome = /^- ([A-Z_]+):/.exec(line)?.[1];
      const campo = nome ? CAMPOS_DO_INSTALADOR[nome] : undefined;
      return campo ? `${line} (campo "${campo}" da configuração da extensão)` : line;
    })
    .join("\n");
  return [
    "# Configuração do MCP do Inter: com problema",
    "",
    "O MCP não conectou ao Inter porque a configuração tem erros. Nenhuma consulta ou operação está disponível até corrigir.",
    "",
    comCampo,
    "",
    "Corrija na configuração da extensão no Claude Desktop (ou nas variáveis de ambiente) e reinicie o Claude Desktop."
  ].join("\n");
}

export function createConfigErrorServer(message: string): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: "A configuração do MCP do Inter está com problema. Use inter_verificar_configuracao para ver o que corrigir." }
  );
  server.registerTool(
    "inter_verificar_configuracao",
    {
      title: "Verificar configuração do Inter",
      description: "Mostra o que está errado na configuração do MCP do Inter (nenhuma outra tool está disponível até corrigir).",
      inputSchema: z.strictObject({ response_format: z.enum(["markdown", "json"]).optional() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    () => Promise.resolve({ isError: true, content: [{ type: "text", text: configErrorText(message) }] })
  );
  return server;
}
