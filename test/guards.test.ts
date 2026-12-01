import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";
import {
  annotationsFor,
  canonicalJson,
  clientSupportsElicitation,
  confirmOrPreview,
  createConfirmationService,
  idempotencyFor,
  isRiskAllowed,
  renderPreview,
  requiresConfirmation,
  UNCERTAIN_WINDOW_MS
} from "../src/guards.js";
import { ApiError } from "../src/http-client.js";
import { textResult } from "../src/output.js";

const args = { customer_id: "cus_1", value: 10 };

/** Contexto mínimo de uma chamada sem elicitation (cliente comum). */
function plainCtx(): { ctx: ServerContext; server: McpServer } {
  const ctx = { mcpReq: { envelope: undefined, inputResponses: undefined, requestState: () => undefined } } as unknown as ServerContext;
  const server = { server: { getClientCapabilities: () => ({}) } } as unknown as McpServer;
  return { ctx, server };
}

describe("Operation Risk Ladder", () => {
  it("WRITE_LEVEL controla o que pode ser registrado", () => {
    expect([isRiskAllowed("R0", "none"), isRiskAllowed("R1", "none")]).toEqual([true, false]);
    expect([isRiskAllowed("R1", "standard"), isRiskAllowed("R2", "standard")]).toEqual([true, false]);
    expect([isRiskAllowed("R2", "high"), isRiskAllowed("R3", "high")]).toEqual([true, true]);
  });

  it("R2 e R3 exigem confirmação", () => {
    expect(["R0", "R1", "R2", "R3"].map(r => requiresConfirmation(r as "R0"))).toEqual([false, false, true, true]);
  });

  it("anotações coerentes com o risco", () => {
    expect(annotationsFor("R0")).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(annotationsFor("R1", { idempotent: true })).toMatchObject({ readOnlyHint: false, idempotentHint: true });
    expect(annotationsFor("R2")).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });
});

describe("canonicalJson", () => {
  it("independe da ordem das chaves e ignora confirmation_token no topo", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 }, confirmation_token: "x" })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

describe("tokens de confirmação", () => {
  it("aceitam uma única vez, para os mesmos argumentos e a mesma tool", () => {
    const service = createConfirmationService({});
    const { token } = service.issue("t", args);
    expect(service.consume("t", { value: 10, customer_id: "cus_1", confirmation_token: token }, token)).toMatchObject({ ok: true });
    expect(service.consume("t", args, token)).toEqual({ ok: false, reason: "token já utilizado" });
  });

  it("recusam argumentos alterados e outra tool", () => {
    const service = createConfirmationService({});
    const first = service.issue("t", args).token;
    expect(service.consume("t", { ...args, value: 11 }, first)).toEqual({ ok: false, reason: "os argumentos mudaram desde a prévia" });
    const second = service.issue("t", args).token;
    expect(service.consume("outra", args, second)).toEqual({ ok: false, reason: "o token pertence a outra operação" });
  });

  it("recusam token expirado", () => {
    let now = 1_000;
    const service = createConfirmationService({ ttlMs: 100, now: () => now });
    const { token } = service.issue("t", args);
    now = 2_000;
    expect(service.consume("t", args, token)).toEqual({ ok: false, reason: "token expirado" });
  });

  it("nunca valem em outro processo (reinício ou outra instância), mesmo com o mesmo segredo e relógio", () => {
    const secret = "r".repeat(64);
    const before = createConfirmationService({ secret, now: () => 1_000 });
    const { token } = before.issue("t", args);
    const afterRestart = createConfirmationService({ secret, now: () => 1_000 });
    expect(afterRestart.consume("t", args, token)).toMatchObject({ ok: false, reason: expect.stringContaining("reinício") as unknown });
  });

  it("recusam token de outro ambiente (prévia de sandbox não executa em produção)", () => {
    const service = createConfirmationService({ scope: "sandbox|https://sandbox.api" });
    const { token } = service.issue("t", args);
    const [body, sig] = token.split(".");
    const payload = JSON.parse(Buffer.from(body ?? "", "base64url").toString()) as Record<string, unknown>;
    expect(payload.s).toBe("sandbox|https://sandbox.api");
    expect(sig).toBeTruthy();
    // Mesmo segredo e mesma época: só o escopo difere.
    const shared = { secret: "s".repeat(64), epoch: "e1" };
    const sandbox = createConfirmationService({ ...shared, scope: "sandbox|https://sandbox.api" });
    const production = createConfirmationService({ ...shared, scope: "production|https://api" });
    expect(production.consume("t", args, sandbox.issue("t", args).token)).toEqual({ ok: false, reason: "o token foi emitido para outro ambiente" });
  });

  it("recusam assinatura não canônica, adulterada ou malformada", () => {
    const service = createConfirmationService({});
    const { token } = service.issue("t", args);
    const [body, sig] = token.split(".");
    expect(service.consume("t", args, `${token}=`)).toMatchObject({ ok: false, reason: "assinatura inválida" });
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body ?? "", "base64url").toString()), h: "x" })).toString("base64url");
    expect(service.consume("t", args, `${forged}.${sig}`)).toMatchObject({ ok: false, reason: "assinatura inválida" });
    expect(service.consume("t", args, "lixo")).toMatchObject({ ok: false });
    expect(service.consume("t", args, `${body}.${sig}.extra`)).toMatchObject({ ok: false });
    expect(service.consume("t", args, token)).toMatchObject({ ok: true });
  });
});

