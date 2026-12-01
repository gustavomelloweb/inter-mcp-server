import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "../src/http-client.js";
import {
  CredentialError,
  createCredentialStore,
  createMtlsFetch,
  createTokenProvider,
  excessiveScopes,
  loadCredentials
} from "../src/inter-auth.js";
import { createInterAuth } from "../src/inter-clients.js";
import { TEST_CLIENT_ID, TEST_KEY, fakeFetch, json, silentLogger } from "./helpers.js";

/** Gera um par certificado/chave autoassinado de teste (nunca uma credencial real). */
function makePair(dir: string, name: string, days = 30): { cert: string; key: string } {
  const cert = join(dir, `${name}.crt`);
  const key = join(dir, `${name}.key`);
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", String(days), "-subj", "/CN=inter-mcp-teste", "-keyout", key, "-out", cert],
    { stdio: "ignore" }
  );
  chmodSync(key, 0o600);
  return { cert, key };
}

let dir: string;
let good: { cert: string; key: string };
let other: { cert: string; key: string };

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "inter-mcp-auth-"));
  good = makePair(dir, "good");
  other = makePair(dir, "other");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("loadCredentials (controle C4)", () => {
  it("aceita um par válido e informa a validade, sem avisos", () => {
    const loaded = loadCredentials({ certPath: good.cert, keyPath: good.key });
    expect(loaded.info.daysLeft).toBeGreaterThanOrEqual(28);
    expect(loaded.info.warnings).toEqual([]);
  });

  it("recusa certificado e chave de integrações diferentes", () => {
    expect(() => loadCredentials({ certPath: good.cert, keyPath: other.key })).toThrow(/não formam um par/);
  });

  it("recusa certificado vencido, com a data e sem caminho completo", () => {
    const future = Date.now() + 400 * 86_400_000;
    try {
      loadCredentials({ certPath: good.cert, keyPath: good.key }, future);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CredentialError);
      expect((error as Error).message).toMatch(/venceu em \d{4}-\d{2}-\d{2}/);
      expect((error as Error).message).not.toContain(dir);
    }
  });

  it("avisa quando faltam 15 dias ou menos", () => {
    const soon = Date.now() + 20 * 86_400_000;
    const loaded = loadCredentials({ certPath: good.cert, keyPath: good.key }, soon);
    expect(loaded.info.warnings.join(" ")).toMatch(/vence em/);
  });

  it("arquivo ausente: mensagem cita só o nome do arquivo, nunca a pasta", () => {
    const missing = join(dir, "sub", "nao-existe.key");
    try {
      loadCredentials({ certPath: good.cert, keyPath: missing });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain("nao-existe.key");
      expect((error as Error).message).not.toContain(dir);
    }
  });

  it("arquivo que não é PEM é recusado", () => {
    const bogus = join(dir, "bogus.crt");
    writeFileSync(bogus, "isso não é um certificado");
    expect(() => loadCredentials({ certPath: bogus, keyPath: good.key })).toThrow(/não é um certificado PEM/);
  });

  it.skipIf(process.platform === "win32")("avisa se a chave pode ser lida por outros usuários", () => {
    const open = makePair(dir, "open");
    chmodSync(open.key, 0o644);
    const loaded = loadCredentials({ certPath: open.cert, keyPath: open.key });
    expect(loaded.info.warnings.join(" ")).toMatch(/chmod 600/);
  });

  it("avisa se certificado ou chave estão em pasta sincronizada (OneDrive, iCloud, Dropbox, Google Drive)", () => {
    const synced = join(dir, "OneDrive-Pessoal");
    mkdirSync(synced);
    const pair = makePair(synced, "sync");
    const loaded = loadCredentials({ certPath: pair.cert, keyPath: pair.key });
    expect(loaded.info.warnings.join(" ")).toMatch(/pasta sincronizada/);
  });
});

describe("createCredentialStore", () => {
  it("guarda após validar e tenta de novo depois de um erro (o usuário corrige sem reiniciar)", () => {
    let calls = 0;
    const store = createCredentialStore({ certPath: "a", keyPath: "b" }, () => {
      calls++;
      if (calls === 1) throw new CredentialError("faltando");
      return { cert: "c", key: "k", info: { validFrom: new Date(0), validTo: new Date(Date.now() + 86_400_000), daysLeft: 1, warnings: [] } };
    });
    expect(() => store.get()).toThrow("faltando");
    store.get();
    store.get();
    expect(calls).toBe(2);
  });
});

