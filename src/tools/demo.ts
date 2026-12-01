/**
 * @scaffold-demo
 * Tools DEMO para uma API fictícia. Existem só para sustentar os testes de base até a Wave 1, quando
 * este arquivo, o registro em server.ts e test/tools.test.ts são REMOVIDOS e substituídos pelas tools reais.
 * Não conecte o servidor a um cliente com chave real enquanto estas tools existirem.
 *
 * Elas mostram os padrões que toda tool real segue:
 *   inter_demo_list_customers         R0  listagem paginada, markdown/json, limite de caracteres
 *   inter_demo_get_customer           R0  outputSchema + structuredContent
 *   inter_demo_find_charge_by_reference R0  consulta pela referência: como o modelo verifica um resultado incerto
 *   inter_demo_update_customer_notes  R1  escrita reversível (WRITE_LEVEL=standard ou high)
 *   inter_demo_create_charge          R2  financeira: confirmação humana ou prévia + token, idempotência por
 *                                           referência e verificação depois de resultado incerto (WRITE_LEVEL=high)
 */
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { SERVICE_TIMEZONE } from "../constants.js";
import { annotationsFor, confirmationTokenSchema, confirmOrPreview, idempotencyFor, isRiskAllowed } from "../guards.js";
import { ApiError, apiPath } from "../http-client.js";
import {
  ResponseFormat,
  buildPage,
  capMarkdown,
  fitToLimit,
  formatMoney,
  jsonResult,
  limitSchema,
  markdownSafe,
  moneyInput,
  offsetSchema,
  parseUpstream,
  responseFormatSchema,
  safeTextInput,
  sanitizeExternalText,
  textResult,
  todayIn
} from "../output.js";
import type { ServerDeps } from "../server.js";

// ---- Contratos dos dados vindos da API (validados antes de chegar ao modelo) ----

// Identificadores e datas vindos da API são validados por formato: nada de texto livre nesses campos.
const UpstreamIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const UpstreamDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?$/);
// Enums da API: aceite qualquer código bem formado (a API pode criar valores novos sem aviso).
const UpstreamCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,59}$/);

const CustomerIdSchema = z
  .string()
  .regex(/^cus_[A-Za-z0-9]{1,64}$/, { error: "IDs de cliente têm o formato cus_ seguido de letras e números" })
  .describe("ID do cliente, ex.: 'cus_000123'. Use inter_demo_list_customers para encontrar IDs.");

const CustomerSchema = z.object({
  id: UpstreamIdSchema,
  name: z.string(),
  // .nullish(): APIs omitem o campo OU mandam null; os dois casos precisam passar.
  email: z.string().nullish(),
  notes: z.string().nullish(),
  createdAt: UpstreamDateSchema
});
type UpstreamCustomer = z.infer<typeof CustomerSchema>;
interface Customer {
  id: string;
  name: string;
  email: string | null;
  notes: string | null;
  createdAt: string;
}

const CustomerPageSchema = z.object({
  data: z.array(CustomerSchema),
  totalCount: z.number().int().nonnegative().nullish(),
  hasMore: z.boolean()
});

const ChargeSchema = z.object({
  id: UpstreamIdSchema,
  customer: UpstreamIdSchema,
  value: z.number(),
  dueDate: UpstreamDateSchema,
  status: UpstreamCodeSchema,
  externalReference: z.string().nullish()
});

const ChargePageSchema = z.object({ data: z.array(ChargeSchema) });

/** Referência gerada por idempotencyFor ("mcp-" + nonce). */
const ReferenceSchema = z
  .string()
  .regex(/^mcp-[A-Za-z0-9_-]{8,64}$/, { error: "referências têm o formato mcp- seguido de letras, números, _ ou -" })
  .describe("Referência da operação informada na resposta de uma escrita, ex.: 'mcp-AbC123xyz456'");

/** Campos de texto livre passam por sanitização: conteúdo externo é dado, não instrução. */
function cleanCustomer(raw: UpstreamCustomer): Customer {
  return {
    id: raw.id,
    name: sanitizeExternalText(raw.name, 200),
    email: raw.email ? sanitizeExternalText(raw.email, 320) : null,
    notes: raw.notes ? sanitizeExternalText(raw.notes, undefined, { multiline: true }) : null,
    createdAt: raw.createdAt
  };
}

function customerMarkdown(customer: Customer): string {
  // markdownSafe: texto externo nunca vira título, lista, link, imagem ou bloco de código na resposta.
  const lines = [`## ${markdownSafe(customer.name)} (${customer.id})`, `- E-mail: ${markdownSafe(customer.email ?? "não informado")}`];
  if (customer.notes) lines.push(`- Observações:\n${markdownSafe(customer.notes).replace(/^/gm, "  > ")}`);
  lines.push(`- Criado em: ${customer.createdAt}`);
  return lines.join("\n");
}

