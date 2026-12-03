# Auditoria de segurança: inter-mcp-server v0.3.5 (delta)

Independência: subagente (não participou da construção). Duas rodadas: auditoria do delta e reauditoria das correções (seção no fim).

## Rodada 1 — relatório do auditor (sem edição dos achados)

Commit base: 8ae3772c37fb8f4c1cf8f7a3663d28f27032496d + alterações não commitadas — Impressão digital: 098a2bb2a71edb4f1bfb890eee55f50549bcca8098929425d7323a4afc5f06c5

### Evidência executada
| Comando | Resultado |
|---|---|
| `npm run check` | EXIT=0, 452 testes, smoke OK (8 leitura, 3 escrita) |
| `npm audit --audit-level=high` | 0 vulnerabilidades |
| `npm run fingerprint` | 098a2bb2…5c6c5 |
| `mutate extrato` + `mutate "erro de formato"` | 8/8 detectadas |
| `npm run mutate` completo | não terminou no limite de 180 s da VM (a revisão interna declara 143/143) |
| Mutações extras do auditor | detectadas: C/D invertido, id sem regex, descrição sem sanitizar, aviso dos degradados, `tolerante` sem validar. Sobreviveram: regex de tipoTransacao, regex de datas, corte de 5.000 |

### Achados
| ID | Severidade | Local | Achado | Correção proposta | Status |
|---|---|---|---|---|---|
| M-1 | MÉDIO | conta.ts (TextoSchema, redação) | Redação contornável: corte (5.000) → redact → sanitize. Invisíveis removidos depois remontam o segredo; prefixo vaza no corte; UUID em maiúsculas passa; id e tipo sem redação. CHANGELOG dizia "antes do corte". | Sanitizar → redigir (qualquer caixa) → cortar; campos técnicos com segredo descartados; corrigir CHANGELOG | Corrigido |
| M-2 | MÉDIO | conta.ts IdTransacaoSchema | Regex `[\x21-\x7E]{1,120}` deixa passar URL, Markdown e instrução no JSON | `^[A-Za-z0-9._:-]{1,120}$` + teste + mutação | Corrigido |
| M-3 | MÉDIO | conta.ts ExtratoPageSchema / temMais | `.catch(null)` na paginação sem aviso: página cheia aparece como extrato completo | Aviso; sem metadado confiável, página cheia = temMais | Corrigido |
| M-4 | MÉDIO | conta.ts tipo/datas; mutate.mjs | Regex de tipoTransacao e de datas sem teste nem mutação; tipo interpolado cru no Markdown | Testes hostis, mutações, `markdownSafe` no tipo | Corrigido |
| M-5 | MÉDIO | conta.ts ValorSchema | C com valor negativo inverte totais; "1.234" vira 1,23; 1e300 aceito | ≥ 0 (sinal só confirmando D), 2 casas, teto 1e12; fora disso, descartar com aviso | Corrigido |
| B-1 | BAIXO | output.ts formatIssuePath | Chave de `z.record` vinda do upstream entraria no caminho (não alcançável hoje) | Só nomes de campo; resto vira `<chave>` | Corrigido |
| B-2 | BAIXO | conta.ts DataSchema | Sem validação de calendário | `z.iso.date()` | Corrigido |
| B-3 | BAIXO | output.ts describeIssue | "ausente" detectado pelo texto em inglês do Zod | `reportInput` + `issue.input === undefined` | Corrigido |
| B-4 | BAIXO | adversarial (listagem de cobranças) | Teste da listagem passa sem renderizar (`max(1000)` no nome) | Mesma tolerância na listagem | Aceito para a próxima versão (fora do escopo desta correção) |
| B-5 | BAIXO | CHANGELOG, revisão | Texto da redação divergente; 143/143 não conferido | Corrigir texto, anexar evidência do mutate | Corrigido |

Pontos sem achado (do auditor): avisos, log e erro só com caminho e motivo; tipoOperacao rígido e mapeamento C/D correto; totais em centavos só com transações válidas; título e descrição sanitizados e com markdownSafe; texto gigante limitado também pelo MAX_RESPONSE_BYTES; nenhuma dependência nova.

### Lethal Trifecta
Sem mudança estrutural. Dados privados (saldo, extrato, pagadores) + texto não confiável (Pix/TED, pagador) + ação externa no servidor (emitir, alterar, cancelar) mitigada por WRITE_LEVEL=high, elicitation em produção e prévia. A tool alterada continua R0 e sem canal de saída; mais texto de terceiros chega ao modelo porque páginas que antes falhavam agora renderizam, com as mesmas defesas.