describe("createMtlsFetch", () => {
  it("erro de certificado vira erro 'não aplicado', sem tocar a rede", async () => {
    const mtls = createMtlsFetch({
      get: () => {
        throw new CredentialError("Certificado (.crt) não encontrado (x.crt).");
      }
    });
    const error = await mtls("https://cdpj-sandbox.partners.uatinter.co/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).outcome).toBe("not_applied");
    expect((error as ApiError).message).toContain("x.crt");
  });
});

const config = { clientId: TEST_CLIENT_ID, apiKey: TEST_KEY, mcpEnv: "sandbox" as const, timeoutMs: 30_000 };
const tokenBody = (token = "tok-abc-0123456789", expires = 3600, scope = "extrato.read boleto-cobranca.read") => ({
  access_token: token,
  token_type: "Bearer",
  expires_in: expires,
  scope
});

describe("createTokenProvider (controles C1, C3, C7)", () => {
  it("pede o token com client credentials e SÓ os escopos de leitura", async () => {
    const { fetch, calls } = fakeFetch(() => json(200, tokenBody()));
    const auth = createTokenProvider({ config, scopes: ["extrato.read", "boleto-cobranca.read"], fetch, logger: silentLogger() });
    await auth.getToken();
    const call = calls[0];
    expect(call?.method).toBe("POST");
    expect(call?.url.pathname).toBe("/oauth/v2/token");
    expect(call?.url.origin).toBe("https://cdpj-sandbox.partners.uatinter.co");
  });

  it("corpo do token: form-urlencoded com escopos de leitura e nenhum escopo de escrita", async () => {
    const bodies: string[] = [];
    const fetchImpl = (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      bodies.push(typeof init?.body === "string" ? init.body : "");
      expect(new Headers(init?.headers).get("content-type")).toBe("application/x-www-form-urlencoded");
      expect(init?.redirect).toBe("error");
      return Promise.resolve(json(200, tokenBody()));
    };
    const auth = createTokenProvider({ config, scopes: ["extrato.read", "boleto-cobranca.read"], fetch: fetchImpl, logger: silentLogger() });
    await auth.getToken();
    const params = new URLSearchParams(bodies[0]);
    expect(params.get("grant_type")).toBe("client_credentials");
    expect(params.get("client_id")).toBe(TEST_CLIENT_ID);
    expect(params.get("scope")).toBe("extrato.read boleto-cobranca.read");
    expect(params.get("scope")).not.toMatch(/write/);
  });

  it("reaproveita o token em cache (cota de 5 tokens/min)", async () => {
    const { fetch, calls } = fakeFetch(() => json(200, tokenBody()));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    for (let i = 0; i < 5; i++) await auth.getToken();
    expect(calls).toHaveLength(1);
  });

  it("10 chamadas simultâneas geram UM pedido de token", async () => {
    const { fetch, calls } = fakeFetch(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
      return json(200, tokenBody());
    });
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    const tokens = await Promise.all(Array.from({ length: 10 }, () => auth.getToken()));
    expect(new Set(tokens).size).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("renova antes de vencer (5 min de folga) e depois de invalidate()", async () => {
    let clock = 0;
    let n = 0;
    const { fetch, calls } = fakeFetch(() => json(200, tokenBody(`tok-${++n}-0123456789`)));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger(), now: () => clock });
    expect(await auth.getToken()).toBe("tok-1-0123456789");
    clock = 54 * 60 * 1000;
    expect(await auth.getToken()).toBe("tok-1-0123456789");
    clock = 56 * 60 * 1000;
    expect(await auth.getToken()).toBe("tok-2-0123456789");
    clock += 61_000;
    auth.invalidate();
    expect(await auth.getToken()).toBe("tok-3-0123456789");
    expect(calls).toHaveLength(3);
  });

  it("429 no token: mensagem clara de aguardar 1 minuto, sem novas tentativas", async () => {
    const { fetch, calls } = fakeFetch(() => json(429, {}));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    const error = (await auth.getToken().catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(429);
    expect(error.retryable).toBe(false);
    expect(error.message).toMatch(/Aguarde 1 minuto/);
    expect(calls).toHaveLength(1);
  });

  it.each([400, 401, 403])("HTTP %i no token: credenciais recusadas, sem ecoar o corpo nem segredos", async status => {
    const { fetch } = fakeFetch(() => json(status, { detail: `client_secret ${TEST_KEY} inválido` }));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    const error = (await auth.getToken().catch((e: unknown) => e)) as ApiError;
    expect(error.message).toMatch(/recusou as credenciais/);
    expect(error.message).not.toContain(TEST_KEY);
    expect(error.message).not.toContain(TEST_CLIENT_ID);
  });

  it("falha de rede ou TLS: mensagem orienta a conferir certificado, sem detalhes internos", async () => {
    const auth = createTokenProvider({
      config,
      scopes: ["extrato.read"],
      fetch: () => Promise.reject(new TypeError(`fetch failed ${TEST_KEY}`)),
      logger: silentLogger()
    });
    const error = (await auth.getToken().catch((e: unknown) => e)) as ApiError;
    expect(error.message).toMatch(/certificado mTLS/);
    expect(error.message).not.toContain(TEST_KEY);
  });

  it("depois de uma falha, a próxima chamada tenta de novo (sem ficar presa num erro antigo)", async () => {
    let n = 0;
    const { fetch } = fakeFetch(() => (++n === 1 ? json(503, {}) : json(200, tokenBody())));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    await expect(auth.getToken()).rejects.toBeInstanceOf(ApiError);
    await expect(auth.getToken()).resolves.toBe("tok-abc-0123456789");
  });

  it("resposta sem access_token é recusada", async () => {
    const { fetch } = fakeFetch(() => json(200, { token_type: "Bearer" }));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    await expect(auth.getToken()).rejects.toThrow(/formato inesperado/);
  });

  it("guarda os escopos concedidos e expõe o token só para redação", async () => {
    const { fetch } = fakeFetch(() => json(200, tokenBody("tok-xyz-0123456789", 3600, "extrato.read boleto-cobranca.read pagamento-pix.write")));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    expect(auth.grantedScopes()).toBeUndefined();
    await auth.getToken();
    expect(auth.grantedScopes()).toEqual(["extrato.read", "boleto-cobranca.read", "pagamento-pix.write"]);
    expect(auth.activeSecrets()).toEqual(["tok-xyz-0123456789"]);
    auth.invalidate();
    expect(auth.activeSecrets()).toEqual([]);
  });

  it("o log do pedido de token não contém segredos", async () => {
    const lines: string[] = [];
    const { fetch } = fakeFetch(() => json(200, tokenBody()));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger(lines) });
    await auth.getToken();
    const all = lines.join("\n");
    expect(all).not.toContain(TEST_KEY);
    expect(all).not.toContain("tok-abc-0123456789");
  });
});

