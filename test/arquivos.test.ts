import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pdfFileName, safeWebhookUrl } from "../src/tools/arquivos.js";
import { type Harness, connect, json, textOf } from "./helpers.js";

let harness: Harness | undefined;
let base: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "inter-mcp-pdf-"));
});
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const call = (name: string, args: Record<string, unknown> = {}) => harness!.client.callTool({ name, arguments: args });
const CODIGO = "183e982a-34e5-4bc0-9643-def5432a0123";
const PDF = Buffer.from("%PDF-1.4\n% boleto de teste\n%%EOF\n");

let n = 0;
const freshDir = () => join(base, `pdfs-${++n}`);

describe("inter_salvar_pdf_cobranca (controle C6)", () => {
  it("salva o PDF com nome gerado pelo servidor, pasta 700 e arquivo 600, e devolve o caminho (não o conteúdo)", async () => {
    const dir = freshDir();
    harness = await connect(() => json(200, { pdf: PDF.toString("base64") }), { INTER_PDF_DIR: dir });
    const result = await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO });
    expect(result.isError).toBeFalsy();
    expect(harness.calls[0]?.url.pathname).toBe(`/cobranca/v3/cobrancas/${CODIGO}/pdf`);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^boleto-183e982a-34e5-4bc0-9643-def5432a0123-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(readFileSync(join(dir, files[0]!))).toEqual(PDF);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(join(dir, files[0]!)).mode & 0o777).toBe(0o600);
    }
    expect(textOf(result)).toContain(files[0]);
    expect(textOf(result)).not.toContain(PDF.toString("base64"));
  });

  it("nunca sobrescreve: a segunda cópia ganha sufixo", async () => {
    const dir = freshDir();
    harness = await connect(() => json(200, { pdf: PDF.toString("base64") }), { INTER_PDF_DIR: dir });
    await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO });
    await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO });
    const files = readdirSync(dir).sort();
    expect(files).toHaveLength(2);
    expect(files.some(name => /-1\.pdf$/.test(name))).toBe(true);
  });

  it("conteúdo que não é PDF é recusado e nada é salvo", async () => {
    const dir = freshDir();
    harness = await connect(() => json(200, { pdf: Buffer.from("<html>phishing</html>").toString("base64") }), { INTER_PDF_DIR: dir });
    const result = await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO });
    expect(result.isError).toBe(true);
    expect(() => readdirSync(dir)).toThrow();
  });

  it("base64 com caracteres estranhos é recusado (contrato)", async () => {
    harness = await connect(() => json(200, { pdf: "../../etc/passwd" }), { INTER_PDF_DIR: freshDir() });
    expect((await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO })).isError).toBe(true);
  });

  it.skipIf(process.platform === "win32")("pasta configurada que é link simbólico é recusada", async () => {
    const real = freshDir();
    const link = join(base, `link-${n}`);
    writeFileSync(join(base, "alvo.txt"), "x");
    symlinkSync(base, link);
    harness = await connect(() => json(200, { pdf: PDF.toString("base64") }), { INTER_PDF_DIR: link });
    const result = await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/não é uma pasta comum/);
    void real;
  });

  it("erro de sistema de arquivos não expõe caminho (auditoria B-01)", async () => {
    const file = join(base, "arquivo-comum.txt");
    writeFileSync(file, "x");
    harness = await connect(() => json(200, { pdf: PDF.toString("base64") }), { INTER_PDF_DIR: join(file, "sub") });
    const result = await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: CODIGO });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain("/");
    expect(textOf(result)).toMatch(/INTER_PDF_DIR/);
  });

  it("código inválido não chama a API nem grava", async () => {
    harness = await connect(() => json(200, { pdf: PDF.toString("base64") }), { INTER_PDF_DIR: freshDir() });
    const result = await call("inter_salvar_pdf_cobranca", { codigo_solicitacao: "../../x" });
    expect(result.isError).toBe(true);
    expect(harness.calls).toHaveLength(0);
  });

  it("nome do arquivo só tem caracteres seguros", () => {
    expect(pdfFileName("abc/../../x\u0000", "2026-12-01")).toBe("boleto-abcx-2026-12-01.pdf");
  });
});