describe("escritas incertas", () => {
  it("ficam registradas por tool durante a janela e depois somem", () => {
    let now = 0;
    const service = createConfirmationService({ now: () => now });
    service.recordUncertain("t", "mcp-ref1", "inconclusive");
    expect(service.recentUncertain("t")).toEqual([{ reference: "mcp-ref1", outcome: "inconclusive", at: 0 }]);
    expect(service.recentUncertain("outra")).toEqual([]);
    now = UNCERTAIN_WINDOW_MS + 1;
    expect(service.recentUncertain("t")).toEqual([]);
  });
});

describe("idempotencyFor", () => {
  it("traduz o nonce para cabeçalho, campo do corpo ou nada", () => {
    expect(idempotencyFor("n1", { kind: "header", name: "Idempotency-Key" })).toEqual({
      header: { name: "Idempotency-Key", value: "mcp-n1" },
      body: {},
      reference: "mcp-n1"
    });
    expect(idempotencyFor("n1", { kind: "body-field", field: "externalReference" })).toEqual({ body: { externalReference: "mcp-n1" }, reference: "mcp-n1" });
    expect(idempotencyFor("n1", { kind: "none" })).toEqual({ body: {}, reference: "mcp-n1" });
  });
});

describe("prévia", () => {
  it("mostra cada valor entre aspas: quebras de linha e marcação não forjam linhas novas", () => {
    const text = renderPreview({ operation: "criar cobrança", fields: [["Descrição", "a\nValor: R$ 1,00"]] }, "sandbox");
    expect(text.split("\n")).toHaveLength(3);
    expect(text).toContain('- Descrição: "a\\nValor: R$ 1,00"');
  });

  it("detecta suporte a elicitation pela sessão ou pelo envelope da requisição", () => {
    const { ctx } = plainCtx();
    const withSession = { server: { getClientCapabilities: () => ({ elicitation: { form: {} } }) } } as unknown as McpServer;
    const urlOnly = { server: { getClientCapabilities: () => ({ elicitation: { url: {} } }) } } as unknown as McpServer;
    expect(clientSupportsElicitation(ctx, withSession)).toBe(true);
    expect(clientSupportsElicitation(ctx, urlOnly)).toBe(false);
    expect(clientSupportsElicitation(ctx, plainCtx().server)).toBe(false);
  });
});

describe("confirmOrPreview (modo token)", () => {
  const base = () => {
    const { ctx, server } = plainCtx();
    return {
      service: createConfirmationService({}),
      tool: "t",
      environment: "sandbox",
      mode: "auto" as const,
      ctx,
      server,
      preview: { operation: "teste", fields: [["Valor", "10"]] as [string, string][] }
    };
  };

  it("sem token: só prévia, nada executado", async () => {
    const execute = vi.fn(() => Promise.resolve(textResult("feito")));
    const result = (await confirmOrPreview({ ...base(), args: { ...args }, execute })) as { content: { text: string }[] };
    expect(execute).not.toHaveBeenCalled();
    expect(result.content[0]?.text).toContain("PRÉVIA: nada foi executado.");
    expect(result.content[0]?.text).toMatch(/confirmation_token="[^"]+"/);
  });

  it("com token válido: executa uma vez e entrega o nonce", async () => {
    const options = base();
    const execute = vi.fn((_c: { nonce: string }) => Promise.resolve(textResult("feito")));
    const preview = (await confirmOrPreview({ ...options, args: { ...args }, execute })) as { content: { text: string }[] };
    const token = /confirmation_token="([^"]+)"/.exec(preview.content[0]?.text ?? "")?.[1] ?? "";
    await confirmOrPreview({ ...options, args: { ...args, confirmation_token: token }, execute });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].nonce).toMatch(/.{10,}/);
    const replay = (await confirmOrPreview({ ...options, args: { ...args, confirmation_token: token }, execute })) as { isError?: boolean };
    expect(replay.isError).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("modo elicitation sem suporte do cliente: bloqueia sem executar", async () => {
    const execute = vi.fn(() => Promise.resolve(textResult("feito")));
    const result = (await confirmOrPreview({ ...base(), mode: "elicitation", args: { ...args }, execute })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });
});

