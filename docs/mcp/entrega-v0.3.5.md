# Entrega v0.3.5 — extrato em produção

Data: 03/12/2026 · Fluxo: `*adicionar-tool` (correção) · Impressão digital: 43e47141213bd3b18a9a43ca10ed4e8492dd0f8d8aa4b262f6a56ec6fcab38b5

## O que muda para o usuário
- `inter_consultar_extrato` volta a funcionar em produção: cada transação é validada sozinha; só `tipoOperacao` e `valor` são essenciais.
- Movimentação fora do formato não derruba as outras: fica de fora com aviso que cita o campo (ex.: `transacoes[3].valor`), nunca o conteúdo.
- Qualquer erro de formato, em qualquer tool, diz qual campo falhou.

## Duas chaves
- Chave 1 (testes): `npm run check` verde, 467 testes (27 novos); `npm run mutate` 160/160 (22 novas); `npm audit` 0.
- Chave 2 (auditoria independente): duas rodadas por subagentes diferentes, ambas aprovadas, sem crítico ou alto. Médios e baixos corrigidos, exceto B-4. Ver `auditoria-v0.3.5.md`.

## Riscos residuais
- Causa exata da produção não observada (credenciais ficam na extensão do Claude Desktop). Conferir os avisos da primeira chamada real.
- B-4: listagem de cobranças com nome do pagador acima de 1.000 caracteres ainda vira erro de formato. Próxima versão.
- `inter_cancelar_cobranca` continua bloqueada sem elicitation (trava de segurança, não alterada).

## Instalação
Pacote `inter-mcp-server-v0.3.5.mcpb` (Claude Desktop > Configurações > Extensões > instalar por cima da 0.3.4; a configuração é mantida).

## Validação em produção (03/12/2026, 14:11, v0.3.5 instalada no Claude Desktop)
- Extrato de 03/12 (sem filtro): 1 entrada Pix de R$ 63,00 exibida.
- 25/11 a 03/12, só saídas: 2 Pix enviados (R$ 469,30 no total) exibidos.
- 01/12 a 03/12, entradas + PIX, JSON: 1 movimentação, `movimentacoesIgnoradas: 0`.
- Causa confirmada pelo aviso da própria tool: `transacoes[n].idTransacao` fora do formato em todas as transações reais. O regex antigo do id (`[A-Za-z0-9_-]{1,80}`) derrubava a página inteira; agora o id aparece vazio e o resto é exibido. O formato real do id ainda não é conhecido (o aviso não mostra valores, por desenho).