### Veredicto da rodada 1
Chave 2: aprovada (nenhum crítico ou alto).

## Correções aplicadas depois da rodada 1
Evidência: `npm run check` verde (460 testes, smoke OK); `npm run mutate` 153/153 (lotes 0-40, 40-80, 80-120, 120-153); impressão digital d810852eba698ec3dfe999aa60f3ad5de63b9fa0febf10a372c1a0425c1ed368.

## Rodada 2 — reauditoria das correções (subagente novo, sem edição dos achados)

Impressão digital medida: d810852eba698ec3dfe999aa60f3ad5de63b9fa0febf10a372c1a0425c1ed368 (a mesma declarada).

### Evidência executada
| Comando | Resultado |
|---|---|
| `npm run check` | EXIT=0, 460 testes, smoke OK |
| `npm audit --audit-level=high` | 0 vulnerabilidades |
| `mutate extrato` / `mutate "erro de formato"` | 16/16 e 2/2 |
| Mutação completa (2 lotes, cópia em /tmp) | 153/153, nenhuma desatualizada ou por tempo |
| 21 mutações extras do auditor | 15 detectadas; 6 sobreviveram (4 = falta de teste, N-2; 2 sem efeito observável) |
| Sondagens: segredo (16 variantes × 3 segredos × 4 campos × Markdown/JSON + log), reportInput, sinal e valor (15 casos), paginação (A-J) | Sem vazamento de valor; achados abaixo |

### Situação dos achados da rodada 1
M-1 a M-5, B-1, B-2, B-3: CONFIRMADAS. B-5: confirmada com ressalva (contagem "16 novas" contra 15; teste adversarial sem asserção positiva, ver N-3). B-4: não corrigido (aceito para a próxima versão; reproduzido).

### Achados novos
| ID | Severidade | Local | Achado | Correção proposta | Status |
|---|---|---|---|---|---|
| N-1 | MÉDIO | conta.ts, retorno de lista vazia no render | Página com continuação e todas as transações descartadas: o Markdown diz "Nenhuma movimentação legível" sem o "chame de novo com pagina=1" (o JSON estava certo) | Incluir o rodapé no retorno vazio; falar da página | Corrigido |
| N-2 | BAIXO | testes / mutate | Sem teste: crédito por extenso → entrada; página cheia contando ignoradas; tokens ativos na redação; totalPaginas evitando o falso "pode haver mais" | 4 testes + 4 mutações | Corrigido |
| N-3 | BAIXO | adversarial.test.ts | Teste do extrato passava mesmo com toda chamada em erro de formato (só ausências) | `isError` falso + asserções positivas | Corrigido |
| N-4 | BAIXO | conta.ts texto livre | Segredo disfarçado (espaços, NBSP, sem hífen, fullwidth, acento combinante, percent-encoding) passava no título/descrição | `contemSegredo` com NFKD sem marcas e percent-decoding no texto; campo esvaziado com aviso | Corrigido |
| N-5 | BAIXO | conta.ts paginação e mensagens | Só `totalElementos` → falso "não informou"; "Atenção ... conferir" junto com "Há mais"; página vazia > 0 falando do período | `totalElementos` como metadado; rodapé "Pode haver mais" na presunção; "na página N" | Corrigido |

Informativos do auditor: contagem de mutações no CHANGELOG (corrigida para 22 novas, 160 executadas); `markdownSafe` no tipo e `.slice(0, 5000)` mantidos como redundância; `tipoTransacao` limitado a 60 caracteres `[A-Z0-9_]` (classe já existente); `formatIssuePath` com chaves alfanuméricas de até 41 caracteres sem `z.record` explorável hoje; `reportInput` sem caminho até mensagem, aviso ou log.

### Veredicto da rodada 2
VEREDICTO: APROVADO. Chave 2: aprovada.

## Correções aplicadas depois da rodada 2
N-1 a N-5 corrigidos com testes e mutações próprias. Não houve rodada 3: nenhum achado crítico ou alto em nenhuma rodada, e cada correção tem teste e mutação detectada. Evidência final em `docs/mcp/revisoes/wave-0.3.5.md`.

## Riscos aceitos
- B-4: a listagem de cobranças ainda derruba a página com nome do pagador acima de 1.000 caracteres, e o teste adversarial dela não renderiza a saída. Próxima versão.
- A causa exata em produção não foi observada nesta sessão; o retorno da tool passa a citar o campo, para confirmação na primeira chamada real.

Impressão digital final (código entregue): 43e47141213bd3b18a9a43ca10ed4e8492dd0f8d8aa4b262f6a56ec6fcab38b5
