import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";
import { API_KEY_ENV } from "../src/constants.js";
import { STRONG_TOKEN, TEST_KEY } from "./helpers.js";

describe("loadConfig", () => {
  it("aplica padrões seguros: sandbox, só leitura, stdio, loopback", () => {
    const config = loadConfig({ [API_KEY_ENV]: TEST_KEY });
    expect(config).toMatchObject({
      mcpEnv: "sandbox",
      writeLevel: "none",
      transport: "stdio",
      httpHost: "127.0.0.1",
      httpPort: 3000,
      timeoutMs: 30_000,
      logLevel: "info",
      allowedHosts: []
    });
  });

  it("trata strings vazias como ausentes", () => {
    const config = loadConfig({ [API_KEY_ENV]: TEST_KEY, MCP_ENV: "", WRITE_LEVEL: "  " });
    expect(config.mcpEnv).toBe("sandbox");
    expect(config.writeLevel).toBe("none");
  });

  it("exige a chave da API e nomeia a variável", () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(API_KEY_ENV);
  });

  it("nunca ecoa valores das variáveis na mensagem de erro", () => {
    const attempt = () => loadConfig({ [API_KEY_ENV]: "zz9", MCP_ENV: "prod-secret-value" });
    expect(attempt).toThrow(ConfigError);
    try {
      attempt();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain("zz9");
      expect(message).not.toContain("prod-secret-value");
      expect(message).toContain("MCP_ENV");
    }
  });

  it("recusa WRITE_LEVEL desconhecido", () => {
    expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, WRITE_LEVEL: "all" })).toThrow("WRITE_LEVEL");
  });

  it("produção só de forma explícita", () => {
    expect(loadConfig({ [API_KEY_ENV]: TEST_KEY, MCP_ENV: "production" }).mcpEnv).toBe("production");
  });

  it("recusa HTTP exposto na rede sem token e sem allowlist", () => {
    const env = { [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http", HTTP_HOST: "0.0.0.0" };
    expect(() => loadConfig(env)).toThrow(/MCP_HTTP_TOKEN[\s\S]*HTTP_ALLOWED_HOSTS/);
  });

  it("aceita HTTP exposto com token forte e allowlist", () => {
    const config = loadConfig({
      [API_KEY_ENV]: TEST_KEY,
      TRANSPORT: "http",
      HTTP_HOST: "0.0.0.0",
      MCP_HTTP_TOKEN: STRONG_TOKEN,
      HTTP_ALLOWED_HOSTS: "mcp.exemplo.com.br, outro.exemplo.com.br"
    });
    expect(config.allowedHosts).toEqual(["mcp.exemplo.com.br", "outro.exemplo.com.br"]);
  });

  it("recusa token HTTP fraco", () => {
    expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http", MCP_HTTP_TOKEN: "curto" })).toThrow("MCP_HTTP_TOKEN");
  });

  it("recusa HTTP_ALLOWED_HOSTS com esquema, porta ou caminho (nunca casaria com o Host)", () => {
    for (const value of ["https://mcp.exemplo.com.br", "mcp.exemplo.com.br:443", "mcp.exemplo.com.br/mcp"]) {
      expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, HTTP_ALLOWED_HOSTS: value }), value).toThrow("HTTP_ALLOWED_HOSTS");
    }
    expect(loadConfig({ [API_KEY_ENV]: TEST_KEY, HTTP_ALLOWED_HOSTS: "MCP.Exemplo.com.br" }).allowedHosts).toEqual(["mcp.exemplo.com.br"]);
  });

  it("modo de confirmação: elicitation em produção, auto em sandbox, explícito quando configurado", () => {
    expect(loadConfig({ [API_KEY_ENV]: TEST_KEY }).confirmationMode).toBe("auto");
    expect(loadConfig({ [API_KEY_ENV]: TEST_KEY, MCP_ENV: "production" }).confirmationMode).toBe("elicitation");
    expect(loadConfig({ [API_KEY_ENV]: TEST_KEY, MCP_ENV: "production", CONFIRMATION_MODE: "token" }).confirmationMode).toBe("token");
    expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, CONFIRMATION_MODE: "nunca" })).toThrow("CONFIRMATION_MODE");
  });

  it("recusa HTTP em loopback sem token (proxy reverso ou processo local alcançariam o servidor)", () => {
    expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http" })).toThrow("MCP_HTTP_TOKEN");
    expect(() =>
      loadConfig({ [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http", HTTP_ALLOWED_HOSTS: "mcp.cliente.com.br" })
    ).toThrow("MCP_HTTP_TOKEN");
  });

  it("recusa token HTTP longo porém previsível", () => {
    expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http", MCP_HTTP_TOKEN: "a".repeat(64) })).toThrow("fraco");
    expect(() => loadConfig({ [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http", MCP_HTTP_TOKEN: "ab".repeat(30) })).toThrow("fraco");
  });

  it("aceita HTTP em loopback com token forte", () => {
    expect(loadConfig({ [API_KEY_ENV]: TEST_KEY, TRANSPORT: "http", MCP_HTTP_TOKEN: STRONG_TOKEN }).transport).toBe("http");
  });
});