describe("cota de token entre chamadas (auditoria M-01)", () => {
  it("depois de 429 no token, as próximas chamadas não saem para a rede por 1 minuto", async () => {
    let clock = 0;
    const { fetch, calls } = fakeFetch(() => json(429, {}));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger(), now: () => clock });
    for (let i = 0; i < 10; i++) await auth.getToken().catch(() => undefined);
    expect(calls).toHaveLength(1);
    const error = (await auth.getToken().catch((e: unknown) => e)) as ApiError;
    expect(error.message).toMatch(/pausa local/);
    clock = 61_000;
    await auth.getToken().catch(() => undefined);
    expect(calls).toHaveLength(2);
  });

  it("credencial recusada (400) também pausa: 10 chamadas = 1 pedido", async () => {
    const { fetch, calls } = fakeFetch(() => json(400, {}));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger() });
    for (let i = 0; i < 10; i++) await auth.getToken().catch(() => undefined);
    expect(calls).toHaveLength(1);
  });

  it("limite local de 4 pedidos de token por minuto, mesmo com falhas de rede", async () => {
    let clock = 0;
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch: () => Promise.reject(new TypeError("rede")), logger: silentLogger(), now: () => clock });
    let attempts = 0;
    const counting = createTokenProvider({
      config,
      scopes: ["extrato.read"],
      fetch: () => {
        attempts++;
        return Promise.reject(new TypeError("rede"));
      },
      logger: silentLogger(),
      now: () => clock
    });
    for (let i = 0; i < 10; i++) await counting.getToken().catch(() => undefined);
    expect(attempts).toBe(4);
    const error = (await counting.getToken().catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(429);
    clock = 60_000;
    await counting.getToken().catch(() => undefined);
    expect(attempts).toBe(5);
    void auth;
  });

  it("401 com token recém-emitido não renova de novo (evita gastar a cota)", async () => {
    let clock = 0;
    const { fetch, calls } = fakeFetch(() => json(200, tokenBody()));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger(), now: () => clock });
    await auth.getToken();
    clock = 5_000;
    auth.invalidate();
    await expect(auth.getToken()).rejects.toThrow(/recém-emitido/);
    expect(calls).toHaveLength(1);
    clock = 61_000;
    await auth.getToken();
    expect(calls).toHaveLength(2);
  });
});

