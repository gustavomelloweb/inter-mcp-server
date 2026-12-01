import { describe, expect, it } from "vitest";
import { REDACTED, createLogger } from "../src/logger.js";

describe("logger", () => {
  it("escreve JSON em linha única e respeita o nível", () => {
    const lines: string[] = [];
    const logger = createLogger("info", [], line => lines.push(line));
    logger.debug("invisível");
    logger.info("visível", { a: 1 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ level: "info", msg: "visível", a: 1 });
  });

  it("redige chaves sensíveis por nome, inclusive aninhadas", () => {
    const lines: string[] = [];
    const logger = createLogger("debug", [], line => lines.push(line));
    logger.info("evento", { headers: { Authorization: "Bearer abc", access_token: "x" }, cpfCnpj: "123", ok: "sim" });
    const entry = JSON.parse(lines[0] ?? "") as Record<string, Record<string, string>>;
    expect(entry.headers).toEqual({ Authorization: REDACTED, access_token: REDACTED });
    expect(entry.cpfCnpj).toBe(REDACTED);
    expect(entry.ok).toBe("sim");
  });

  it("redige o valor dos segredos onde quer que apareçam", () => {
    const lines: string[] = [];
    const secret = "sk_live_0123456789abcdef";
    const logger = createLogger("debug", [secret, undefined, "curto"], line => lines.push(line));
    logger.error(`falhou com ${secret}`, { detail: `url?k=${secret}`, error: new Error(`chave ${secret}`) });
    expect(lines.join("\n")).not.toContain(secret);
    expect(lines.join("\n")).toContain(REDACTED);
  });

  it("redige dados pessoais e de cartão por nome de campo", () => {
    const lines: string[] = [];
    const logger = createLogger("debug", [], line => lines.push(line));
    logger.info("evento", {
      email: "a@b.com",
      mobilePhone: "11999999999",
      creditCard: { number: "4111", ccv: "123", holderName: "Ana" },
      pixKey: "x",
      postalCode: "01000-000",
      birthDate: "2000-01-01",
      status: "ok"
    });
    const text = lines.join("\n");
    for (const value of ["a@b.com", "11999999999", "4111", "123", "Ana", "01000-000", "2000-01-01"]) expect(text).not.toContain(value);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ status: "ok" });
  });

  it("redige o segredo também na forma codificada em URL", () => {
    const lines: string[] = [];
    const secret = "$aact_hmlg_abc/def+ghi=0123";
    const logger = createLogger("debug", [secret], line => lines.push(line));
    logger.warn("falhou", { url: `https://x/?k=${encodeURIComponent(secret)}`, other: encodeURI(secret) });
    const text = lines.join("\n");
    expect(text).not.toContain(encodeURIComponent(secret));
    expect(text).not.toContain(encodeURI(secret));
    expect(text).not.toContain("abc");
  });
});
