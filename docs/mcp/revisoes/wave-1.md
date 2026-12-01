# Revisão da Wave 1 — posição financeira e diagnóstico

Data: 2026-12-01 · Revisor: @mcp-chief

## Evidência (check + audit)
- `npm run check`: typecheck, lint, 171 testes, build e smoke OK ("tools: 3 de leitura, 0 de escrita").
- `npm audit --audit-level=high`: 0 vulnerabilidades.
- `npm run mutate`: 50/50 mutações detectadas. Inclui 6 novas das tools desta wave e 3 do fluxo de confirmação. Essas 3 eram cobertas pelos testes das tools demo e ganharam testes diretos em `guards.test.ts`, para seguirem valendo até a v0.2.
- `grep TODO(scaffold)|@scaffold-demo`: vazio. Tools demo e o teste delas foram removidos.
- **Chamada real no sandbox** (`scripts/sandbox-check.mjs`, cliente MCP via stdio):
  - `inter_verificar_configuracao`: pronto, certificado até 30/12/2026, escopos de leitura;
  - `inter_consultar_saldo`: com e sem data;
  - `inter_consultar_extrato`: Markdown e JSON, com filtros de saída e PIX, paginação de 248 páginas.

  Todas responderam ok, de 0,2 a 1,8 s.

## Correção (QA)
- As 3 tools seguem os Tool Contracts do dossiê. Entradas usam `z.strictObject`, todo campo tem `.describe()` e as descrições dizem quando usar a tool irmã, com exemplos.
- Os valores do Inter chegam como número ou texto (lacuna 1); `UpstreamMoneySchema` aceita os dois e arredonda para centavos.
- O período do extrato é validado antes de chamar a API (início ≤ fim, até 90 dias, sem data futura). O saldo recusa data futura e anterior a 5 anos.
- O extrato soma os totais da página em centavos inteiros. Os `detalhes` variáveis do Inter ficam fora da saída.
- **Desvio do contrato (melhoria):**
  - nomes de argumentos em português de usuário (`data_inicio`, `tipo: entradas|saidas`, `itens_por_pagina`);
  - o mapeamento para `dataInicio`, `tipoOperacao` C/D e `tamanhoPagina` acontece no handler.
- Testes novos (`test/conta.test.ts`, 23 testes): sucesso, filtros mapeados, período inválido, data futura, resposta fora do contrato, limite de caracteres e texto malicioso de terceiros (link, imagem, título e invisível neutralizados). O diagnóstico é testado em quatro situações: certificado ruim, token recusado, escopo excessivo e escopo faltando.

## Segurança (itens tocados)
- **C2**: alerta de escopo que move dinheiro, testado. A limitação (o Inter só devolve os escopos pedidos) aparece na própria saída do diagnóstico.
- **C3**: o diagnóstico não mostra client id, secret, token, conta completa nem caminho dos arquivos. Teste procura cada um desses valores.
- **C5**: título e descrição do extrato passam por `sanitizeExternalText` e `markdownSafe`, com aviso "vêm de terceiros". Testado com injeção.
- **C8**: no máximo 100 itens por página e 90 dias no extrato. Nenhuma tool percorre páginas sozinha.
- Nenhuma tool de escrita. O smoke confirma que, mesmo com WRITE_LEVEL=high, não há tool de escrita.

## Melhorias
- **Aplicada:** `scripts/sandbox-check.mjs` (chamada real via cliente MCP, recusa produção). Serve às avaliações e à verificação final.
- **Registrada:** no sandbox, o extrato devolve datas fictícias de 2023 para qualquer período. É limitação do ambiente do Inter, não do MCP. As avaliações não devem depender de datas do extrato.

## Veredicto: aprovada
