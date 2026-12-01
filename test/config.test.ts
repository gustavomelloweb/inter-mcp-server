import { describe, expect, it } from "vitest";
import { ConfigError, expandInstallerVars, loadConfig } from "../src/config.js";
import { homedir } from "node:os";
import { join } from "node:path";
import { configErrorText } from "../src/config-error-server.js";
import { API_KEY_ENV, INTER_ENV } from "../src/constants.js";
import { BASE_ENV, STRONG_TOKEN } from "./helpers.js";

describe("loadConfig", () => {
  it("aplica padrões seguros: sandbox, só leitura, stdio, loopback", () => {
    const config = loadConfig({ ...BASE_ENV });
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
    const config = loadConfig({ ...BASE_ENV, MCP_ENV: "", WRITE_LEVEL: "  " });
    expect(config.mcpEnv).toBe("sandbox");
    expect(config.writeLevel).toBe("none");
  });

  it("exige a chave da API e nomeia a variável", () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(API_KEY_ENV);
  });

  it("nunca ecoa valores das variáveis na mensagem de erro", () => {
    const attempt = () => loadConfig({ ...BASE_ENV, [API_KEY_ENV]: "zz9", MCP_ENV: "prod-secret-value" });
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
    expect(() => loadConfig({ ...BASE_ENV, WRITE_LEVEL: "all" })).toThrow("WRITE_LEVEL");
  });

  it("produção só de forma explícita", () => {
    expect(loadConfig({ ...BASE_ENV, MCP_ENV: "production" }).mcpEnv).toBe("production");
  });

  it("recusa HTTP exposto na rede sem token e sem allowlist", () => {
    const env = { ...BASE_ENV, TRANSPORT: "http", HTTP_HOST: "0.0.0.0" };
    expect(() => loadConfig(env)).toThrow(/MCP_HTTP_TOKEN[\s\S]*HTTP_ALLOWED_HOSTS/);
  });

  it("aceita HTTP exposto com token forte e allowlist", () => {
    const config = loadConfig({
      ...BASE_ENV,
      TRANSPORT: "http",
      HTTP_HOST: "0.0.0.0",
      MCP_HTTP_TOKEN: STRONG_TOKEN,
      HTTP_ALLOWED_HOSTS: "mcp.exemplo.com.br, outro.exemplo.com.br"
    });
    expect(config.allowedHosts).toEqual(["mcp.exemplo.com.br", "outro.exemplo.com.br"]);
  });

  it("recusa token HTTP fraco", () => {
    expect(() => loadConfig({ ...BASE_ENV, TRANSPORT: "http", MCP_HTTP_TOKEN: "curto" })).toThrow("MCP_HTTP_TOKEN");
  });

  it("recusa HTTP_ALLOWED_HOSTS com esquema, porta ou caminho (nunca casaria com o Host)", () => {
    for (const value of ["https://mcp.exemplo.com.br", "mcp.exemplo.com.br:443", "mcp.exemplo.com.br/mcp"]) {
      expect(() => loadConfig({ ...BASE_ENV, HTTP_ALLOWED_HOSTS: value }), value).toThrow("HTTP_ALLOWED_HOSTS");
    }
    expect(loadConfig({ ...BASE_ENV, HTTP_ALLOWED_HOSTS: "MCP.Exemplo.com.br" }).allowedHosts).toEqual(["mcp.exemplo.com.br"]);
  });

  it("modo de confirmação: elicitation em produção, auto em sandbox, explícito quando configurado", () => {
    expect(loadConfig({ ...BASE_ENV }).confirmationMode).toBe("auto");
    expect(loadConfig({ ...BASE_ENV, MCP_ENV: "production" }).confirmationMode).toBe("elicitation");
    expect(loadConfig({ ...BASE_ENV, MCP_ENV: "production", CONFIRMATION_MODE: "token" }).confirmationMode).toBe("token");
    expect(() => loadConfig({ ...BASE_ENV, CONFIRMATION_MODE: "nunca" })).toThrow("CONFIRMATION_MODE");
  });

  it("recusa HTTP em loopback sem token (proxy reverso ou processo local alcançariam o servidor)", () => {
    expect(() => loadConfig({ ...BASE_ENV, TRANSPORT: "http" })).toThrow("MCP_HTTP_TOKEN");
    expect(() =>
      loadConfig({ ...BASE_ENV, TRANSPORT: "http", HTTP_ALLOWED_HOSTS: "mcp.cliente.com.br" })
    ).toThrow("MCP_HTTP_TOKEN");
  });

  it("recusa token HTTP longo porém previsível", () => {
    expect(() => loadConfig({ ...BASE_ENV, TRANSPORT: "http", MCP_HTTP_TOKEN: "a".repeat(64) })).toThrow("fraco");
    expect(() => loadConfig({ ...BASE_ENV, TRANSPORT: "http", MCP_HTTP_TOKEN: "ab".repeat(30) })).toThrow("fraco");
  });

  it("aceita HTTP em loopback com token forte", () => {
    expect(loadConfig({ ...BASE_ENV, TRANSPORT: "http", MCP_HTTP_TOKEN: STRONG_TOKEN }).transport).toBe("http");
  });
});

