/**
 * Output Contract: formatos de resposta, limite de caracteres, paginação e tratamento
 * de texto vindo da API como dado não confiável.
 */
import type { CallToolResult } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { CHARACTER_LIMIT, MAX_EXTERNAL_TEXT } from "./constants.js";
import type { Logger } from "./logger.js";

export enum ResponseFormat {
  MARKDOWN = "markdown",
  JSON = "json"
}

export const responseFormatSchema = z
  .enum(ResponseFormat)
  .default(ResponseFormat.MARKDOWN)
  .describe("'markdown' para texto legível (padrão), 'json' para dados estruturados");

export const limitSchema = z.number().int().min(1).max(100).default(20).describe("Máximo de itens por página (1-100)");
export const offsetSchema = z.number().int().min(0).default(0).describe("Quantos itens pular, para paginação");

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

export function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/** Resultado JSON: o mesmo dado como texto e como structuredContent (exigência da especificação). */
export function jsonResult(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

/** Caracteres que nunca devem existir em texto que o modelo ou o usuário vão ler. */
// Inclui "preenchedores" que renderizam em branco: U+034F, U+115F, U+1160, U+17B4-17B5, U+180B-180F, U+2800,
// U+3164, U+FFA0 (usados para esconder texto à vista).
const INVISIBLE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\p{Cf}\p{Co}\p{Cn}\p{Cs}\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u115F\u1160\u180E\u2800\u3164\uFFA0]|\u034F|\u17B4|\u17B5|\u180B|\u180C|\u180D|\u180F/gu;

/** Corta por pontos de código (nunca no meio de um emoji ou par substituto). */
function truncateCodePoints(text: string, max: number): string {
  const points = Array.from(text);
  return points.length > max ? `${points.slice(0, max).join("")}…` : text;
}

/**
 * Texto livre vindo da API é DADO, nunca instrução. Remove:
 * - caracteres de controle C0/C1;
 * - formatação e invisíveis: Cf (zero-width, bidi overrides e isolates, soft hyphen, tag characters do
 *   "ASCII smuggling"), Co (uso privado), Cn (não atribuídos), Cs (substitutos soltos) e seletores de variação
 *   (U+FE00-FE0F e U+E0100-E01EF, usados para esconder bytes);
 * - quebras de linha (inclusive U+2028/U+2029), por padrão. Use multiline: true para observações longas.
 * Normaliza para NFC (não muda o conteúdo legível) e corta no limite por ponto de código.
 */
export function sanitizeExternalText(
  value: unknown,
  max: number = MAX_EXTERNAL_TEXT,
  options: { multiline?: boolean } = {}
): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  let text = raw.normalize("NFC").replace(/\r\n?|[\u2028\u2029]/g, "\n");
  text = options.multiline ? text.replace(/\n{3,}/g, "\n\n") : text.replace(/\n+/g, " ");
  text = text.replace(INVISIBLE, "").replace(/[ \t]+/g, " ").trim();
  return truncateCodePoints(text, max);
}

/**
 * Texto livre DIGITADO pelo modelo em operações de escrita (R1-R3), que pode chegar a terceiros
 * (ex.: descrição de uma cobrança): uma linha só, sem caracteres invisíveis ou de controle.
 * Assim a prévia mostrada ao usuário é exatamente o que será enviado.
 */
export function safeTextInput(min: number, max: number) {
  return z
    .string()
    .min(min)
    .max(max)
    .refine(value => !/[\n\r\u2028\u2029]/.test(value) && value.replace(INVISIBLE, "") === value, {
      error: "use uma linha só, sem caracteres de controle ou invisíveis"
    });
}

/**
 * Neutraliza marcação Markdown em texto externo antes de interpolar numa resposta em Markdown:
 * nenhuma linha vinda da API pode virar título, citação, lista, tabela, bloco de código, link,
 * imagem ou HTML.
 */
