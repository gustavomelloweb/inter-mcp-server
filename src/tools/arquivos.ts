/**
 * Tools da Wave 3: PDF do boleto (gravado em pasta local fixa, controle C6) e diagnóstico do webhook
 * de cobranças. Ambas R0 na API (só leitura); o PDF tem efeito local controlado.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { constants as fsConstants } from "node:fs";
import { chmod, lstat, mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";
import { MAX_PDF_BYTES } from "../constants.js";
import { annotationsFor } from "../guards.js";
import { ApiError, apiPath } from "../http-client.js";
import { ResponseFormat, jsonResult, markdownSafe, parseUpstream, responseFormatSchema, sanitizeExternalText, textResult } from "../output.js";
import type { ServerDeps } from "../server.js";
import { UpstreamDateTimeSchema, codigoSolicitacaoInput, today } from "./shared.js";

const PdfSchema = z.object({
  // base64 de até MAX_PDF_BYTES (com folga para quebras de linha)
  pdf: z
    .string()
    .max(Math.ceil((MAX_PDF_BYTES * 4) / 3) + 4096)
    .regex(/^[A-Za-z0-9+/=\r\n]+$/)
});

const WebhookSchema = z.object({
  webhookUrl: z.string().max(2000),
  criacao: UpstreamDateTimeSchema.nullish(),
  atualizacao: UpstreamDateTimeSchema.nullish()
});

const CallbacksSchema = z.object({
  totalElementos: z.number().int().nonnegative().nullish(),
  totalPaginas: z.number().int().nonnegative().nullish(),
  ultimaPagina: z.boolean().nullish(),
  data: z.array(z.record(z.string(), z.unknown())).nullish()
});

/** Mostra só host e caminho da URL do webhook (sem usuário, senha, query ou fragmento: podem ter tokens). */
export function safeWebhookUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const path = url.pathname.length > 80 ? `${url.pathname.slice(0, 40)}…${url.pathname.slice(-12)}` : url.pathname;
    return sanitizeExternalText(`${url.protocol}//${url.host}${path}`, 200);
  } catch {
    return "(URL inválida)";
  }
}

/** Nome do arquivo gerado pelo servidor: nunca vem do modelo nem da API (controle C6). */
export function pdfFileName(codigo: string, date: string, suffix = 0): string {
  const safe = codigo.replace(/[^A-Za-z0-9-]/g, "").slice(0, 36);
  return `boleto-${safe}-${date}${suffix > 0 ? `-${suffix}` : ""}.pdf`;
}

/** Cria a pasta (700) se não existir; recusa se o caminho for um link simbólico ou não for pasta. */
async function ensurePdfDir(dir: string): Promise<void> {
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    info = await lstat(dir);
  } catch (error) {
    // Sem caminho na mensagem (auditoria B-01).
    throw new ApiError(0, "Não foi possível criar ou acessar a pasta configurada para os PDFs (INTER_PDF_DIR). Nada foi salvo.", false, "read", { cause: error });
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new ApiError(0, "A pasta configurada para os PDFs (INTER_PDF_DIR) não é uma pasta comum. Nada foi salvo.", false, "read");
  }
}

/** Grava sem nunca sobrescrever (O_EXCL) e com permissão 600; em conflito tenta outro sufixo. */
async function writeExclusive(dir: string, codigo: string, bytes: Buffer): Promise<string> {
  for (let suffix = 0; suffix < 50; suffix++) {
    const path = join(dir, pdfFileName(codigo, today(), suffix));
    try {
      const handle = await open(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
      await chmod(path, 0o600).catch(() => undefined);
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw new ApiError(0, "Não foi possível salvar o PDF na pasta configurada (permissão ou espaço em disco).", false, "read", { cause: error });
    }
  }
  throw new ApiError(0, "Já existem muitos PDFs deste boleto hoje na pasta configurada. Nada foi salvo.", false, "read");
}

function displayPath(path: string): string {
  const home = homedir();
  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

function matching(value: string | null, pattern: RegExp): string | null {
  return value !== null && pattern.test(value) ? value : null;
}

function pickString(record: Record<string, unknown>, keys: string[], max = 200): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return sanitizeExternalText(value, max);
    if (typeof value === "number" || typeof value === "boolean") return String(value);
  }
  return null;
}

