/**
 * Impressão digital do código entregue: sha256 de TODOS os arquivos do projeto, exceto os que não mudam
 * o comportamento (na raiz: docs/, evals/, dist/, coverage/, README.md, CHANGELOG.md; em qualquer nível:
 * node_modules, .git, .env locais, caches de editor e de build). Links simbólicos são recusados.
 * Os relatórios de testes (chave 1) e de auditoria (chave 2) registram este valor junto com o commit:
 * as duas chaves só valem juntas se a impressão digital for a mesma do que será empacotado.
 *
 * Estável entre máquinas: quebras de linha CRLF viram LF, cada arquivo entra com caminho e tamanho,
 * e os campos de versão (package.json, package-lock.json, SERVER_VERSION, manifest.json) são
 * neutralizados. Subir a versão no empacotamento não invalida as chaves; mudar código, testes,
 * scripts, configuração ou dependências invalida.
 * Uso: npm run fingerprint
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
/** Pulados só na RAIZ do projeto (um "docs/" dentro de src/ é código e entra). */
const ROOT_SKIP = new Set(["dist", "coverage", "docs", "evals", "README.md", "CHANGELOG.md"]);
/** Pulados em qualquer nível. */
const ANY_SKIP = new Set(["node_modules", ".git", ".DS_Store", "Thumbs.db", ".vscode", ".idea", ".eslintcache"]);
/** Lixo local que não muda comportamento e difere entre máquinas. */
const CLUTTER = /(\.tsbuildinfo|\.tgz|\.mcpb|\.log|\.swp|\.swo|~)$/;
const isLocalEnv = name => name.startsWith(".env") && name !== ".env.example";

const files = [];
function collect(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (ANY_SKIP.has(entry.name) || (dir === root && ROOT_SKIP.has(entry.name))) continue;
    if (entry.isSymbolicLink()) {
      // Link simbólico poderia apontar para fora do projeto ou mudar sem mudar a impressão digital.
      console.error(`fingerprint: link simbólico não suportado: ${relative(root, path)}`);
      process.exit(1);
    }
    if (entry.isDirectory()) collect(path);
    else if (entry.isFile() && !CLUTTER.test(entry.name) && !isLocalEnv(entry.name)) files.push(path);
  }
}
collect(root);

const VERSION_NEUTRAL = "0.0.0-fingerprint";

function normalize(rel, text) {
  if (rel === "package.json" || rel === "manifest.json") {
    const data = JSON.parse(text);
    if ("version" in data) data.version = VERSION_NEUTRAL;
    return JSON.stringify(data);
  }
  if (rel === "package-lock.json") {
    const data = JSON.parse(text);
    data.version = VERSION_NEUTRAL;
    if (data.packages?.[""]) data.packages[""].version = VERSION_NEUTRAL;
    return JSON.stringify(data);
  }
  if (rel === "src/constants.ts") {
    return text.replace(/(export const SERVER_VERSION = )"[^"]*";/, `$1"${VERSION_NEUTRAL}";`);
  }
  return text;
}

const hash = createHash("sha256");
for (const file of files) {
  const rel = relative(root, file).split("\\").join("/");
  const raw = readFileSync(file);
  const isText = !raw.subarray(0, 8000).includes(0);
  const content = isText ? Buffer.from(normalize(rel, raw.toString("utf8").replace(/\r\n/g, "\n"))) : raw;
  hash.update(`${rel}\0${content.length}\0`);
  hash.update(content);
}
process.stdout.write(`${hash.digest("hex")}\n`);