describe("corrida de 401 entre chamadas paralelas (auditoria N-01)", () => {
  it("invalidate com o token antigo não descarta o token novo já renovado por outra chamada", async () => {
    let clock = 0;
    let n = 0;
    const { fetch, calls } = fakeFetch(() => json(200, tokenBody(`tok-${++n}-0123456789`)));
    const auth = createTokenProvider({ config, scopes: ["extrato.read"], fetch, logger: silentLogger(), now: () => clock });
    const t1 = await auth.getToken();
    clock = 2 * 60_000;
    auth.invalidate(t1); // chamada A: 401 com T1
    const t2 = await auth.getToken();
    clock += 1_000;
    auth.invalidate(t1); // chamada B: 401 atrasado, também com T1
    await expect(auth.getToken()).resolves.toBe(t2);
    expect(calls).toHaveLength(2);
  });
});

describe("credenciais: validade recalculada (auditoria B-05)", () => {
  it("recarrega depois de 1 hora, sem congelar dias restantes e avisos", () => {
    let clock = 0;
    let loads = 0;
    const store = createCredentialStore(
      { certPath: "a", keyPath: "b" },
      (_paths, now) => {
        loads++;
        return { cert: "c", key: "k", info: { validFrom: new Date(0), validTo: new Date(100 * 86_400_000), daysLeft: Math.floor((100 * 86_400_000 - (now ?? 0)) / 86_400_000), warnings: [] } };
      },
      () => clock
    );
    expect(store.get().info.daysLeft).toBe(100);
    clock = 30 * 60 * 1000;
    store.get();
    expect(loads).toBe(1);
    clock = 2 * 86_400_000;
    expect(store.get().info.daysLeft).toBe(98);
    expect(loads).toBe(2);
  });
});

describe("excessiveScopes (controle C2)", () => {
  it("aponta escopos que movem dinheiro ou alteram a integração", () => {
    expect(
      excessiveScopes(["extrato.read", "boleto-cobranca.read", "pagamento-pix.write", "pix.write", "webhook.write", "pagamento-boleto.read"])
    ).toEqual(["pagamento-pix.write", "pix.write", "webhook.write", "pagamento-boleto.read"]);
    expect(excessiveScopes(["extrato.read", "boleto-cobranca.read", "boleto-cobranca.write"])).toEqual([]);
  });
});

describe("createInterAuth (controles C14, C15)", () => {
  it("sem WRITE_LEVEL=high não existe token de escrita", () => {
    for (const writeLevel of ["none", "standard"] as const) {
      const { fetch } = fakeFetch(() => json(200, tokenBody()));
      expect(createInterAuth({ config: { ...config, writeLevel }, fetch, logger: silentLogger() }).writeAuth).toBeUndefined();
    }
  });

  it("token de escrita pede SÓ o escopo de escrita", async () => {
    const { fetch, calls } = fakeFetch(() => json(200, tokenBody("tok-write-0123456789", 3600, "boleto-cobranca.write")));
    const { writeAuth } = createInterAuth({ config: { ...config, writeLevel: "high" }, fetch, logger: silentLogger() });
    await writeAuth?.getToken();
    expect((calls[0]?.body as { scope?: string } | undefined)?.scope).toBe("boleto-cobranca.write");
  });

  it("credencial recusada no token de escrita cita o escopo de escrita (B-2)", async () => {
    const { fetch } = fakeFetch(() => json(403, {}));
    const { writeAuth } = createInterAuth({ config: { ...config, writeLevel: "high" }, fetch, logger: silentLogger() });
    await expect(writeAuth?.getToken()).rejects.toThrow(/boleto-cobranca\.write/);
  });

  it("leitura e escrita dividem a cota: somados, no máximo 4 pedidos por minuto", async () => {
    const { fetch, calls } = fakeFetch(() => json(500, {}));
    const { auth, writeAuth } = createInterAuth({ config: { ...config, writeLevel: "high" }, fetch, logger: silentLogger() });
    for (let i = 0; i < 4; i++) await expect(auth.getToken()).rejects.toBeInstanceOf(ApiError);
    await expect(writeAuth?.getToken()).rejects.toThrow(/Muitos pedidos de token/);
    expect(calls).toHaveLength(4);
  });
});
