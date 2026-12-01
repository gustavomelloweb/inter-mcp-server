# Revisão da Wave 2 — cobranças

Data: 2026-12-01 · Revisor: @mcp-chief

## Evidência (check + audit)
- `npm run check`: 194 testes, build e smoke OK ("tools: 6 de leitura, 0 de escrita").
- `npm audit --audit-level=high`: 0 vulnerabilidades.
- `npm run mutate -- cobranças`: 5/5 detectadas (CPF mascarado, limite de 366 dias, Markdown seguro, UUID na entrada, Pix só ASCII).
- **Chamada real no sandbox**: as 3 tools responderam ok (0,2 a 2,7 s).
  - `inter_resumir_cobrancas`: 23 cobranças em nov–dez, R$ 2.142,50; bate com o sumário bruto da Wave 0.
  - `inter_listar_cobrancas`: ordenação por valor decrescente, paginação de 6 páginas e filtro A_RECEBER em JSON.
  - `inter_consultar_cobranca`: multa de 5% e mora de 5%, Pix recebido, linha digitável e Pix copia e cola.

## Correção (QA)
- As tools seguem os contratos. Argumentos em linguagem do usuário (`filtrar_por: vencimento|emissao|pagamento`, `ordenar_por: valor|...`, `ordem: asc|desc`). No handler, viram os nomes oficiais: `filtrarDataPor`, `ordenarPor`, `tipoOrdenacao`, `paginacao.paginaAtual` e `paginacao.itensPorPagina` (teste confere a query inteira).
- O formato real do Inter vem verificado na Wave 0: itens aninhados (`cobranca`/`boleto`/`pix`) e valores como texto ou número.
- Situações têm rótulo em português ("Vencido (a receber)" para ATRASADO).
- O período aceita datas futuras (vencimentos a receber) e é limitado a 366 dias.
- Testes novos (`test/cobrancas.test.ts`, 25 testes): mapeamento de filtros, 6 entradas inválidas, nome malicioso do pagador, UUID inválido na entrada e na resposta, 404, Pix com caractere de controle, sumário somado em centavos.

## Segurança (itens tocados)
- **C9**: CPF mascarado na listagem (`***.456.789-**`); o completo só no detalhe de um registro. Linha digitável e Pix ficam fora da listagem.
- **C5**: nome, e-mail e endereço do pagador são sanitizados e passam por `markdownSafe`. O Pix copia e cola é validado como ASCII imprimível de até 600 caracteres.
- **Entrada**:
  - o código da cobrança precisa ser UUID, o que impede travessia de caminho (`../saldo`, `<código>/pdf`) antes da chamada;
  - "seu número" aceita só `[A-Za-z0-9._/-]{1,15}`;
  - o nome do pagador aceita uma linha só, sem invisíveis;
  - CPF/CNPJ vira só dígitos.
- **C8**: no máximo 100 itens por página; nenhuma tool percorre páginas sozinha.

## Melhorias
- **Registrada:** a listagem do Inter não traz `valorTotalRecebido` para cobranças A_RECEBER. A saída mostra `null`, o que está correto.

## Veredicto: aprovada
