# Revisão das Waves 5 e 6 — v0.3.0 (emitir, alterar, motivo oficial)

Data: 01/12/2026 · Revisor: @mcp-chief

## Entregue
- `inter_emitir_cobranca` (R2): validação de CPF/CNPJ (dígitos), UF, CEP, telefone; teto `INTER_VALOR_MAXIMO` (padrão R$ 5.000); vencimento entre hoje e 2 anos; seu_numero de cobrança ainda válida recusado (busca no último ano, token de leitura); mensagem sem links, e-mails ou números longos; multa/juros omitidos quando ausentes; confirmação humana; resultado incerto → busca pelo seu_numero, nunca repete; log só com seu_numero.
- `inter_alterar_cobranca` (R2): vencimento e/ou valor; pré-checagem (em aberto, código conferido, algo muda); teto; prévia antes → depois; PATCH com token de escrita; alteração registrada para avisar na próxima prévia.
- `inter_cancelar_cobranca`: envia o código oficial (`PAGODIRETOAOCLIENTE`, `APEDIDODOCLIENTE`, `ACERTOS`, `SUBSTITUICAO`); o motivo legível fica só para o usuário.

## Achados nesta wave
| # | Achado | Correção |
|---|--------|----------|
| W5-1 | Mutação "emitir só com high" sobrevivia: a condição `writeLevel !== "high"` era redundante com `isRiskAllowed("R2")` | Condição removida; mutação aponta para `isRiskAllowed` (coberta pelo teste com `forceApiWrite` + standard) |
| W5-2 | Teste real: três execuções seguidas do sandbox-check (cada uma é um processo novo, com tokens novos) bateram no limite de 5 tokens/min do Inter | Comportamento correto (nada enviado, mensagem clara). Em uso normal o processo reaproveita o token |

## Evidência
- `npm run check`: 321 testes verdes, smoke OK (8 leitura, 3 escrita); `npm run mutate`: 101/101; `npm audit`: 0.
- Sandbox real (integração "Perfex Velosite"):
  - MCPTEST3 emitido (R$ 2,50, pagador fictício) → "A receber" na hora, com linha digitável e Pix;
  - vencimento alterado 11/12 → 26/12, refletido na hora;
  - nova emissão com o mesmo seu_numero recusada antes da prévia;
  - cancelado com `APEDIDODOCLIENTE` → "Cancelado".
  - Boleto 35-1 intocado.

## Veredicto
Aprovada para auditoria independente (chave 2).
