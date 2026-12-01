# Revisão da Wave 4 — v0.2.0 (inter_cancelar_cobranca)

Data: 01/12/2026 · Revisor: @mcp-chief

## Entregue
- `inter_cancelar_cobranca` (R3), registrada só com `WRITE_LEVEL=high` **e** cliente de escrita presente.
- Motivo montado só de valores fixos (`motivo` + `forma_pagamento`), até 50 caracteres; nenhum texto livre chega ao Inter.
- Pré-checagem por GET: só `A_RECEBER` ou `ATRASADO`; qualquer outra situação recusa sem prévia e sem POST (C12).
- Confirmação: elicitation (padrão e obrigatória em produção) ou prévia + token de uso único atrelado aos argumentos (C11).
- Token de escrita separado (`boleto-cobranca.write`) usado só no POST; leituras continuam com o token de leitura (C14).
- Limitador de pedidos de token compartilhado entre leitura e escrita (4/min somados) em `src/inter-clients.ts` (C15).
- Resultado incerto (5xx/timeout): consulta o estado; se CANCELADO, informa; senão erro "PODE OU NÃO", sem repetir (C13).

## Achados nesta wave
| # | Achado | Correção |
|---|--------|----------|
| W4-1 | Mutação "só com high" não era detectada (o cliente de escrita só existia com high) | Teste com `forceApiWrite` e `WRITE_LEVEL=standard` |
| W4-2 | Mutação "limitador compartilhado" não detectada (fiação em index.ts sem teste) | Fiação extraída para `createInterAuth`, com teste de cota somada |
| W4-3 | **Teste real**: POST /cancelar devolvia 406 porque o Inter só serializa erros em `application/problem+json` e o `Accept` era só `application/json` | `Accept: application/json, application/problem+json` em todas as chamadas, com teste |
| W4-4 | Fixture do sandbox: emissão sem `bairro`/`email` devolvia 500 (sem criar; conferido por listagem antes de tentar de novo) | Fixture completa |
| W4-5 | `sandbox-check` ecoava o confirmation_token | Token omitido na saída |

## Evidência
- `npm run check`: 277 testes verdes, smoke OK; `npm run mutate`: 83/83; `npm audit`: 0 vulnerabilidades.
- Sandbox real (integração "Perfex Velosite"): boleto MCPTEST2 (R$ 2,50, pagador fictício) → prévia com CPF mascarado → token → `Cancelado`. Nova tentativa recusada pela pré-checagem. Boleto 35-1 da homologação do Perfex intocado (segue "A receber").

## Veredicto
Aprovada para testes (chave 1) e auditoria independente (chave 2).
