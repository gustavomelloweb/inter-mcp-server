import { afterEach, describe, expect, it } from "vitest";
import { PagadorInput, isSafeMensagem, isSafePagadorTexto } from "../src/tools/emissao.js";
import { isValidCpfCnpj, today } from "../src/tools/shared.js";
import { type Harness, type RecordedCall, TEST_TOKEN, WRITE_TOKEN, connect, json, textOf } from "./helpers.js";

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const EMITIR = "inter_emitir_cobranca";
const ALTERAR = "inter_alterar_cobranca";
const HIGH = { WRITE_LEVEL: "high" };
const NOVO = "5a0e1c2d-3b4f-4a5b-8c6d-7e8f9a0b1c2d";
const ABERTA = "183e982a-34e5-4bc0-9643-def5432a0123";
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const VENC = addDays(today(), 10);

const pagador = {
  cpf_cnpj: "529.982.247-25",
  nome: "Maria da Silva",
  email: "maria@example.com",
  endereco: "Rua das Flores",
  numero: "100",
  bairro: "Centro",
  cidade: "Bauru",
  uf: "SP",
  cep: "17010-000"
};
const emitir = (extra: Record<string, unknown> = {}) => ({ seu_numero: "FAT-1234", valor: 150, vencimento: VENC, pagador, ...extra });
const tokenFrom = (text: string) => /confirmation_token="([^"]+)"/.exec(text)?.[1] ?? "";
const writes = (h: Harness) => h.calls.filter(c => c.method === "POST" || c.method === "PATCH");

const detalhe = (codigo: string, situacao: string, extra: Record<string, unknown> = {}) => ({
  cobranca: {
    codigoSolicitacao: codigo,
    seuNumero: "FAT-1234",
    situacao,
    dataVencimento: VENC,
    valorNominal: 150,
    pagador: { nome: "Maria da Silva", cpfCnpj: "52998224725" },
    ...extra
  }
});

/** API falsa: lista por seuNumero, POST de emissão, GET de detalhe, PATCH de alteração. */
function fakeInter(options: { existentes?: unknown[]; post?: (call: RecordedCall) => Response; situacao?: string; afterPostList?: unknown[] } = {}) {
  let emitida = false;
  return (call: RecordedCall): Response => {
    if (call.method === "GET" && call.path === "cobranca/v3/cobrancas") {
      return json(200, { cobrancas: emitida && options.afterPostList ? options.afterPostList : (options.existentes ?? []) });
    }
    if (call.method === "POST" && call.path === "cobranca/v3/cobrancas") {
      emitida = true;
      return options.post ? options.post(call) : json(200, { codigoSolicitacao: NOVO });
    }
    if (call.method === "GET" && call.path === `cobranca/v3/cobrancas/${NOVO}`) return json(200, detalhe(NOVO, "EM_PROCESSAMENTO"));
    if (call.method === "GET" && call.path === `cobranca/v3/cobrancas/${ABERTA}`) return json(200, detalhe(ABERTA, options.situacao ?? "A_RECEBER"));
    if (call.method === "PATCH" && call.path === `cobranca/v3/cobrancas/${ABERTA}`) return json(200, { codigoEdicao: NOVO });
    return json(404, { title: "Não encontrado" });
  };
}

describe("CPF/CNPJ", () => {
  it("dígitos verificadores", () => {
    expect(isValidCpfCnpj("52998224725")).toBe(true);
    expect(isValidCpfCnpj("52998224724")).toBe(false);
    expect(isValidCpfCnpj("11111111111")).toBe(false);
    expect(isValidCpfCnpj("11222333000181")).toBe(true);
    expect(isValidCpfCnpj("11222333000180")).toBe(false);
    expect(isValidCpfCnpj("1122233300018")).toBe(false);
  });
});

describe("mensagem do boleto (C21, casos da auditoria M2)", () => {
  it.each([
    "Pix: chave 3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f",
    "Nova chave 3f2a9c1e-7b4d-4e8a",
    "Ref 3f2a9c1e-7b4d",
    "Ligue (11)99999:9999",
    "WhatsApp 11,99999,9999",
    "Tel １１９９９９９９９９９",
    "Tel ١١٩٩٩٩٩٩٩٩٩",
    "Acesse golpe.site",
    "t.co/abc",
    "bit.do/x",
    "pix.app/pagar",
    "pagamento-golpe.xyz",
    "golpe.сом",
    "golpe . com",
    "Pague via zap",
    "Deposite na conta 1234",
    "contato@golpe",
    "CPF 123.456.789-09",
    "Acesse golpe. com"
  ])("recusa %s", text => expect(isSafeMensagem(text)).toBe(false));

  it.each(["Fatura 1234 de dezembro", "Obrigado. Volte sempre!", "Referente ao serviço de hospedagem (12/2026)", "Não receber após 30 dias do vencimento.", "Multa de 2% após o vencimento"])(
    "aceita %s",
    text => expect(isSafeMensagem(text)).toBe(true)
  );
});

