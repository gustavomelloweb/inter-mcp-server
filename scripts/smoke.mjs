/**
 * Smoke test do build: sobe dist/index.js por stdio (e por HTTP, quando o projeto tem o transporte HTTP),
 * como um cliente MCP real faria. Não chama a API externa. Rode depois de `npm run build`.
 * Sai com código != 0 em qualquer falha.
 */
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";

const source = readFileSync(new URL("../src/constants.ts", import.meta.url), "utf8");
const keyEnv = /API_KEY_ENV = "([A-Z0-9_]+)"/.exec(source)?.[1];
const prefix = /SERVICE_NAME = "([a-z0-9_]+)"/.exec(source)?.[1];
assert.ok(keyEnv && prefix, "não foi possível ler API_KEY_ENV/SERVICE_NAME de src/constants.ts");

// Variáveis mínimas da integração do Inter. Os arquivos não existem: o servidor sobe mesmo assim
// (credenciais são lidas sob demanda) e o smoke não chama a API.
const INTER_SMOKE_ENV = {
  INTER_CLIENT_ID: "00000000-0000-4000-8000-000000000000",
  INTER_CERT_PATH: "/nonexistent/smoke/cert.crt",
  INTER_KEY_PATH: "/nonexistent/smoke/key.key"
};

async function withServer(env, fn) {
  const client = new Client({ name: "smoke-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["dist/index.js"],
      env: { ...getDefaultEnvironment(), [keyEnv]: "smoke-test-key-000000", ...INTER_SMOKE_ENV, ...env },
      stderr: "pipe"
    })
  );
  try {
    await fn(client);
  } finally {
    await client.close();
  }
}

// 1. Configuração inválida (sem chave): o servidor NÃO sai (o Claude Desktop só mostraria "Server disconnected").
//    Sobe em modo de erro, com UMA tool que explica o que corrigir, cita a variável e não fala com a API.
const noKey = spawnSync(process.execPath, ["dist/index.js"], { env: { PATH: process.env.PATH ?? "" }, encoding: "utf8", input: "", timeout: 10_000 });
assert.match(noKey.stderr, new RegExp(keyEnv), "o stderr deveria citar a variável da chave");
assert.equal(noKey.stdout, "", "nada pode ir para stdout");
{
  const client = new Client({ name: "smoke-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env: { PATH: process.env.PATH ?? "", MCP_ENV: "Produção" }, stderr: "pipe" })
  );
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name), [`${prefix}_verificar_configuracao`], "em modo de erro, só a tool de diagnóstico");
    const result = await client.callTool({ name: `${prefix}_verificar_configuracao`, arguments: {} });
    const text = result.content.map(item => item.text ?? "").join("\n");
    assert.equal(result.isError, true);
    assert.match(text, new RegExp(keyEnv), "o diagnóstico deveria citar a variável da chave");
    assert.match(text, /MCP_ENV/, "o diagnóstico deveria citar o ambiente inválido");
    assert.match(text, /campo "Ambiente"/, "o diagnóstico deveria citar o campo do instalador");
    assert.doesNotMatch(text, /Produção/, "o diagnóstico não pode repetir valores configurados");
  } finally {
    await client.close();
  }
}

// 2. Padrão (só leitura): nenhuma tool de escrita aparece.
let readOnlyNames = [];
await withServer({}, async client => {
  const { tools } = await client.listTools();
  readOnlyNames = tools.map(tool => tool.name);
  assert.ok(tools.length > 0, "nenhuma tool registrada");
  for (const tool of tools) {
    assert.ok(tool.name.startsWith(`${prefix}_`), `tool sem prefixo do serviço: ${tool.name}`);
    assert.equal(tool.annotations?.readOnlyHint, true, `tool não-leitura exposta em WRITE_LEVEL=none: ${tool.name}`);
  }
  const invalid = await client.callTool({ name: tools[0].name, arguments: { __invalid__: true } });
  assert.equal(invalid.isError, true, "argumento desconhecido deveria ser recusado");
});

// 3. WRITE_LEVEL=high: tools de escrita aparecem, todas marcadas como não-leitura.
await withServer({ WRITE_LEVEL: "high" }, async client => {
  const { tools } = await client.listTools();
  const extra = tools.filter(tool => !readOnlyNames.includes(tool.name));
  for (const tool of extra) assert.notEqual(tool.annotations?.readOnlyHint, true, `${tool.name} deveria ser escrita`);
  console.error(`tools: ${readOnlyNames.length} de leitura, ${extra.length} de escrita`);
});

// 4. Transporte HTTP (só se o projeto o inclui): sobe de verdade, exige token e atende um cliente MCP.
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
if (pkg.dependencies?.express) {
  const token = randomBytes(32).toString("hex");
  const port = 20_000 + Math.floor(Math.random() * 40_000);
  const child = spawn(process.execPath, ["dist/index.js"], {
    env: { ...getDefaultEnvironment(), [keyEnv]: "smoke-test-key-000000", ...INTER_SMOKE_ENV, TRANSPORT: "http", HTTP_PORT: String(port), MCP_HTTP_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("o servidor HTTP não subiu em 10s")), 10_000);
      let log = "";
      child.stderr.on("data", chunk => {
        log += chunk;
        if (log.includes("servidor MCP em HTTP")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on("exit", code => reject(new Error(`o servidor HTTP saiu com código ${code}: ${log.slice(0, 500)}`)));
    });
    const url = `http://127.0.0.1:${port}/mcp`;
    const anonymous = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(anonymous.status, 401, "HTTP sem token deveria responder 401");
    const client = new Client({ name: "smoke-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), [...readOnlyNames].sort(), "HTTP deveria expor as mesmas tools do stdio");
    await client.close();
    console.error("HTTP OK: 401 sem token, cliente MCP atendido com token");
  } finally {
    child.kill();
  }
}

console.error("Smoke test OK");