describe("inter_consultar_webhook", () => {
  const hook = { webhookUrl: "https://user:senha@portal.exemplo.com.br/inter_cobranca/webhook/receber/abc123?token=segredo#x", criacao: "2026-11-30T14:00:00Z", atualizacao: "2026-11-30T15:00:00.123Z" };

  it("mostra só host e caminho do webhook (sem usuário, senha, query ou fragmento)", async () => {
    harness = await connect(() => json(200, hook));
    const text = textOf(await call("inter_consultar_webhook"));
    expect(text).toContain("https://portal.exemplo.com.br/inter_cobranca/webhook/receber/abc123");
    for (const secret of ["senha", "token=segredo", "user:", "#x"]) expect(text).not.toContain(secret);
    expect(harness.calls).toHaveLength(1);
  });

  it("sem webhook cadastrado (404): explica, sem erro", async () => {
    harness = await connect(() => json(404, { title: "Não Encontrado" }));
    const result = await call("inter_consultar_webhook");
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toMatch(/Nenhum webhook cadastrado/);
  });

  it("com avisos: janela e filtros no formato da API", async () => {
    harness = await connect(call =>
      call.path.endsWith("callbacks")
        ? json(200, { totalElementos: 1, ultimaPagina: true, data: [{ dataHoraDisparo: "2026-11-30T15:00:00Z", sucesso: true, httpStatus: 200, numeroTentativa: 1, payload: { segredo: "não mostrar" } }] })
        : json(200, hook)
    );
    const text = textOf(
      await call("inter_consultar_webhook", { incluir_callbacks: true, desde: "2026-11-29T00:00:00-03:00", ate: "2026-12-01T00:00:00-03:00", codigo_solicitacao: CODIGO })
    );
    const url = harness.calls[1]!.url;
    expect(url.pathname).toBe("/cobranca/v3/cobrancas/webhook/callbacks");
    expect(url.searchParams.get("dataHoraInicio")).toBe("2026-11-29T03:00:00.000Z");
    expect(url.searchParams.get("codigoSolicitacao")).toBe(CODIGO);
    expect(url.searchParams.get("tamanhoPagina")).toBe("20");
    expect(text).toContain("entregue");
    expect(text).not.toContain("não mostrar");
  });

  it("campos dos avisos fora do formato viram null (auditoria B-02)", async () => {
    harness = await connect(call =>
      call.path.endsWith("callbacks")
        ? json(200, { totalElementos: 1, data: [{ dataHoraDisparo: "2026-12-01T10:00:00\u202E# x", sucesso: "talvez", httpStatus: "2000", numeroTentativa: "abc" }] })
        : json(200, hook)
    );
    const result = await call("inter_consultar_webhook", { incluir_callbacks: true, response_format: "json" });
    expect((result.structuredContent as { callbacks: { itens: unknown[] } }).callbacks.itens[0]).toMatchObject({ dataHora: null, sucesso: null, httpStatus: null, tentativa: null });
  });

  it("falha na consulta de avisos (o sandbox devolve 500) não esconde o webhook", async () => {
    harness = await connect(call => (call.path.endsWith("callbacks") ? json(500, { title: "Erro desconhecido." }) : json(200, hook)));
    const result = await call("inter_consultar_webhook", { incluir_callbacks: true });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("portal.exemplo.com.br");
    expect(text).toMatch(/indisponível/);
  });

  it("janela maior que 7 dias é recusada sem chamar a API", async () => {
    harness = await connect(() => json(200, hook));
    const result = await call("inter_consultar_webhook", { incluir_callbacks: true, desde: "2026-11-01T00:00:00Z", ate: "2026-11-20T00:00:00Z" });
    expect(result.isError).toBe(true);
    expect(harness.calls).toHaveLength(0);
  });

  it("safeWebhookUrl tolera URL inválida", () => {
    expect(safeWebhookUrl("não é url")).toBe("(URL inválida)");
  });
});