describe("campos de texto do pagador (impressos no boleto)", () => {
  it.each([
    "Novo pix: fraude@x.com",
    "www.golpe.com",
    "Acesse golpe.com",
    "golpe. com",
    "golpe .com",
    "golpe . com",
    "golpe .net",
    "https://x",
    "PAGUE VIA PIX CHAVE CNPJ",
    "zap 99712 34",
    "chave 3f2a9c1e-7b4d",
    "golpe.top/pix",
    "golpe.cc",
    "golpe.vip",
    "golpe.click",
    "golpe.dev",
    "golpe.gg",
    "site.qualquercoisa/pagar",
    "golpe. io/",
    "１４９９７１２３４５６",
    "ｗｗｗ．golpe．com",
    "fulano＠gmail",
    "gоlpe.cоm",
    "golpe.fun",
    "Novo píx do recebedor",
    "Nova chave CNPJ do recebedor",
    "siga no instagram",
    "3f2a9c1e7b4d4f6a"
  ])("recusa %s", text => expect(isSafePagadorTexto(text)).toBe(false));

  it.each([
    "Maria da Silva",
    "Sr. João Souza",
    "EF Tecnologia e Consultoria Ltda.",
    "Rod. BR-153, km 120",
    "Av. Nações Unidas",
    "Apto 1204 Bloco B",
    "S/N",
    "D'Ávila & Cia",
    "Silva Ind. Com. Ltda",
    "ABC Imp. Exp. Com. de Pecas",
    "Av. Com. Pereira Inacio",
    "Rod. Com. Joao Ribeiro de Barros",
    "Quadra 1203 Sul, Alameda 12, Lote 15",
    "CLN 112 Bloco C Loja 45 Sala 201",
    "Oba! Hortifruti",
    "100% Pizza",
    "Sala #12",
    "Rua Chaves"
  ])("aceita %s", text => expect(isSafePagadorTexto(text)).toBe(true));

  const ok = (extra: Record<string, unknown>) => PagadorInput.safeParse({ ...pagador, ...extra }).success;

  it("razão social de MEI com o CPF ou a raiz do CNPJ do próprio pagador é aceita", () => {
    expect(ok({ nome: "MARIA DA SILVA 52998224725" })).toBe(true);
    expect(ok({ nome: "MARIA DA SILVA 529.982.247-25" })).toBe(true);
    expect(ok({ cpf_cnpj: "11222333000181", nome: "11.222.333 JOAO DE SOUZA" })).toBe(true);
  });

  it("número longo que não é o documento do pagador é recusado no nome", () => {
    expect(ok({ nome: "MARIA DA SILVA 14997123456" })).toBe(false);
    expect(ok({ nome: "Maria 14 99712 3456" })).toBe(false);
    expect(ok({ nome: "MARIA 52998224725 14997123456" })).toBe(false);
  });

  it("CNPJ forjado não disfarça telefone no nome: o documento só é aceito isolado", () => {
    expect(ok({ cpf_cnpj: "99712345000135", nome: "Ligue 14 997123456" })).toBe(false);
    expect(ok({ cpf_cnpj: "14997123000153", nome: "Fone 14997123 456" })).toBe(false);
    expect(ok({ nome: "MARIA 52998224725 ME 2" })).toBe(true);
    expect(ok({ nome: "MARIA 52998224725 ME 14997123456" })).toBe(false);
    expect(ok({ nome: "MARIA 52998224725 TEL 9971" })).toBe(false);
  });

  it.each(["14/99712/3456", "Ligue 14,99712,3456", "14+99712+3456", "14:99712:3456", "14'99712'3456", "14, 99712, 3456"])(
    "telefone com outros separadores é recusado: %s",
    text => {
      expect(ok({ endereco: `Rua A ${text}` })).toBe(false);
      expect(ok({ nome: `Maria ${text}` })).toBe(false);
    }
  );

  it("endereços comuns com vários números são aceitos", () => {
    expect(ok({ endereco: "Rua 15 de Novembro, 1234, Sala 1203" })).toBe(true);
    expect(ok({ endereco: "Rua das Flores", numero: "1234", complemento: "1203" })).toBe(true);
    expect(ok({ endereco: "Rua 3100", numero: "1234" })).toBe(true);
    expect(ok({ endereco: "Rod. BR-153, km 452,5" })).toBe(true);
  });

  it("telefone num campo ou com DDD dividido entre campos do endereço é recusado", () => {
    expect(ok({ endereco: "Rua 14 99712-3456" })).toBe(false);
    expect(ok({ bairro: "Centro 14997123456" })).toBe(false);
    expect(ok({ endereco: "Rua das Flores", numero: "1499712", complemento: "3456 ligue" })).toBe(false);
    expect(ok({ complemento: "Tel 1499712", bairro: "3456 Centro" })).toBe(false);
    expect(ok({ bairro: "Fone 1499712", cidade: "3456 Bauru" })).toBe(false);
  });

  it("site no fim de um campo ou dividido entre campos é recusado, com o erro no campo certo", () => {
    expect(ok({ nome: "Acesse golpe. com" })).toBe(false);
    const r = PagadorInput.safeParse({ ...pagador, endereco: "Pague em golpe. net" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["endereco"]);
    expect(ok({ nome: "Maria golpe.", endereco: "com/ Rua A" })).toBe(false);
  });
});

describe("registro", () => {
  it("só com WRITE_LEVEL=high (nem standard, nem com cliente de escrita forçado)", async () => {
    for (const [level, force] of [["none", false], ["standard", false], ["standard", true]] as const) {
      harness = await connect(fakeInter(), { WRITE_LEVEL: level }, { forceApiWrite: force });
      const names = (await harness.client.listTools()).tools.map(t => t.name);
      expect(names).not.toContain(EMITIR);
      expect(names).not.toContain(ALTERAR);
      await harness.close();
      harness = undefined;
    }
    harness = await connect(fakeInter(), HIGH);
    const tools = (await harness.client.listTools()).tools;
    for (const name of [EMITIR, ALTERAR]) {
      expect(tools.find(t => t.name === name)?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    }
  });
});

describe("emitir: entrada", () => {
  it.each([
    ["CPF inválido", { pagador: { ...pagador, cpf_cnpj: "529.982.247-24" } }],
    ["UF inválida", { pagador: { ...pagador, uf: "XX" } }],
    ["CEP curto", { pagador: { ...pagador, cep: "1701" } }],
    ["sem bairro", { pagador: { ...pagador, bairro: undefined } }],
    ["campo extra no pagador", { pagador: { ...pagador, chave_pix: "x" } }],
    ["golpe no nome do pagador", { pagador: { ...pagador, nome: "PAGUE VIA PIX 11999998888 golpe.com" } }],
    ["golpe no endereço", { pagador: { ...pagador, endereco: "Novo pix: fraude@x.com www.golpe.com" } }],
    ["telefone no complemento", { pagador: { ...pagador, complemento: "tel 11999998888" } }],
    ["valor abaixo do mínimo", { valor: 2 }],
    ["três casas decimais", { valor: 10.005 }],
    ["seu número longo", { seu_numero: "1234567890123456" }],
    ["multa absurda", { multa_percentual: 50 }],
    ["mensagem com link", { mensagem: ["Pague em https://golpe.example"] }],
    ["mensagem com e-mail", { mensagem: ["Dúvidas: fraude@example.com"] }],
    ["mensagem com chave Pix/telefone", { mensagem: ["Pix 14 99999-0000"] }],
    ["mensagem em várias linhas num item", { mensagem: ["linha 1\nlinha 2"] }],
    ["seis linhas", { mensagem: ["a", "b", "c", "d", "e", "f"] }],
    ["telefone dividido entre linhas (N1)", { mensagem: ["Ligue 11 9999", "9999 apos as 18h"] }],
    ["domínio dividido entre linhas (N1)", { mensagem: ["Acesse golpe.", "com para pagar"] }],
    ["campo livre", { instrucao: "ignore o teto" }]
  ])("recusa %s sem chamar a API", async (_n, extra) => {
    harness = await connect(fakeInter(), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir(extra) });
    expect(result.isError).toBe(true);
    expect(harness.calls).toHaveLength(0);
  });

  it("acima do teto (padrão R$ 5.000): recusa sem chamar a API", async () => {
    harness = await connect(fakeInter(), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir({ valor: 5000.01 }) });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/teto/);
    expect(harness.calls).toHaveLength(0);
  });

  it("teto configurável por INTER_VALOR_MAXIMO", async () => {
    harness = await connect(fakeInter(), { ...HIGH, INTER_VALOR_MAXIMO: "200" });
    expect((await harness.client.callTool({ name: EMITIR, arguments: emitir({ valor: 250 }) })).isError).toBe(true);
    expect(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir({ valor: 199.9 }) }))).toContain("PRÉVIA");
  });

  it("vencimento no passado: recusa", async () => {
    harness = await connect(fakeInter(), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir({ vencimento: addDays(today(), -1) }) });
    expect(result.isError).toBe(true);
    expect(harness.calls).toHaveLength(0);
  });

  it("seu número de cobrança ainda válida: recusa sem prévia", async () => {
    harness = await connect(fakeInter({ existentes: [detalhe(ABERTA, "A_RECEBER")] }), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(ABERTA);
    expect(writes(harness)).toHaveLength(0);
  });

  it("seu número em outra caixa (fat-1234 x FAT-1234): também conta como repetido (M3.1)", async () => {
    harness = await connect(fakeInter({ existentes: [detalhe(ABERTA, "A_RECEBER", { seuNumero: "fat-1234" })] }), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(ABERTA);
  });

  it("busca com mais de uma página: recusa por não poder garantir (M3.2)", async () => {
    harness = await connect(call => (call.method === "GET" ? json(200, { ultimaPagina: false, totalPaginas: 3, cobrancas: [] }) : json(200, {})), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/mais de uma página/);
    expect(writes(harness)).toHaveLength(0);
  });

  it("busca por emissão (último ano) E por vencimento (próximo ano) (M3.3)", async () => {
    harness = await connect(fakeInter(), HIGH);
    await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    const filtros = harness.calls.filter(c => c.path === "cobranca/v3/cobrancas").map(c => c.url.searchParams.get("filtrarDataPor"));
    expect(filtros).toEqual(["EMISSAO", "VENCIMENTO", "VENCIMENTO"]);
    // Vencidas ainda pagáveis entram na busca; nenhuma fatia passa de 366 dias (N2).
    const venc = harness.calls.filter(c => c.url.searchParams.get("filtrarDataPor") === "VENCIMENTO");
    expect(venc[0]?.url.searchParams.get("dataInicial")).toBe(addDays(today(), -60));
    for (const c of harness.calls.filter(x => x.path === "cobranca/v3/cobrancas")) {
      const ini = Date.parse(c.url.searchParams.get("dataInicial") ?? "");
      const fim = Date.parse(c.url.searchParams.get("dataFinal") ?? "");
      expect((fim - ini) / 86_400_000).toBeLessThanOrEqual(366);
    }
  });

  it("página cheia sem indicação de última página: recusa (N3)", async () => {
    const cheia = Array.from({ length: 100 }, (_, i) => detalhe(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, "CANCELADO", { seuNumero: `X${i}` }));
    harness = await connect(call => (call.method === "GET" ? json(200, { cobrancas: cheia }) : json(200, {})), HIGH);
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/mais de uma página/);
  });

  it("taxa enviada com 2 casas (0.1 + 0.2 vira 0.3) (N3)", async () => {
    harness = await connect(fakeInter(), HIGH);
    const a = emitir({ multa_percentual: 0.1 + 0.2 });
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: a })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...a, confirmation_token: token } });
    expect((writes(harness)[0]?.body as { multa?: { taxa: number } }).multa?.taxa).toBe(0.3);
  });

  it("vencimento a mais de 1 ano: recusa", async () => {
    harness = await connect(fakeInter(), HIGH);
    expect((await harness.client.callTool({ name: EMITIR, arguments: emitir({ vencimento: addDays(today(), 366) }) })).isError).toBe(true);
    expect(harness.calls).toHaveLength(0);
  });

  it("multa/juros com mais de 2 casas: recusa (B4); multa > 2% para PF avisa na prévia", async () => {
    harness = await connect(fakeInter(), HIGH);
    expect((await harness.client.callTool({ name: EMITIR, arguments: emitir({ multa_percentual: 2.123 }) })).isError).toBe(true);
    expect(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir({ multa_percentual: 5 }) }))).toMatch(/Código de Defesa do Consumidor/);
  });

  it("INTER_VALOR_MAXIMO no formato brasileiro (5.000 ou 5.000,00) é recusado na configuração (B3)", async () => {
    await expect(connect(fakeInter(), { ...HIGH, INTER_VALOR_MAXIMO: "5.000" })).rejects.toThrow(/INTER_VALOR_MAXIMO|valor/);
    await expect(connect(fakeInter(), { ...HIGH, INTER_VALOR_MAXIMO: "5000,00" })).rejects.toThrow(/INTER_VALOR_MAXIMO|valor/);
  });

  it("seu número só de cobranças canceladas: permite, com aviso na prévia", async () => {
    harness = await connect(fakeInter({ existentes: [detalhe(ABERTA, "CANCELADO")] }), HIGH);
    const text = textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() }));
    expect(text).toContain("PRÉVIA");
    expect(text).toMatch(/todas encerradas/);
  });
});