/**
 * Cobertura do fluxo de confirmação SEM tools R2/R3 registradas (a v0.1 só lê). Garante que as
 * proteções do template seguem testadas para a v0.2 (cancelar/baixar) e a v0.3 (emitir).
 */
describe("confirmOrPreview: elicitation e escritas incertas", () => {
  /** Contexto de cliente COM elicitation, simulando a resposta do usuário ao formulário. */
  function elicitCtx(confirm: boolean | undefined, state: string | undefined): { ctx: ServerContext; server: McpServer } {
    const inputResponses = confirm === undefined ? undefined : { confirm: { action: "accept", content: { confirm } } };
    const ctx = { mcpReq: { envelope: undefined, inputResponses, requestState: () => state } } as unknown as ServerContext;
    const server = { server: { getClientCapabilities: () => ({ elicitation: { form: {} } }) } } as unknown as McpServer;
    return { ctx, server };
  }
  const preview = { operation: "cancelar boleto", fields: [["Código", "abc"]] as [string, string][] };

  it("pergunta ao usuário e só executa com confirm: true", async () => {
    const service = createConfirmationService({});
    const execute = vi.fn((_c: { nonce: string }) => Promise.resolve(textResult("feito")));
    const ask = elicitCtx(undefined, undefined);
    const first = (await confirmOrPreview({ service, tool: "t", args: { ...args }, environment: "sandbox", mode: "elicitation", ...ask, preview, execute })) as {
      requestState?: string;
    };
    expect(execute).not.toHaveBeenCalled();
    const state = JSON.stringify(first).match(/"requestState":"([^"]+)"/)?.[1];
    expect(state).toBeTruthy();

    const no = elicitCtx(false, state);
    const declined = (await confirmOrPreview({ service, tool: "t", args: { ...args }, environment: "sandbox", mode: "elicitation", ...no, preview, execute })) as {
      content: { text: string }[];
    };
    expect(declined.content[0]?.text).toMatch(/não confirmou/);
    expect(execute).not.toHaveBeenCalled();

    const yes = elicitCtx(true, state);
    await confirmOrPreview({ service, tool: "t", args: { ...args }, environment: "sandbox", mode: "elicitation", ...yes, preview, execute });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("escrita com resultado incerto fica registrada e a próxima prévia avisa, citando a referência", async () => {
    const service = createConfirmationService({});
    const { ctx, server } = plainCtx();
    const base = { service, tool: "t", environment: "sandbox", mode: "token" as const, ctx, server, preview };
    const failing = vi.fn(({ nonce }: { nonce: string }) =>
      Promise.reject(new ApiError(504, "incerto", false, "inconclusive", { reference: `mcp-${nonce}` }))
    );
    const p1 = (await confirmOrPreview({ ...base, args: { ...args }, execute: failing })) as { content: { text: string }[] };
    const token = /confirmation_token="([^"]+)"/.exec(p1.content[0]?.text ?? "")?.[1] ?? "";
    await expect(confirmOrPreview({ ...base, args: { ...args, confirmation_token: token }, execute: failing })).rejects.toBeInstanceOf(ApiError);
    expect(service.recentUncertain("t")).toHaveLength(1);
    const reference = service.recentUncertain("t")[0]?.reference ?? "";
    const p2 = (await confirmOrPreview({ ...base, args: { ...args }, execute: failing })) as { content: { text: string }[] };
    expect(p2.content[0]?.text).toContain("ATENÇÃO");
    expect(p2.content[0]?.text).toContain(reference);
  });
});
