# Plano do delta: inter-mcp-server v0.2.0
Status: confirmado em 2026-12-01 (Gustavo: "Sim, confirmo"; teste real no sandbox autorizado: criar e cancelar 1 boleto MCPTEST1).

## Resumo
- Nova tool `inter_cancelar_cobranca` (R3), visível só com `WRITE_LEVEL=high`.
- Confirmação humana sempre: elicitation em produção; em sandbox, elicitation ou prévia + token.
- Token de escrita separado, com limitador de token compartilhado.
- Transporte stdio, sem mudança.

## Wave 4: cancelar e dar baixa
- **Entregas:**
  - `src/inter-auth.ts`: limitador compartilhado entre provedores (C15);
  - `src/index.ts`: provedor e cliente de escrita só com WRITE_LEVEL=high (C14);
  - `src/tools/cancelamento.ts`: a tool (C11, C12, C13, C16);
  - `.mcpb`: novo campo "Nível de escrita" (none/high, padrão none).
- **Testes:**
  - pré-checagem (situação errada recusa sem POST);
  - prévia completa;
  - token: prévia sem POST, execução com token, replay recusado, argumento alterado recusado;
  - elicitation: aceite executa uma vez; recusa e `confirm=false` não executam; produção sem suporte bloqueia;
  - motivo montado e dentro de 50 caracteres; `forma_pagamento` obrigatória só com `pago_por_outro_meio`;
  - 202 seguido de nova consulta; 5xx e timeout inconclusivos, sem repetir;
  - token de escrita usado só no POST; WRITE_LEVEL=none sem a tool;
  - mutações das proteções novas.
- **Teste real no sandbox:** criar **1 boleto de teste** no sandbox por script (fora do MCP, seu número "MCPTEST1", R$ 2,50, pagador fictício do sandbox) e cancelá-lo pela tool nova com prévia + token. O boleto 35-1 da homologação do Perfex **não** é tocado.
- **Aceite:** check, audit e mutate verdes; cancelamento real no sandbox confirmado como CANCELADO; revisão da wave aprovada.

Fases fixas: testes (chave 1), auditoria independente do delta (chave 2), versão 0.2.0 (README, CHANGELOG, .mcpb), entrega.

## Fora de escopo
- Cancelamento em lote.
- Marcar como recebido (não existe na API).
- Emitir e editar (v0.3).

## Riscos residuais
- Se o Claude Desktop não oferecer confirmação direta (elicitation), o cancelamento fica **bloqueado em produção**. Para liberar é preciso declarar `CONFIRMATION_MODE=token`, aceitando que a aprovação dependa do pedido de permissão do cliente.
- Cancelar pelo MCP um boleto emitido por outro sistema deixa esse sistema desatualizado até a próxima conferência dele.