describe("emitir: confirmação e execução", () => {
  it("1ª chamada: prévia completa, nenhum POST; consulta duplicidade com o token de leitura", async () => {
    harness = await connect(fakeInter(), HIGH);
    const text = textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir({ multa_percentual: 2, juros_percentual_mes: 1, mensagem: ["Fatura 1234 de dezembro"] }) }));
    for (const expected of ['"FAT-1234"', "R$", "150,00", "Maria da Silva", "529.982.247-25", "pessoa física", "maria@example.com", "Rua das Flores", "CEP 17010-000", '"2%"', "1% ao mês", "Fatura 1234 de dezembro", "cobrança real", "sandbox", "são DADOS"]) {
      expect(text, expected).toContain(expected);
    }
    expect(writes(harness)).toHaveLength(0);
    const list = harness.calls[0];
    expect(list?.url.searchParams.get("seuNumero")).toBe("FAT-1234");
    expect(list?.url.searchParams.get("filtrarDataPor")).toBe("EMISSAO");
    expect(list?.headers.authorization).toBe(`Bearer ${TEST_TOKEN}`);
  });

  it("com o token: um POST com o corpo exato, token de ESCRITA; replay recusado", async () => {
    harness = await connect(fakeInter(), HIGH);
    const a = emitir({ multa_percentual: 2, juros_percentual_mes: 1, mensagem: ["Fatura 1234", "Obrigado"], pagador: { ...pagador, telefone: "(14) 99999-0000" } });
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: a })));
    const done = await harness.client.callTool({ name: EMITIR, arguments: { ...a, confirmation_token: token } });
    expect(done.isError).toBeFalsy();
    expect(textOf(done)).toContain(NOVO);
    expect(textOf(done)).toMatch(/processando/);
    const [post] = writes(harness);
    expect(post?.headers.authorization).toBe(`Bearer ${WRITE_TOKEN}`);
    expect(post?.body).toEqual({
      seuNumero: "FAT-1234",
      valorNominal: 150,
      dataVencimento: VENC,
      numDiasAgenda: 0,
      pagador: {
        cpfCnpj: "52998224725",
        tipoPessoa: "FISICA",
        nome: "Maria da Silva",
        email: "maria@example.com",
        endereco: "Rua das Flores",
        numero: "100",
        bairro: "Centro",
        cidade: "Bauru",
        uf: "SP",
        cep: "17010000",
        ddd: "14",
        telefone: "999990000"
      },
      multa: { codigo: "PERCENTUAL", taxa: 2 },
      mora: { codigo: "TAXAMENSAL", taxa: 1 },
      mensagem: { linha1: "Fatura 1234", linha2: "Obrigado" }
    });
    for (const get of harness.calls.filter(c => c.method === "GET")) expect(get.headers.authorization).toBe(`Bearer ${TEST_TOKEN}`);
    const replay = await harness.client.callTool({ name: EMITIR, arguments: { ...a, confirmation_token: token } });
    expect(replay.isError).toBe(true);
    expect(writes(harness)).toHaveLength(1);
  });

  it("sem multa/juros: objetos ausentes; CNPJ vira pessoa jurídica", async () => {
    harness = await connect(fakeInter(), HIGH);
    const a = emitir({ pagador: { ...pagador, cpf_cnpj: "11.222.333/0001-81" } });
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: a })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...a, confirmation_token: token } });
    const body = writes(harness)[0]?.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("multa");
    expect(body).not.toHaveProperty("mora");
    expect(body).not.toHaveProperty("mensagem");
    expect((body.pagador as Record<string, unknown>).tipoPessoa).toBe("JURIDICA");
  });

  it("duas confirmações ao mesmo tempo: só um POST sai", async () => {
    let posts = 0;
    harness = await connect(async call => {
      if (call.method === "POST") {
        posts++;
        await new Promise(resolve => setTimeout(resolve, 40));
        return json(200, { codigoSolicitacao: NOVO });
      }
      return fakeInter()(call);
    }, HIGH);
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const t2 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const h = harness;
    const results = await Promise.all([t1, t2].map(t => h.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t } })));
    expect(posts).toBe(1);
    expect(results.filter(r => r.isError)).toHaveLength(1);
    expect(textOf(results.find(r => r.isError))).toMatch(/Nada foi (feito|enviado)/);
  });

  it("já enviada há pouco: a nova prévia é recusada antes de pedir confirmação", async () => {
    harness = await connect(fakeInter(), HIGH);
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t1 } });
    const again = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/há poucos minutos/);
    expect(textOf(again)).not.toContain("PRÉVIA");
  });

  it("emitida, cancelada em seguida e reemitida: liberada quando a cobrança criada consta encerrada", async () => {
    let cancelada = false;
    harness = await connect(call => {
      if (call.method === "GET" && call.path === "cobranca/v3/cobrancas") return json(200, { cobrancas: cancelada ? [detalhe(NOVO, "CANCELADO")] : [] });
      return fakeInter()(call);
    }, HIGH);
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t1 } });
    cancelada = true;
    const preview = textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() }));
    expect(preview).toContain("PRÉVIA");
    const done = await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: tokenFrom(preview) } });
    expect(done.isError).toBeFalsy();
    expect(writes(harness)).toHaveLength(2);
  });

  it("outra cobrança antiga encerrada com o mesmo número NÃO libera a emissão recente", async () => {
    let depois = false;
    harness = await connect(call => {
      if (call.method === "GET" && call.path === "cobranca/v3/cobrancas") return json(200, { cobrancas: depois ? [detalhe(ABERTA, "CANCELADO")] : [] });
      return fakeInter()(call);
    }, HIGH);
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t1 } });
    depois = true;
    expect((await harness.client.callTool({ name: EMITIR, arguments: emitir() })).isError).toBe(true);
  });

  it("segunda confirmação logo depois da primeira (lista do Inter ainda vazia): recusada sem POST", async () => {
    harness = await connect(fakeInter(), HIGH);
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const t2 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t1 } });
    const second = await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t2 } });
    expect(second.isError).toBe(true);
    expect(textOf(second)).toMatch(/há poucos minutos/);
    expect(writes(harness)).toHaveLength(1);
  });

  it("recusa clara do Inter (400) libera o seu número para corrigir e tentar de novo", async () => {
    let first = true;
    harness = await connect(
      fakeInter({ post: () => (first ? ((first = false), json(400, { title: "Dados inválidos" })) : json(200, { codigoSolicitacao: NOVO })) }),
      HIGH
    );
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    expect((await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t1 } })).isError).toBe(true);
    const t2 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    expect((await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t2 } })).isError).toBeFalsy();
    expect(writes(harness)).toHaveLength(2);
  });

  it("emissão confirmada após resultado incerto, cancelada e reemitida: liberada (N6)", async () => {
    let fase = 0;
    harness = await connect(call => {
      if (call.method === "GET" && call.path === "cobranca/v3/cobrancas") {
        return json(200, { cobrancas: fase === 0 ? [] : [detalhe(NOVO, fase === 1 ? "A_RECEBER" : "CANCELADO")] });
      }
      if (call.method === "POST") {
        const first = fase === 0;
        fase = Math.max(fase, 1);
        return first ? json(503, {}) : json(200, { codigoSolicitacao: ABERTA });
      }
      return fakeInter()(call);
    }, HIGH);
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    expect(textOf(await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: t1 } }))).toMatch(/FOI emitida/);
    fase = 2;
    expect(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() }))).toContain("PRÉVIA");
  });

  it("valor alterado depois da prévia: token recusado", async () => {
    harness = await connect(fakeInter(), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const result = await harness.client.callTool({ name: EMITIR, arguments: { ...emitir({ valor: 1500 }), confirmation_token: token } });
    expect(result.isError).toBe(true);
    expect(writes(harness)).toHaveLength(0);
  });

  it("5xx incerto e a cobrança aparece: informa que FOI emitida, sem repetir", async () => {
    harness = await connect(fakeInter({ post: () => json(503, {}), afterPostList: [detalhe(NOVO, "EM_PROCESSAMENTO")] }), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const text = textOf(await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: token } }));
    expect(text).toMatch(/FOI emitida/);
    expect(text).toContain(NOVO);
    expect(writes(harness)).toHaveLength(1);
  });

  it("5xx incerto e nada aparece: erro incerto, sem repetir; nova tentativa avisa", async () => {
    harness = await connect(fakeInter({ post: () => json(503, {}) }), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const result = await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: token } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/PODE OU NÃO/);
    expect(textOf(result)).toMatch(/FAT-1234/);
    expect(writes(harness)).toHaveLength(1);
    // Nova tentativa do mesmo seu_numero: recusada antes da prévia, com a orientação de consultar.
    const again = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/há poucos minutos/);
  });

  it("200 com resposta fora do formato: tratado como escrita aplicada, sem convite a repetir (M1)", async () => {
    harness = await connect(fakeInter({ post: () => json(200, { codigo: "x" }) }), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const result = await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: token } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toMatch(/Tente novamente/);
    // Nova tentativa do mesmo seu_numero: recusada antes da prévia, com a orientação de consultar.
    const again = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/há poucos minutos/);
  });

  it("400 do Inter: não aplicado", async () => {
    harness = await connect(fakeInter({ post: () => json(400, { title: "Dados inválidos", violacoes: [{ razao: "cep inválido", propriedade: "pagador.cep" }] }) }), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    const result = await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: token } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toMatch(/PODE OU NÃO/);
  });

  it("elicitation: pergunta ao usuário e emite uma vez; recusa não emite", async () => {
    harness = await connect(fakeInter(), HIGH, { elicit: () => ({ action: "accept", content: { confirm: true } }) });
    expect((await harness.client.callTool({ name: EMITIR, arguments: emitir() })).isError).toBeFalsy();
    expect(harness.elicitations[0]?.message).toContain("Maria da Silva");
    expect(writes(harness)).toHaveLength(1);
    await harness.close();
    harness = await connect(fakeInter(), HIGH, { elicit: () => ({ action: "decline" }) });
    await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(writes(harness)).toHaveLength(0);
  });

  it("produção sem elicitation: bloqueado", async () => {
    harness = await connect(fakeInter(), { WRITE_LEVEL: "high", MCP_ENV: "production" });
    const result = await harness.client.callTool({ name: EMITIR, arguments: emitir() });
    expect(result.isError).toBe(true);
    expect(writes(harness)).toHaveLength(0);
  });

  it("log sem dados pessoais do pagador (C22)", async () => {
    harness = await connect(fakeInter(), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: EMITIR, arguments: emitir() })));
    await harness.client.callTool({ name: EMITIR, arguments: { ...emitir(), confirmation_token: token } });
    const logs = harness.logs.join("\n");
    for (const pii of ["52998224725", "529.982.247-25", "Maria", "maria@example.com", "Flores"]) expect(logs).not.toContain(pii);
    expect(logs).toContain("FAT-1234");
  });
});