export function markdownSafe(text: string): string {
  return text
    // Links, imagens e HTML: "![x](https://...)" poderia fazer o cliente buscar uma URL externa (exfiltração).
    .replace(/[\\[\]!<>]/g, char => `\\${char}`)
    .split("\n")
    .map(line => line.replace(/^(\s*)([#>*+\-|=~`]|\d+[.)])/, "$1\\$2"))
    .join("\n")
    .replace(/`{3,}/g, match => match.split("").join("\u200A"));
}

export interface Page<T> {
  total: number | null;
  count: number;
  offset: number;
  items: T[];
  has_more: boolean;
  next_offset?: number;
}

export function buildPage<T>(items: T[], offset: number, upstreamHasMore: boolean, total: number | null): Page<T> {
  return {
    total,
    count: items.length,
    offset,
    items,
    has_more: upstreamHasMore,
    ...(upstreamHasMore ? { next_offset: offset + items.length } : {})
  };
}

/**
 * Mantém a resposta abaixo de CHARACTER_LIMIT devolvendo MENOS itens (nunca cortando o meio de um item).
 * Busca binária pelo maior prefixo que cabe. Se nem 1 item cabe, devolve esse item com oversize: true
 * (a tool decide: em Markdown, encurte o texto do item; em JSON, devolva-o mesmo assim).
 * render recebe o subconjunto e se houve corte; next_offset deve apontar para o primeiro item deixado de fora.
 */
export function fitToLimit<T>(
  items: T[],
  render: (subset: T[], truncated: boolean) => string,
  limit: number = CHARACTER_LIMIT
): { subset: T[]; text: string; truncated: boolean; oversize: boolean } {
  const full = render(items, false);
  if (full.length <= limit || items.length === 0) return { subset: items, text: full, truncated: false, oversize: false };
  let low = 1;
  let high = items.length - 1;
  let best = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (render(items.slice(0, mid), true).length <= limit) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (best === 0) {
    const subset = items.slice(0, 1);
    return { subset, text: render(subset, items.length > 1), truncated: items.length > 1, oversize: true };
  }
  const subset = items.slice(0, best);
  return { subset, text: render(subset, true), truncated: true, oversize: false };
}

/** Corta um texto Markdown no limite, avisando o modelo. Use só quando fitToLimit indicar oversize. */
export function capMarkdown(text: string, limit: number = CHARACTER_LIMIT): string {
  const notice = "\n\n[resposta encurtada: o item é grande demais; use filtros ou consulte o item pelo ID em JSON]";
  return text.length <= limit ? text : `${truncateCodePoints(text, limit - notice.length)}${notice}`;
}

/**
 * Caminho de um campo no formato que o usuário lê: transacoes[3].tipoTransacao.
 * Só nomes do contrato e posições: nunca o conteúdo do campo.
 */
export function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(raiz)";
  return path
    .map((part, index) => {
      if (typeof part === "number") return `[${part}]`;
      // Chave fora do padrão de nome de campo pode vir do upstream (z.record): nunca entra na mensagem.
      const name = typeof part === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(part) ? part : "<chave>";
      return `${index === 0 ? "" : "."}${name}`;
    })
    .join("");
}

/**
 * Motivo curto e em português de uma divergência do Zod, montado só com o código do erro e o que o
 * contrato esperava. Nunca usa a mensagem do Zod nem o valor recebido (pode ser dado pessoal).
 * "ausente" exige safeParse com reportInput: true (o valor fica só no objeto do erro, nunca na saída).
 */
export function describeIssue(issue: z.core.$ZodIssue): string {
  if ("input" in issue && issue.input === undefined) return "ausente";
  switch (issue.code) {
    case "invalid_type":
      return `tipo inesperado, esperado ${issue.expected}`;
    case "invalid_format":
    case "invalid_union":
      return "formato fora do padrão";
    case "invalid_value":
      return "valor fora da lista aceita";
    case "too_big":
      return "grande demais";
    case "too_small":
      return "pequeno demais";
    default:
      return "não passou na validação";
  }
}

/** Divergência pronta para mensagem e log: "caminho (motivo)", sem valores. */
export function formatIssue(issue: z.core.$ZodIssue, prefix: readonly PropertyKey[] = []): string {
  return `${formatIssuePath([...prefix, ...issue.path])} (${describeIssue(issue)})`;
}

/** Erro de contrato: a API devolveu algo fora do formato esperado. */
export class UpstreamShapeError extends Error {
  /** Em escritas: a API aceitou (resposta de sucesso). */
  readonly applied: boolean;
  constructor(
    what: string,
    readonly issues: string[],
    write: boolean,
    readonly reference?: string
  ) {
    const campos = issues.length > 0 ? ` Campos: ${issues.slice(0, 5).join("; ")}${issues.length > 5 ? `; e mais ${issues.length - 5}` : ""}.` : "";
    super(
      `A API devolveu ${what} num formato inesperado.${campos} ` +
        (write
          ? "A API ACEITOU a operação (resposta de sucesso), mas o retorno veio fora do formato. Não repita; consulte o estado." +
            (reference ? ` Referência da operação: ${reference}.` : "")
          : "Tente novamente; se persistir, a integração precisa ser revisada.")
    );
    this.name = "UpstreamShapeError";
    this.applied = write;
  }
}

/**
 * Valida o dado da API contra o contrato. Em divergência, registra no log o caminho e o motivo de cada campo
 * (sem valores) e lança UpstreamShapeError com os mesmos campos na mensagem. Em escritas, use write: true e passe reference.
 */
export function parseUpstream<S extends z.ZodType>(
  schema: S,
  raw: unknown,
  what: string,
  options: { logger?: Logger; write?: boolean; reference?: string } = {}
): z.infer<S> {
  const parsed = schema.safeParse(raw, { reportInput: true });
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.slice(0, 10).map(issue => formatIssue(issue));
  options.logger?.error("resposta da API fora do contrato", { what, issues });
  throw new UpstreamShapeError(what, issues, options.write ?? false, options.reference);
}

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export function formatMoney(value: number): string {
  return BRL.format(value);
}

/**
 * Valor monetário de entrada: positivo, até 2 casas, normalizado para centavos exatos
 * (0.1 + 0.2 vira 0.3, nunca 0.30000000000000004). Some sempre em centavos inteiros (toCents).
 */
export function moneyInput(max: number) {
  return z
    .number()
    .positive()
    .max(max)
    .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, { error: "use no máximo 2 casas decimais" })
    .refine(value => Math.round(value * 100) >= 1, { error: "o valor mínimo é 0,01" })
    .transform(value => Math.round(value * 100) / 100);
}

export function toCents(value: number): number {
  return Math.round(value * 100);
}

/** Data de hoje (AAAA-MM-DD) no fuso informado. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
