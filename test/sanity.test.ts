import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { API_BASE_URLS, SERVER_NAME, SERVER_VERSION } from "../src/constants.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
  bin: Record<string, string>;
};

describe("sanidade do projeto", () => {
  it("nome e versão do servidor batem com o package.json", () => {
    expect(SERVER_NAME).toBe(pkg.name);
    expect(SERVER_VERSION).toBe(pkg.version);
    expect(pkg.bin[pkg.name]).toBe("dist/index.js");
  });

  it("URLs da API usam HTTPS", () => {
    for (const url of Object.values(API_BASE_URLS)) expect(url.startsWith("https://")).toBe(true);
  });

  it("nenhum console.* no código do servidor (stdout é do protocolo)", async () => {
    const { readdirSync } = await import("node:fs");
    const files = readdirSync(new URL("../src/", import.meta.url), { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".ts"));
    for (const file of files) {
      const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/console\.(log|info|debug|warn)\(/);
    }
  });
});
