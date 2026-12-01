# Entrega v0.3.0 — MCP Inter

**Data:** 01/12/2026 · **Commit:** 2bfcdde (tag v0.3.0) · **Impressão digital:** `e74cd9a0ceaddad8c89ac6ae2cace38641d2e50e1e674e01275d3804dbacc56c`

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

## Pendências para a 0.3.1 (baixas)
N1 telefone/domínio dividido entre linhas da mensagem; N2 cobrança vencida emitida há mais de 1 ano fora da busca de duplicidade; N3 página cheia sem indicação de última página e arredondamento de multa/juros.

## Para usar em produção
1. Integração de produção com "Emitir e cancelar cobranças".
2. Reinstalar o `.mcpb` v0.3.0 com "Nível de escrita" = high e conferir o teto.
3. Primeira emissão real: valor baixo, para você mesmo como pagador, e cancelar em seguida.
4. Nunca "permitir sempre" nas tools de escrita.