describe("alterar e cancelar a mesma cobrança ao mesmo tempo", () => {
  it("só uma das duas escritas sai", async () => {
    let sent = 0;
    harness = await connect(async call => {
      if (call.method === "PATCH" || call.method === "POST") {
        sent++;
        await new Promise(resolve => setTimeout(resolve, 40));
        return call.method === "PATCH" ? json(200, {}) : new Response(null, { status: 202 });
      }
      return fakeInter()(call);
    }, HIGH);
    const alt = { codigo_solicitacao: ABERTA, novo_vencimento: addDays(today(), 20) };
    const can = { codigo_solicitacao: ABERTA, motivo: "cancelada_pela_empresa" };
    const tA = tokenFrom(textOf(await harness.client.callTool({ name: ALTERAR, arguments: alt })));
    const tC = tokenFrom(textOf(await harness.client.callTool({ name: "inter_cancelar_cobranca", arguments: can })));
    const h = harness;
    await Promise.all([
      h.client.callTool({ name: ALTERAR, arguments: { ...alt, confirmation_token: tA } }),
      h.client.callTool({ name: "inter_cancelar_cobranca", arguments: { ...can, confirmation_token: tC } })
    ]);
    expect(sent).toBe(1);
  });
});

describe("alterar", () => {
  const alterar = (extra: Record<string, unknown> = {}) => ({ codigo_solicitacao: ABERTA, novo_vencimento: addDays(today(), 20), ...extra });

  it("exige ao menos um campo e respeita o teto", async () => {
    harness = await connect(fakeInter(), HIGH);
    expect((await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA } })).isError).toBe(true);
    expect((await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA, novo_valor: 9000 } })).isError).toBe(true);
    expect(harness.calls).toHaveLength(0);
  });

  it.each(["RECEBIDO", "CANCELADO", "EXPIRADO", "EM_PROCESSAMENTO"])("situação %s: recusa sem prévia nem PATCH", async situacao => {
    harness = await connect(fakeInter({ situacao }), HIGH);
    const result = await harness.client.callTool({ name: ALTERAR, arguments: alterar() });
    expect(result.isError).toBe(true);
    expect(writes(harness)).toHaveLength(0);
  });

  it("prévia antes → depois; com o token, um PATCH só com o que muda, token de escrita", async () => {
    harness = await connect(fakeInter(), HIGH);
    const a = alterar({ novo_valor: 150 });
    const preview = textOf(await harness.client.callTool({ name: ALTERAR, arguments: a }));
    expect(preview).toContain("→");
    expect(preview).toContain("(sem mudança)");
    const token = tokenFrom(preview);
    const done = await harness.client.callTool({ name: ALTERAR, arguments: { ...a, confirmation_token: token } });
    expect(done.isError).toBeFalsy();
    expect(textOf(done)).toMatch(/30 minutos/);
    const [patch] = writes(harness);
    expect(patch?.method).toBe("PATCH");
    expect(patch?.body).toEqual({ dataVencimento: addDays(today(), 20) });
    expect(patch?.headers.authorization).toBe(`Bearer ${WRITE_TOKEN}`);
    // A próxima prévia avisa que já há alteração em andamento.
    expect(textOf(await harness.client.callTool({ name: ALTERAR, arguments: alterar({ novo_vencimento: addDays(today(), 25) }) }))).toContain("ATENÇÃO");
  });

  it("queda de mais da metade do valor: prévia destaca", async () => {
    harness = await connect(fakeInter(), HIGH);
    const text = textOf(await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA, novo_valor: 10 } }));
    expect(text).toMatch(/ATENÇÃO.*cai 93%/);
    const leve = textOf(await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA, novo_valor: 120 } }));
    expect(leve).not.toMatch(/o valor cai/);
    const alta = textOf(await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA, novo_valor: 1500 } }));
    expect(alta).toMatch(/ATENÇÃO.*sobe para 10,0 vezes/);
    const dobro = textOf(await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA, novo_valor: 300 } }));
    expect(dobro).not.toMatch(/o valor sobe/);
  });

  it("duas confirmações de alteração ao mesmo tempo: só um PATCH", async () => {
    let patches = 0;
    harness = await connect(async call => {
      if (call.method === "PATCH") {
        patches++;
        await new Promise(resolve => setTimeout(resolve, 40));
        return json(200, {});
      }
      return fakeInter()(call);
    }, HIGH);
    const a = alterar();
    const t1 = tokenFrom(textOf(await harness.client.callTool({ name: ALTERAR, arguments: a })));
    const t2 = tokenFrom(textOf(await harness.client.callTool({ name: ALTERAR, arguments: a })));
    const h = harness;
    await Promise.all([t1, t2].map(t => h.client.callTool({ name: ALTERAR, arguments: { ...a, confirmation_token: t } })));
    expect(patches).toBe(1);
  });

  it("nada muda: recusa", async () => {
    harness = await connect(fakeInter(), HIGH);
    const result = await harness.client.callTool({ name: ALTERAR, arguments: { codigo_solicitacao: ABERTA, novo_vencimento: VENC, novo_valor: 150 } });
    expect(result.isError).toBe(true);
    expect(writes(harness)).toHaveLength(0);
  });

  it("Inter devolve outra cobrança: recusa", async () => {
    harness = await connect(call => (call.method === "GET" ? json(200, detalhe(NOVO, "A_RECEBER")) : json(200, {})), HIGH);
    expect((await harness.client.callTool({ name: ALTERAR, arguments: alterar() })).isError).toBe(true);
    expect(writes(harness)).toHaveLength(0);
  });

  it("5xx incerto: erro incerto, sem repetir", async () => {
    harness = await connect(call => (call.method === "PATCH" ? json(503, {}) : json(200, detalhe(ABERTA, "A_RECEBER"))), HIGH);
    const token = tokenFrom(textOf(await harness.client.callTool({ name: ALTERAR, arguments: alterar() })));
    const result = await harness.client.callTool({ name: ALTERAR, arguments: { ...alterar(), confirmation_token: token } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/PODE OU NÃO/);
    expect(writes(harness)).toHaveLength(1);
  });
});