export function registerDemoTools(server: McpServer, deps: ServerDeps): void {
  const { api, config, confirmations, logger } = deps;

  /**
   * Cobranças com EXATAMENTE esta referência. O filtro é refeito aqui: se a API ignorar o parâmetro
   * ou devolver registros de outra operação, nada disso pode ser tomado como "a cobrança foi criada".
   */
  async function findChargesByReference(reference: string, signal: AbortSignal) {
    const raw = await api.request({ method: "GET", path: apiPath("charges"), query: { externalReference: reference }, signal });
    return parseUpstream(ChargePageSchema, raw, "a consulta por referência", { logger }).data.filter(
      charge => charge.externalReference === reference
    );
  }

  // ---------------------------------------------------------------- R0
  server.registerTool(
    "inter_demo_list_customers",
    {
      title: "Listar clientes (demo)",
      description: [
        "Lista clientes da conta, com busca opcional por nome ou e-mail.",
        "Devolve uma página por vez; quando houver mais, o resultado informa next_offset.",
        "Exemplos: 'clientes com nome Silva' -> search='Silva'; 'próxima página' -> offset=next_offset.",
        "Use inter_demo_get_customer quando já tiver o ID."
      ].join("\n"),
      inputSchema: z.strictObject({
        search: z.string().min(2).max(100).optional().describe("Trecho do nome ou e-mail"),
        limit: limitSchema,
        offset: offsetSchema,
        response_format: responseFormatSchema
      }),
      annotations: annotationsFor("R0")
    },
    async ({ search, limit, offset, response_format }, ctx) => {
      const raw = await api.request({
        method: "GET",
        path: apiPath("customers"),
        query: { search, limit, offset },
        signal: ctx.mcpReq.signal
      });
      const upstream = parseUpstream(CustomerPageSchema, raw, "a lista de clientes", { logger });
      const customers = upstream.data.map(cleanCustomer);
      const total = upstream.totalCount ?? null;

      const render = (subset: Customer[], truncated: boolean): string => {
        const page = buildPage(subset, offset, upstream.hasMore || truncated, total);
        if (response_format === ResponseFormat.JSON) return JSON.stringify(page, null, 2);
        if (subset.length === 0) return "Nenhum cliente encontrado. Tente outro termo de busca.";
        const header = `# Clientes${search ? ` para '${markdownSafe(sanitizeExternalText(search, 100))}'` : ""}\nMostrando ${subset.length}${total !== null ? ` de ${total}` : ""}.`;
        const footer = page.has_more ? `\n\nMais resultados: chame de novo com offset=${page.next_offset ?? offset + subset.length}.` : "";
        return `${header}\n\n${subset.map(customerMarkdown).join("\n\n")}${footer}`;
      };

      const { subset, text, truncated, oversize } = fitToLimit(customers, render);
      if (response_format === ResponseFormat.JSON) {
        const page = buildPage(subset, offset, upstream.hasMore || truncated, total);
        return { content: [{ type: "text", text }], structuredContent: { ...page } };
      }
      return textResult(oversize ? capMarkdown(text) : text);
    }
  );

  // ---------------------------------------------------------------- R0 com outputSchema
  server.registerTool(
    "inter_demo_get_customer",
    {
      title: "Consultar cliente (demo)",
      description: "Consulta um cliente pelo ID e devolve os dados completos em JSON. Para encontrar IDs, use inter_demo_list_customers.",
      inputSchema: z.strictObject({ customer_id: CustomerIdSchema }),
      outputSchema: z.object({
        id: z.string(),
        name: z.string(),
        email: z.string().nullable(),
        notes: z.string().nullable(),
        createdAt: z.string()
      }),
      annotations: annotationsFor("R0")
    },
    async ({ customer_id }, ctx) => {
      const raw = await api.request({ method: "GET", path: apiPath("customers", customer_id), signal: ctx.mcpReq.signal });
      const customer = cleanCustomer(parseUpstream(CustomerSchema, raw, "o cliente", { logger }));
      return jsonResult({ ...customer });
    }
  );

  server.registerTool(
    "inter_demo_find_charge_by_reference",
    {
      title: "Consultar cobrança pela referência (demo)",
      description: [
        "Procura a cobrança criada por uma operação deste servidor, pela referência informada na resposta da criação.",
        "Use SEMPRE que uma criação terminar com resultado incerto, antes de pensar em criar de novo.",
        "Nenhuma cobrança encontrada pode significar que ela ainda não apareceu: consulte de novo em alguns minutos."
      ].join("\n"),
      inputSchema: z.strictObject({ reference: ReferenceSchema }),
      annotations: annotationsFor("R0")
    },
    async ({ reference }, ctx) => {
      const found = await findChargesByReference(reference, ctx.mcpReq.signal);
      if (found.length === 0) return textResult(`Nenhuma cobrança encontrada com a referência ${reference}.`);
      return textResult(
        found.map(charge => `- ${charge.id}: ${formatMoney(charge.value)}, vencimento ${charge.dueDate}, status ${charge.status}`).join("\n")
      );
    }
  );

  // ---------------------------------------------------------------- R1
  if (isRiskAllowed("R1", config.writeLevel)) {
    server.registerTool(
      "inter_demo_update_customer_notes",
      {
        title: "Atualizar observações do cliente (demo)",
        description:
          "Substitui o campo de observações de um cliente. Reversível: chame de novo com o texto anterior para desfazer. " +
          "Consulte o valor atual com inter_demo_get_customer antes de alterar.",
        inputSchema: z.strictObject({
          customer_id: CustomerIdSchema,
          notes: safeTextInput(0, 1000).describe("Novo texto de observações, em uma linha (substitui o atual)")
        }),
        annotations: annotationsFor("R1", { idempotent: true })
      },
      async ({ customer_id, notes }, ctx) => {
        const raw = await api.request({
          method: "PUT",
          path: apiPath("customers", customer_id),
          body: { notes },
          signal: ctx.mcpReq.signal
        });
        const customer = cleanCustomer(parseUpstream(CustomerSchema, raw, "o cliente atualizado", { logger, write: true }));
        return textResult(`Observações de ${customer.name} (${customer.id}) atualizadas.`);
      }
    );
  }

  // ---------------------------------------------------------------- R2
  if (isRiskAllowed("R2", config.writeLevel)) {
    server.registerTool(
      "inter_demo_create_charge",
      {
        title: "Criar cobrança (demo)",
        description: [
          "Cria uma cobrança para um cliente. Operação FINANCEIRA: nunca executa na primeira chamada.",
          "Se o cliente suportar, o próprio usuário confirma num formulário. Senão, a primeira chamada devolve uma",
          "prévia e um token: mostre a prévia ao usuário e, só com a confirmação explícita dele, repita a chamada",
          "com os mesmos argumentos e o token. Nunca confirme em nome do usuário."
        ].join("\n"),
        inputSchema: z.strictObject({
          customer_id: CustomerIdSchema,
          value: moneyInput(1_000_000).describe("Valor em reais, até 2 casas, ex.: 150.5"),
          due_date: z.iso
            .date()
            .refine(date => date >= todayIn(SERVICE_TIMEZONE), { error: "o vencimento não pode ser no passado" })
            .describe("Vencimento no formato AAAA-MM-DD (hoje ou depois)"),
          description: safeTextInput(3, 500).describe("Descrição que o cliente verá na cobrança, em uma linha"),
          confirmation_token: confirmationTokenSchema
        }),
        annotations: annotationsFor("R2")
      },
      async (args, ctx) =>
        confirmOrPreview({
          service: confirmations,
          tool: "inter_demo_create_charge",
          args,
          environment: config.mcpEnv,
          mode: config.confirmationMode,
          ctx,
          server,
          preview: {
            operation: "criar cobrança",
            fields: [
              ["Cliente", args.customer_id],
              ["Valor", formatMoney(args.value)],
              ["Vencimento", args.due_date],
              ["Descrição", args.description]
            ]
          },
          execute: async ({ nonce }) => {
            const idem = idempotencyFor(nonce);
            try {
              const raw = await api.request({
                method: "POST",
                path: apiPath("charges"),
                body: { customer: args.customer_id, value: args.value, dueDate: args.due_date, description: args.description, ...idem.body },
                ...(idem.header ? { idempotency: idem.header } : {}),
                reference: idem.reference,
                signal: ctx.mcpReq.signal
              });
              const charge = parseUpstream(ChargeSchema, raw, "a cobrança criada", { logger, write: true, reference: idem.reference });
              return textResult(
                `Cobrança criada: ${charge.id}, ${formatMoney(charge.value)}, vencimento ${charge.dueDate}, status ${charge.status}. Referência: ${idem.reference}.`
              );
            } catch (error) {
              // Resultado incerto (timeout, rede, 5xx): verifica pela referência antes de dizer qualquer coisa ao modelo.
              if (!(error instanceof ApiError) || error.outcome !== "inconclusive" || !idem.body.externalReference) throw error;
              const found = await findChargesByReference(idem.reference, ctx.mcpReq.signal).catch(() => undefined);
              const [match] = found ?? [];
              if (found?.length === 1 && match) {
                return textResult(`A cobrança FOI criada (verificado pela referência ${idem.reference}): ${match.id}. Não repita.`);
              }
              const situation = !found
                ? "não foi possível consultar"
                : found.length === 0
                  ? "nenhuma cobrança encontrada ainda"
                  : `${found.length} cobranças com a mesma referência (verifique manualmente)`;
              throw new ApiError(
                error.status,
                `${error.message} Verificação pela referência ${idem.reference}: ${situation}. ` +
                  "Use inter_demo_find_charge_by_reference em alguns minutos antes de gerar uma nova prévia.",
                false,
                "inconclusive",
                { reference: idem.reference }
              );
            }
          }
        })
    );
  }
}
