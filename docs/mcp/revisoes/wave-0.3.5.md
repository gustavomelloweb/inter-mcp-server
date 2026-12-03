# Revisão da wave v0.3.5 — extrato tolerante a formatos reais do Inter

Data: 03/12/2026 · Revisor: @mcp-chief · Fluxo: `*adicionar-tool` (correção, só no delta)

## Problema
Em produção, toda chamada a `inter_consultar_extrato` devolvia "A API devolveu o extrato num formato inesperado", com qualquer filtro e período (testado em 03/12/2026, inclusive com um Pix de R$ 63,00 recebido direto na conta). As outras tools funcionavam.

Causa: `ExtratoPageSchema` validava `transacoes[]` com `TransacaoSchema` rígido (regex em `idTransacao` e `tipoTransacao`, datas, `max(5000)` nos textos). Um único campo fora do padrão em uma transação derrubava a página inteira. O formato da produção nunca tinha sido visto: o dossiê registrou os campos pelo sandbox (lacuna 1) e os testes usam respostas simuladas. O campo exato não pôde ser identificado nesta sessão (as credenciais de produção ficam na extensão do Claude Desktop e o motivo só ia para o stderr); a partir desta versão o próprio retorno da tool informa o caminho do campo.

## Entregue
- `src/tools/conta.ts`: cada transação é validada sozinha.
  - Essenciais (rígidos): `tipoOperacao` (C/D; aceita crédito/débito por extenso e qualquer caixa) e `valor` (texto ou número). Se falham, só aquela transação fica de fora, com aviso e fora dos totais.
  - Tolerantes: `idTransacao` (texto ou número, ASCII visível), `tipoTransacao` (normalizado para CODIGO_EM_MAIUSCULAS), datas (AAAA-MM-DD ou DD/MM/AAAA), `titulo` e `descricao` (texto ou número). Fora do padrão viram vazio, com aviso.
  - Paginação: números em texto aceitos; `transacoes: null` é página vazia; lista ausente continua erro de contrato.
  - Título e descrição: texto inteiro sanitizado, segredos redigidos em qualquer caixa e só então cortado; id e tipo com segredo viram vazio (correção M-1 da auditoria).
  - Avisos no retorno (Markdown e JSON: `avisos`, `movimentacoesIgnoradas`) e no log (`warn`) só com caminho e motivo.
- `src/output.ts`: `formatIssuePath`, `describeIssue` e `formatIssue`. `UpstreamShapeError` cita até 5 campos (`transacoes[3].tipoTransacao (formato fora do padrão)`), em todas as tools. Motivos montados só com o código do erro e o tipo esperado; nunca a mensagem do Zod nem o valor.

## Achados nesta wave
| # | Achado | Correção |
|---|--------|----------|
| W035-1 | O teste adversarial "extrato: ... chave ecoada" passava sem exercitar a saída: o texto hostil (5.000+ caracteres) estourava o `max(5000)` antigo e a página virava erro. Com o schema tolerante, o segredo ecoado aparecia no título. | Redação de segredos no título e na descrição do extrato; mutação nova prova a proteção. |
| W035-2 | O mesmo padrão vazio existe em `inter_listar_cobrancas`: o nome do pagador tem `max(1000)`, então o teste adversarial da listagem também termina em erro de formato e não renderiza. Fora do escopo desta correção. | Registrado como próximo passo: aplicar a mesma tolerância e redação à listagem de cobranças. |

## Correções pós-auditoria (mesma versão)
A auditoria independente aprovou o delta (sem crítico ou alto) e apontou 5 médios e 5 baixos. Corrigidos nesta versão: M-1 (ordem sanitizar → redigir → cortar, caixa, campos técnicos), M-2 (regex do id), M-3 (aviso de paginação e página cheia sem metadado), M-4 (testes e mutações de tipo e data; `markdownSafe` no tipo), M-5 (sinal, 2 casas, teto), B-1 (`<chave>` no caminho), B-2 (data conferida no calendário), B-3 ("ausente" por `reportInput`), B-5 (textos e evidência de mutação). B-4 fica como próximo passo (listagem de cobranças).

## Correções pós-reauditoria (mesma versão)
A reauditoria (subagente novo) confirmou as correções e aprovou. Corrigidos também N-1 (rodapé de continuação na lista vazia), N-2 (testes e mutações de crédito por extenso, página cheia com ignoradas, tokens ativos, metadado confiável), N-3 (teste adversarial exige saída renderizada), N-4 (segredo disfarçado esvazia o campo) e N-5 (`totalElementos`, "pode haver mais", "na página N").

## Evidência
- Base antes da mudança: `npm run check` verde, 440 testes.
- Depois da correção principal: `npm run check` verde, 452 testes (12 novos: Pix recebido realista, valor texto/número, campos opcionais ausentes, transação malformada no meio da página, valor com dado pessoal sem vazamento, normalização de campos, C/D por extenso, item que não é objeto, página toda ilegível, lista ausente, 3 de mensagem de erro).
- `npm run mutate` (antes da auditoria): 143/143 detectadas.
- Depois das correções da auditoria: `npm run check` verde, 460 testes; `npm run mutate`: 153/153 detectadas (16 novas no total da versão), rodado em 4 lotes por causa do limite de tempo da VM (0-40, 40-80, 80-120, 120-153: todos sem sobrevivente nem mutação desatualizada).

- Final, depois das correções da reauditoria: `npm run check` verde, 467 testes; `npm run mutate`: 160/160 detectadas (22 novas na versão), em 4 lotes de 40.

## Veredicto
Aprovada para auditoria independente (chave 2).
