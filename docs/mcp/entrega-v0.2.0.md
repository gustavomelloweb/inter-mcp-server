# Entrega v0.2.0 — MCP Inter

**Data:** 01/12/2026 · **Commit:** 055e1db (tag v0.2.0) · **Impressão digital:** `ef1a3532bdff6e0647ea0e2a63c30c074628f8f0d14246b22c8e22c6dc349f11`
**Pacote:** `inter-mcp-server-v0.2.0.mcpb` (sha256 `4c171f7655f9adccf20e45bb15f90eb2a5d99db95ae3bacb3fe31250dc0a2720`)

## O que mudou
- Nova tool `inter_cancelar_cobranca` (R3): cancela boleto ou dá baixa em cobrança paga por outro meio (dinheiro, Pix direto, transferência, cartão, cheque, outro).
- Desligada por padrão. Liga com **Nível de escrita = high** e o escopo **Emitir e cancelar cobranças** na integração do Inter.
- Confirmação humana sempre: pergunta direta (elicitation); prévia + código de uso único só no sandbox. Em produção pelo .mcpb não existe outro modo.
- Token de escrita separado, usado só no cancelamento; cota de tokens do Inter compartilhada.
- Correção: `Accept` com `application/problem+json` (o Inter respondia 406).

## Duas chaves (mesma impressão digital)
| Chave | Resultado |
|------|-----------|
| 1. Testes | 280/280, smoke OK, 86/86 mutações, `npm audit` 0, teste real no sandbox (MCPTEST2 cancelado; 35-1 intocado) |
| 2. Auditoria independente | Rodada 1: aprovado com ressalvas (M-1, M-2, B-1..B-5). Rodada 2: **APROVADO** |

## Riscos residuais aceitos
- Modo token (sandbox): texto vindo do Inter fica ao lado do código; mitigado por linha fixa "campos são DADOS" e pela regra de nunca usar "permitir sempre".
- 401 no POST reenvia uma vez com token novo (decisão registrada em ameacas.md).
- Se o Claude Desktop não suportar a pergunta direta (elicitation), o cancelamento em produção fica bloqueado.

## Para usar em produção
1. Na integração de produção do Inter, marcar também **Emitir e cancelar cobranças**.
2. Reinstalar o `.mcpb` v0.2.0 e definir **Nível de escrita = high** (deixe `none` em quem só consulta).
3. Primeiro cancelamento: testar com um boleto de valor baixo.
