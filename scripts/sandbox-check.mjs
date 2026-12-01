/**
 * Chamada REAL das tools no ambiente do .env (use o SANDBOX), como um cliente MCP faria: sobe dist/index.js
 * por stdio e chama cada tool pedida. Mostra só o começo de cada resposta. Recusa rodar em produção.
 * Uso: npm run build && node --env-file=.env scripts/sandbox-check.mjs '[["inter_consultar_saldo", {}]]'
 */
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";

if ((process.env.MCP_ENV ?? "sandbox") !== "sandbox") {
  console.error("sandbox-check: só roda com MCP_ENV=sandbox.");
  process.exit(1);
}
const calls = JSON.parse(process.argv[2] ?? "[]");
const max = Number(process.argv[3] ?? 900);
const env = { ...getDefaultEnvironment() };
for (const [key, value] of Object.entries(process.env)) if (key.startsWith("INTER_") || ["MCP_ENV", "WRITE_LEVEL", "CONFIRMATION_MODE"].includes(key)) env[key] = value;

const client = new Client({ name: "sandbox-check", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env, stderr: "ignore" }));
try {
  const { tools } = await client.listTools();
  console.error(`tools: ${tools.map(tool => tool.name).join(", ")}`);
  // "{{token}}" num argumento é trocado pelo confirmation_token da última prévia (fluxo de 2 passos no mesmo processo).
  let lastToken = "";
  for (const [name, rawArgs] of calls) {
    const args = JSON.parse(JSON.stringify(rawArgs).replaceAll("{{token}}", lastToken));
    const started = Date.now();
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content ?? []).map(item => item.text ?? "").join("\n");
    lastToken = /confirmation_token="([^"]+)"/.exec(text)?.[1] ?? lastToken;
    console.error(`\n=== ${name} ${JSON.stringify(rawArgs)} -> ${result.isError ? "ERRO" : "ok"} (${Date.now() - started} ms)\n${text.replace(/confirmation_token="[^"]+"/g, 'confirmation_token="<omitido>"').slice(0, max)}${text.length > max ? "\n[...]" : ""}`);
  }
} finally {
  await client.close();
}
