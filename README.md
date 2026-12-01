# inter-mcp-server

Servidor MCP para a API Banco Inter, construído com o padrão Velosite (velosite-mcp-builder).

> Este README é preenchido pelo @release-engineer na entrega. Seções marcadas com TODO(release) precisam ser completadas com os dados reais.

## O que este servidor faz

TODO(release): uma frase sobre o que o servidor permite fazer na API Banco Inter.

## Tools

| Tool | Risco | O que faz | Disponível com |
|------|-------|-----------|----------------|
| TODO(release) | R0 | ... | sempre |

Riscos: **R0** leitura, **R1** escrita reversível, **R2** financeira ou irreversível, **R3** destrutiva.
R2 e R3 nunca executam sem confirmação. Com clientes que suportam confirmação direta (elicitation), o servidor pergunta ao usuário e só executa com "sim". Sem esse suporte, em sandbox, a primeira chamada mostra uma prévia e um token, e a execução só acontece com o token, para os mesmos argumentos, uma única vez. Em produção, sem esse suporte, R2/R3 ficam bloqueadas (a menos que `CONFIRMATION_MODE=token`).

Se uma escrita terminar em resultado incerto (timeout, falha de rede, erro 5xx), o servidor avisa que ela pode ou não ter sido aplicada e manda consultar antes de repetir.

## Configuração

Todas as opções são variáveis de ambiente. Nenhum segredo vai no código ou no repositório.

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `INTER_API_KEY` | (obrigatória) | Chave da API Banco Inter |
| `MCP_ENV` | `sandbox` | `sandbox` ou `production` (produção só de forma explícita) |
| `WRITE_LEVEL` | `none` | `none` só leitura, `standard` + escritas reversíveis, `high` + financeiras e destrutivas |
| `CONFIRMATION_MODE` | `elicitation` em produção, `auto` em sandbox | Como R2/R3 são confirmadas: `elicitation` (só confirmação direta do usuário; bloqueia se o cliente não suportar), `auto` (direta quando possível, senão prévia + token), `token` (sempre prévia + token; risco aceito) |
| `REQUEST_TIMEOUT_MS` | `30000` | Timeout de cada chamada à API |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` (logs vão para stderr) |


## Instalação local

Requisitos: Node.js 22.12 ou superior.

```bash
npm ci
npm run check   # typecheck, lint, testes, build e smoke test
```

TODO(release): instruções de conexão no cliente usado (Claude Desktop, Claude Code ou pacote .mcpb), geradas pelo @release-engineer a partir de references/distribuicao.md do plugin.

## Segurança

- Só leitura por padrão. Tools de escrita nem aparecem para o modelo sem `WRITE_LEVEL`.
- Sandbox por padrão. Produção exige `MCP_ENV=production`.
- Retry automático só em leituras. Escritas nunca são repetidas automaticamente.
- Textos vindos da API são tratados como dados: sanitizados e limitados.
- Logs em stderr, com chaves e tokens redigidos.
- Dependências com lockfile, `ignore-scripts` ativo e `npm audit` no processo de entrega.
- Nunca marque "permitir sempre" para tools R2/R3 no cliente.

## Desenvolvimento

| Comando | O que faz |
|---------|-----------|
| `npm run check` | Pipeline completa (use antes de qualquer entrega) |
| `npm test` | Testes (sem rede) |
| `npm run smoke` | Sobe o build (stdio e, se houver, HTTP) e valida o contrato básico |
| `npm run ping` | Teste de conexão real: uma leitura em `PING_PATH` com a chave do `.env`; mostra só status e tempo |
| `npm run mutate` | Quebra cada proteção de propósito e confirma que os testes pegam (proteção sem teste = falha) |
| `npm run inspector` | Abre o MCP Inspector para exploração manual |
| `npm run audit` | Auditoria de dependências (falha em high/critical) |
| `npm run fingerprint` | Impressão digital do código, registrada nos relatórios de testes e auditoria |
| `npm run start:dev` | Só desenvolvimento: sobe o build lendo variáveis de um `.env` local (ignorado pelo git) |

## Histórico

Veja CHANGELOG.md.
