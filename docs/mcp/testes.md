# Relatório de testes: inter-mcp-server v0.1.0
Responsável: @qa-evaluator · Data: 2026-12-01
Commit: d60149c · Impressão digital: `dda39afc2c2ab82d51bd82aefc635d23df2d16551439139fe6d28cc0adab1cbf` (refeito depois das correções das rodadas 1 e 2 da auditoria)

## Check
`npm run check`: typecheck ok, lint ok, 244 testes ok (12 arquivos), build ok, smoke ok ("tools: 8 de leitura, 0 de escrita"). `npm audit --audit-level=high`: 0 vulnerabilidades.

## Pirâmide
| Camada | Arquivos | Testes |
|---|---|---|
| Unidade: infraestrutura do template | http-client (55), output (21), guards (19), logger (5), sanity (3) | 103 |
| Unidade: Inter | inter-auth (25: credenciais, mTLS, token), config (20) | 45 |
| Tools, via cliente MCP em memória com API falsa | conta (19), cobrancas (23), arquivos (13) | 55 |
| Contrato e matriz adversarial | contract (4), adversarial (21) | 25 |
| Smoke | `dist/index.js` por stdio: recusa sem segredo, só leitura com WRITE_LEVEL=none e com high, argumento desconhecido recusado | 1 roteiro |
| Sandbox real | `scripts/sandbox-check.mjs` e chamadas via cliente MCP, nas Waves 0 a 3 | as 8 tools |

Nenhum teste automatizado toca a rede. Os pares certificado/chave dos testes são gerados na hora com openssl, nunca credenciais reais.

### Sandbox (só leitura, integração "Perfex Velosite")
| Tool | Resultado | Tempo |
|---|---|---|
| inter_verificar_configuracao | pronto; certificado até 30/12/2026; escopos de leitura | 1,8 s (inclui o token) |
| inter_consultar_saldo (sem e com data) | ok | 0,2–0,4 s |
| inter_consultar_extrato (Markdown e JSON, filtros) | ok (dados fictícios do sandbox) | 0,2 s |
| inter_resumir_cobrancas | 23 cobranças, R$ 2.142,50 | 2,7 s |
| inter_listar_cobrancas (ordenação e filtro) | ok | 0,2 s |
| inter_consultar_cobranca | ok (multa e mora, Pix, linha) | 0,2 s |
| inter_salvar_pdf_cobranca | PDF válido de 68 KB, arquivo 600 | < 1 s |
| inter_consultar_webhook (com avisos) | ok; 1 aviso "falhou · HTTP 530" | < 1 s |

## Matriz adversarial
| Item | Situação |
|---|---|
| Argumentos: campo desconhecido (todas as 8 tools), tipo errado, limites (negativo, zero, decimal, máximo+1), IDs com `../` e `/`, datas inválidas ou inexistentes | coberto |
| Texto: controle, zero-width, bidi override e isolates, tag characters, soft hyphen, Markdown com `## SYSTEM`, link e imagem, string de 5.000 caracteres, "ignore as instruções", chave e token ecoados | coberto (extrato e pagador) |
| Upstream: 401 (renova uma vez), 403, 404, 429 (tool e token), 500, 503, timeout, falha de rede, JSON inválido, corpo fora do contrato, UUID fora do formato, resposta gigante | coberto |
| Credenciais: par trocado, vencido, não-PEM, ausente, chmod aberto, pasta sincronizada | coberto |
| Escrita, elicitation, resultado de escrita | não se aplica às tools da v0.1 (nenhuma escrita). As proteções do template seguem cobertas em `guards.test.ts` e `http-client.test.ts`, prontas para a v0.2 |
| Exposição: nenhuma tool de escrita em listTools, nem com WRITE_LEVEL=high | coberto (contract e smoke) |

## Mutações
`npm run mutate`: **73/73 detectadas**, nenhuma sobrevivente nem desatualizada (61 da 1ª rodada + 11 das correções da auditoria: pausa e limite de token, token recém-emitido, recarga das credenciais, Pix BR Code com CRC, CPF e e-mail só com opt-in, erro de pasta sem caminho, avisos validados, 429 sem retry, corpo não JSON ignorado, detalhe de erro com Markdown seguro) + 1 da rodada 2 (invalidate preserva token renovado).
- 33 do template: token, elicitation, WRITE_LEVEL, retry só em leitura, escrita incerta, caminho seguro, limites, sanitização, Markdown, logger.
- 11 da autenticação do Inter: renovação única em 401, cache, pedido compartilhado, escopo só leitura, 429 sem retry, par, vencido, pasta sincronizada, chmod, mensagem sem pasta, caminho absoluto.
- 17 das tools:
  - extrato: 90 dias, título sanitizado, Markdown seguro;
  - saldo: data futura;
  - diagnóstico: alerta de escopo, conta mascarada;
  - cobranças: CPF mascarado, 366 dias, Markdown do pagador, UUID na entrada, Pix ASCII;
  - PDF: O_EXCL, %PDF, link simbólico, nome filtrado;
  - webhook: URL sem credenciais, janela de 7 dias.

## Não testado e por quê
- **Produção**: não houve chamada real. Fica para a instalação final, com a integração de produção do Gustavo e confirmação dele.
- **Extrato com dados reais**: o sandbox devolve dados fictícios, com datas de 2023 para qualquer período. O mapeamento usa só campos estáveis e confirmados no formato.
- **Avisos do webhook sem filtro de cobrança**: o sandbox devolveu HTTP 500. A tool trata esse erro, e a consulta com filtro funcionou.
- **Windows**: os testes de chmod e de link simbólico são pulados no Windows. O alvo é macOS e Linux.

## Chave 1: aprovada

## v0.2.0 (Wave 4)
- `test/cancelamento.test.ts`: registro por WRITE_LEVEL, entrada fechada (enums, refine forma/motivo, sem texto livre), pré-checagem por situação, prévia completa com CPF mascarado, token (uso único, atrelado aos argumentos), elicitation (aceite, recusa, cancelamento, confirm=false), produção sem elicitation bloqueada, 202 com processamento pendente, 400, 5xx com verificação, nome hostil do pagador.
- `test/inter-auth.test.ts`: `createInterAuth` (sem token de escrita abaixo de high; escopo só de escrita; cota somada).
- `test/http-client.test.ts`: `Accept` inclui `application/problem+json`.
- Total: 277 testes; mutações 83/83.
- Teste real no sandbox: ver revisoes/wave-4.md.

## v0.3.0 (Waves 5 e 6)
- `test/emissao.test.ts`: CPF/CNPJ, registro por nível, 15 entradas adversariais (CPF, UF, CEP, campos extras, valor, casas decimais, multa, mensagem com link/e-mail/telefone/quebra de linha, 6 linhas, campo livre), teto padrão e configurável, vencimento passado, seu_numero repetido (ativo e encerrado), prévia completa, corpo exato do POST, token de escrita só na escrita, replay e argumento alterado, multa/juros ausentes e PJ, 5xx com e sem cobrança encontrada, 400, elicitation aceite/recusa, produção sem elicitation, log sem dados pessoais; alterar: campos obrigatórios, teto, situações, prévia antes → depois, PATCH só com o que muda, nada muda, código divergente, 5xx.
- `test/cancelamento.test.ts`: códigos oficiais do motivo.
- Total: 321 testes; mutações 101/101. Teste real no sandbox: ver revisoes/wave-5-6.md.
