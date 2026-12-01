/**
 * SÓ SANDBOX. Cria UM boleto de teste (pagador fictício) para exercitar inter_cancelar_cobranca de verdade.
 * Não faz parte do servidor: o MCP não emite cobranças (emissão fica para a v0.3).
 * Uso: npm run build && node --env-file=.env scripts/sandbox-fixture-boleto.mjs MCPTEST1
 * Mostra só seuNumero e codigoSolicitacao.
 */
import { loadConfig } from "../dist/config.js";
import { WRITE_SCOPES } from "../dist/constants.js";
import { createApiClient } from "../dist/http-client.js";
import { createCredentialStore, createMtlsFetch, createTokenProvider } from "../dist/inter-auth.js";
import { createLogger } from "../dist/logger.js";

const config = loadConfig();
if (config.mcpEnv !== "sandbox") {
  console.error("fixture: só roda com MCP_ENV=sandbox.");
  process.exit(1);
}
const seuNumero = (process.argv[2] ?? "MCPTEST1").slice(0, 15);
const silent = createLogger("error", [config.apiKey, config.clientId], () => {});
const mtlsFetch = createMtlsFetch(createCredentialStore({ certPath: config.certPath, keyPath: config.keyPath }));
const auth = createTokenProvider({ config, scopes: WRITE_SCOPES, fetch: mtlsFetch, logger: silent });
const api = createApiClient({ config, logger: silent, auth, fetch: mtlsFetch });
const venc = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const result = await api.request({
  method: "POST",
  path: "cobranca/v3/cobrancas",
  body: {
    seuNumero,
    valorNominal: 2.5,
    dataVencimento: venc,
    numDiasAgenda: 0,
    pagador: {
      cpfCnpj: "52998224725",
      tipoPessoa: "FISICA",
      nome: "Pagador Ficticio MCP Teste",
      endereco: "Rua Teste",
      numero: "1",
      bairro: "Centro",
      email: "teste@example.com",
      cidade: "Bauru",
      uf: "SP",
      cep: "17010000"
    }
  },
  signal: AbortSignal.timeout(config.timeoutMs)
});
console.error(`criado: seuNumero=${seuNumero} codigoSolicitacao=${result?.codigoSolicitacao ?? JSON.stringify(result)} vencimento=${venc}`);