export function registerArquivoTools(server: McpServer, deps: ServerDeps): void {
  const { api, config, logger } = deps;

  // ---------------------------------------------------------------- PDF
  server.registerTool(
    "inter_salvar_pdf_cobranca",
    {
      title: "Salvar PDF do boleto",
      description: [
        "Baixa o PDF do boleto (com código de barras e QR Code Pix) de uma cobrança e salva na pasta configurada",
        "(INTER_PDF_DIR, padrão ~/Downloads/inter-boletos). Devolve o caminho do arquivo, não o conteúdo.",
        "Nunca sobrescreve um arquivo existente. Use inter_listar_cobrancas para achar o código da cobrança.",
        "Exemplo: 'salva o boleto da cobrança X' -> codigo_solicitacao='<UUID>'."
      ].join("\n"),
      inputSchema: z.strictObject({ codigo_solicitacao: codigoSolicitacaoInput }),
      annotations: annotationsFor("R0")
    },
    async ({ codigo_solicitacao }, ctx) => {
      const raw = await api.request({ method: "GET", path: apiPath("cobranca", "v3", "cobrancas", codigo_solicitacao, "pdf"), signal: ctx.mcpReq.signal });
      const { pdf } = parseUpstream(PdfSchema, raw, "o PDF do boleto", { logger });
      const bytes = Buffer.from(pdf.replace(/[\r\n]/g, ""), "base64");
      if (bytes.length === 0 || bytes.length > MAX_PDF_BYTES || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
        return { isError: true, content: [{ type: "text", text: "O Inter devolveu um arquivo que não é um PDF válido (ou grande demais). Nada foi salvo." }] };
      }
      await ensurePdfDir(config.pdfDir);
      const path = await writeExclusive(config.pdfDir, codigo_solicitacao, bytes);
      logger.info("PDF de boleto salvo", { bytes: bytes.length });
      return textResult(`PDF do boleto salvo em ${displayPath(path)} (${Math.round(bytes.length / 1024)} KB).`);
    }
  );

  // ---------------------------------------------------------------- webhook
  server.registerTool(
    "inter_consultar_webhook",
    {
      title: "Consultar webhook de cobranças",
      description: [
        "Diagnóstico das notificações automáticas do Inter: mostra o webhook cadastrado para cobranças (host e caminho)",
        "e, se pedido, os últimos avisos (callbacks) enviados pelo Inter, com sucesso ou falha, numa janela de até 7 dias.",
        "Use quando um sistema não recebeu a baixa automática de um boleto pago.",
        "Exemplo: 'o Inter avisou o pagamento da cobrança X?' -> incluir_callbacks=true, codigo_solicitacao='<UUID>'."
      ].join("\n"),
      inputSchema: z.strictObject({
        incluir_callbacks: z.boolean().default(false).describe("Também listar os avisos enviados pelo Inter"),
        desde: z.iso.datetime({ offset: true }).optional().describe("Início da janela (ISO 8601, ex.: 2026-12-01T00:00:00-03:00). Padrão: 24 h atrás."),
        ate: z.iso.datetime({ offset: true }).optional().describe("Fim da janela (ISO 8601). Padrão: agora. Máximo de 7 dias de janela."),
        codigo_solicitacao: codigoSolicitacaoInput.optional(),
        pagina: z.number().int().min(0).max(1000).default(0).describe("Página dos avisos (começa em 0)"),
        response_format: responseFormatSchema
      }),
      annotations: annotationsFor("R0")
    },
    async ({ incluir_callbacks, desde, ate, codigo_solicitacao, pagina, response_format }, ctx) => {
      const end = ate ? Date.parse(ate) : Date.now();
      const start = desde ? Date.parse(desde) : end - 24 * 60 * 60 * 1000;
      if (incluir_callbacks) {
        if (start >= end) return { isError: true, content: [{ type: "text", text: "'desde' precisa ser anterior a 'ate'." }] };
        if (end - start > 7 * 24 * 60 * 60 * 1000) return { isError: true, content: [{ type: "text", text: "A janela de avisos é de no máximo 7 dias." }] };
      }

      const result: Record<string, unknown> = {};
      try {
        const raw = await api.request({ method: "GET", path: apiPath("cobranca", "v3", "cobrancas", "webhook"), signal: ctx.mcpReq.signal });
        const hook = parseUpstream(WebhookSchema, raw, "o webhook", { logger });
        result.webhook = { url: safeWebhookUrl(hook.webhookUrl), criacao: hook.criacao ?? null, atualizacao: hook.atualizacao ?? null };
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) result.webhook = null;
        else throw error;
      }

      if (incluir_callbacks) {
        try {
          const raw = await api.request({
            method: "GET",
            path: apiPath("cobranca", "v3", "cobrancas", "webhook", "callbacks"),
            query: {
              dataHoraInicio: new Date(start).toISOString(),
              dataHoraFim: new Date(end).toISOString(),
              pagina,
              tamanhoPagina: 20,
              codigoSolicitacao: codigo_solicitacao
            },
            signal: ctx.mcpReq.signal
          });
          const page = parseUpstream(CallbacksSchema, raw, "os avisos do webhook", { logger });
          result.callbacks = {
            total: page.totalElementos ?? null,
            pagina,
            temMais: page.ultimaPagina === false,
            // Formato validado campo a campo (auditoria B-02): o que não bater vira null.
            itens: (page.data ?? []).slice(0, 20).map(entry => ({
              dataHora: matching(pickString(entry, ["dataHoraDisparo", "dataHora", "dataEnvio"], 40), /^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:?\d{2})?$/),
              sucesso: matching(pickString(entry, ["sucesso", "success"], 10), /^(true|false)$/),
              httpStatus: matching(pickString(entry, ["httpStatus", "status", "codigoHttp"], 10), /^\d{3}$/),
              tentativa: matching(pickString(entry, ["numeroTentativa", "tentativa"], 10), /^\d{1,3}$/),
              erro: pickString(entry, ["mensagemErro", "erro", "error"], 200)
            }))
          };
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          result.callbacks = { indisponivel: error.message };
        }
      }

      if (response_format === ResponseFormat.JSON) return jsonResult(result);
      const hook = result.webhook as { url: string; criacao: string | null; atualizacao: string | null } | null;
      const lines = [
        "# Webhook de cobranças do Inter",
        hook
          ? `- Cadastrado: ${markdownSafe(hook.url)}${hook.atualizacao ? ` (atualizado em ${hook.atualizacao.slice(0, 10)})` : ""}`
          : "- Nenhum webhook cadastrado: o Inter não avisa pagamentos automaticamente; o sistema precisa consultar as cobranças."
      ];
      const cb = result.callbacks as { indisponivel?: string; total?: number | null; temMais?: boolean; itens?: Record<string, string | null>[] } | undefined;
      if (cb?.indisponivel) lines.push(`- Avisos enviados: consulta indisponível agora (${markdownSafe(cb.indisponivel)})`);
      else if (cb) {
        lines.push(`- Avisos enviados na janela: ${cb.total ?? cb.itens?.length ?? 0}`);
        for (const item of cb.itens ?? []) {
          lines.push(
            `  - ${markdownSafe(item.dataHora ?? "-")} · ${item.sucesso === "true" ? "entregue" : item.sucesso === "false" ? "falhou" : "?"}${item.httpStatus ? ` · HTTP ${markdownSafe(item.httpStatus)}` : ""}${item.tentativa ? ` · tentativa ${markdownSafe(item.tentativa)}` : ""}${item.erro ? ` · ${markdownSafe(item.erro)}` : ""}`
          );
        }
        if (cb.temMais) lines.push(`  Há mais avisos: chame de novo com pagina=${pagina + 1}.`);
      }
      return textResult(lines.join("\n"));
    }
  );
}