describe("loadConfig: integração do Inter", () => {
  it("exige Client ID, certificado e chave, nomeando as variáveis", () => {
    for (const name of [INTER_ENV.clientId, INTER_ENV.certPath, INTER_ENV.keyPath]) {
      const env = { ...BASE_ENV };
      delete env[name];
      expect(() => loadConfig(env), name).toThrow(name);
    }
  });

  it("recusa caminho relativo (o diretório de trabalho do cliente é imprevisível)", () => {
    expect(() => loadConfig({ ...BASE_ENV, [INTER_ENV.certPath]: "certs/inter.crt" })).toThrow(INTER_ENV.certPath);
  });

  it("expande ~/ para a pasta do usuário", () => {
    const config = loadConfig({ ...BASE_ENV, [INTER_ENV.keyPath]: "~/inter/chave.key" });
    expect(config.keyPath.startsWith("~")).toBe(false);
    expect(config.keyPath.endsWith("/inter/chave.key")).toBe(true);
  });

  it("conta corrente: só números com dígito, sem zero à esquerda", () => {
    expect(loadConfig({ ...BASE_ENV, [INTER_ENV.contaCorrente]: "12345678" }).contaCorrente).toBe("12345678");
    for (const bad of ["0123", "12-3", "abc"]) {
      expect(() => loadConfig({ ...BASE_ENV, [INTER_ENV.contaCorrente]: bad }), bad).toThrow(INTER_ENV.contaCorrente);
    }
  });

  it("pasta de PDFs tem padrão em Downloads/inter-boletos", () => {
    expect(loadConfig(BASE_ENV).pdfDir.endsWith("/Downloads/inter-boletos")).toBe(true);
  });

  it("Client ID com formato estranho é recusado sem ecoar o valor", () => {
    try {
      loadConfig({ ...BASE_ENV, [INTER_ENV.clientId]: "id com espaço e $segredo" });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain(INTER_ENV.clientId);
      expect((error as Error).message).not.toContain("segredo");
    }
  });
});

describe("campos não preenchidos no instalador (.mcpb)", () => {
  it("marcador ${user_config.x} em campo opcional vale como vazio (padrões aplicados)", () => {
    const config = loadConfig({
      ...BASE_ENV,
      INTER_CONTA_CORRENTE: "${user_config.conta_corrente}",
      INTER_PDF_DIR: "${user_config.pdf_dir}",
      INTER_VALOR_MAXIMO: "${user_config.valor_maximo}",
      WRITE_LEVEL: "${user_config.write_level}",
      MCP_ENV: "${user_config.mcp_env}"
    });
    expect(config.contaCorrente).toBeUndefined();
    expect(config.valorMaximo).toBe(5000);
    expect(config.writeLevel).toBe("none");
    expect(config.mcpEnv).toBe("sandbox");
  });

  it("marcador em campo obrigatório continua sendo erro", () => {
    expect(() => loadConfig({ ...BASE_ENV, INTER_CLIENT_SECRET: "${user_config.client_secret}" })).toThrow(/INTER_CLIENT_SECRET/);
  });
});

describe("valores como o instalador (.mcpb) entrega", () => {
  it("opções aceitam maiúsculas e espaços", () => {
    const config = loadConfig({ ...BASE_ENV, MCP_ENV: " Sandbox ", WRITE_LEVEL: "High", CONFIRMATION_MODE: "Elicitation", LOG_LEVEL: "INFO" });
    expect(config.mcpEnv).toBe("sandbox");
    expect(config.writeLevel).toBe("high");
    expect(config.confirmationMode).toBe("elicitation");
  });

  it("opção fora da lista continua sendo erro (não vira padrão)", () => {
    expect(() => loadConfig({ ...BASE_ENV, MCP_ENV: "produção" })).toThrow(/MCP_ENV/);
    expect(() => loadConfig({ ...BASE_ENV, WRITE_LEVEL: "alto" })).toThrow(/WRITE_LEVEL/);
  });

  it("${HOME}, ${DOWNLOADS}, ${DOCUMENTS} e ${DESKTOP} no início de um caminho são expandidos", () => {
    expect(expandInstallerVars("${HOME}/Downloads/inter-boletos")).toBe(join(homedir(), "Downloads/inter-boletos"));
    expect(expandInstallerVars("${DOWNLOADS}/inter-boletos")).toBe(join(homedir(), "Downloads", "inter-boletos"));
    expect(expandInstallerVars("${DOCUMENTS}")).toBe(join(homedir(), "Documents"));
    const config = loadConfig({ ...BASE_ENV, INTER_PDF_DIR: "${HOME}/Downloads/inter-boletos" });
    expect(config.pdfDir).toBe(join(homedir(), "Downloads", "inter-boletos"));
  });

  it("outras variáveis ou no meio do caminho não são expandidas", () => {
    expect(() => loadConfig({ ...BASE_ENV, INTER_PDF_DIR: "${PATH}/x" })).toThrow(/INTER_PDF_DIR/);
    expect(() => loadConfig({ ...BASE_ENV, INTER_PDF_DIR: "${HOMEX}/x" })).toThrow(/INTER_PDF_DIR/);
    expect(expandInstallerVars("/tmp/${HOME}/x")).toBe("/tmp/${HOME}/x");
  });

  it("texto de erro aponta o campo do instalador e não repete valores", () => {
    let message = "";
    try {
      loadConfig({ ...BASE_ENV, MCP_ENV: "Produção-XYZ" });
    } catch (error) {
      message = (error as Error).message;
    }
    const text = configErrorText(message);
    expect(text).toMatch(/campo "Ambiente"/);
    expect(text).not.toContain("Produção-XYZ");
  });
});
