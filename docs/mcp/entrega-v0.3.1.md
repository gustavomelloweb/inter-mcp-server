# Entrega v0.3.1 — MCP Inter

**Data:** 01/12/2026 · **Commit:** ca5347e (tag v0.3.1) · **Impressão digital:** `7fae920eb263c22087305644d8ee5894efb2de817043d29c957f3108ba04c9b5`

## O que mudou
- `inter_emitir_cobranca` (R2): uma cobrança (boleto + Pix) por chamada, com validação de pagador, teto de valor (padrão R$ 5.000), checagem de seu_numero repetido, mensagem anti-golpe e confirmação humana.
- `inter_alterar_cobranca` (R2): vencimento e/ou valor de cobrança em aberto, com prévia antes → depois.
- `inter_cancelar_cobranca`: envia o código oficial do motivo (PAGODIRETOAOCLIENTE, APEDIDODOCLIENTE, ACERTOS, SUBSTITUICAO).
- Instalador: novo campo "Teto por cobrança (R$)".

## Duas chaves (mesma impressão digital)
| Chave | Resultado |
|------|-----------|
| 1. Testes | 351/351, smoke OK, 108/108 mutações, `npm audit` 0; teste real no sandbox (MCPTEST3 emitido → vencimento alterado → duplicidade recusada → cancelado com APEDIDODOCLIENTE) |
| 2. Auditoria independente | Rodada 1: aprovado com ressalvas (M1–M3, B1–B4, corrigidas; B2 aceita). Rodada 2: **APROVADO** |

## 0.3.1 (sobre a 0.3.0)
- Linhas da mensagem do boleto checadas também juntas; "dominio. com" recusado.
- Busca de seu_numero repetido inclui vencidas ainda pagáveis (até 60 dias); página cheia conta como incompleta.
- Multa e juros enviados com 2 casas.
- Testes: 356/356; mutações: 21/21 nas regras alteradas (as demais sem mudança desde a 0.3.0); auditoria rodada 3: **APROVADO**.

## Ajustes de usabilidade para depois
- U1: "Obrigado." numa linha e "Com carinho" na seguinte é recusado (falso positivo).
- U2: data completa na mensagem (10/12/2026) é recusada por ter 8 dígitos; use "10/12".

## Para usar em produção
1. Integração de produção com "Emitir e cancelar cobranças".
2. Reinstalar o `.mcpb` v0.3.1 com "Nível de escrita" = high e conferir o teto.
3. Primeira emissão real: valor baixo, para você mesmo como pagador, e cancelar em seguida.
4. Nunca "permitir sempre" nas tools de escrita.
