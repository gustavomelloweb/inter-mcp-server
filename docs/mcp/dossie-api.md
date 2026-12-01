# API Surface Dossier: Banco Inter (API PJ)

Data: 2026-12-01 · Responsável: @api-cartographer

## Fontes (oficiais, lidas em 2026-12-01)
- Cobrança v3 (Boleto com Pix): https://developers.inter.co/references/cobranca-bolepix
- Banking v2 (extrato, saldo): https://developers.inter.co/references/banking
- Autenticação OAuth: https://developers.inter.co/references/token
- Sandbox: https://developers.inter.co/sandbox

A Boleto V2 foi descontinuada em 04/05/2026 (aviso no topo da referência de cobrança). Só a Cobrança v3 é usada.

Comportamento observado na integração real do módulo Perfex da Velosite (sandbox e produção, nov/2026). É **evidência complementar**, não fonte: (a) resposta de listagem logo após a emissão; (b) 429 após cerca de 10 emissões/min; (c) sandbox só responde em dias úteis, 8h–20h; (d) HTTP 500 esporádico em GET de cobrança, resolvido no retry.

## Autenticação
- **mTLS obrigatório** em todas as chamadas (inclusive o token), com certificado (.crt) e chave (.key) emitidos ao criar a integração no Internet Banking. O certificado de sandbox vale 30 dias; o de produção, 1 ano (validade lida do próprio certificado: notAfter).
- **OAuth2 client credentials**: `POST /oauth/v2/token`, `application/x-www-form-urlencoded`, campos `client_id`, `client_secret`, `grant_type=client_credentials`, `scope` (vários escopos separados por espaço).
- Resposta: `access_token`, `token_type`, `expires_in`, `scope`. O token vale 60 minutos e deve ser reutilizado.
- **Rate limit do token: 5 chamadas/min.** Cache de token é obrigatório.
- Chamadas usam `Authorization: Bearer <access_token>`.
- Cabeçalho opcional `x-conta-corrente`: só números com dígito, sem zeros à esquerda. Necessário quando a integração tem mais de uma conta.

### Escopos usados
| Escopo | Uso | Versão |
|---|---|---|
| `extrato.read` | saldo, extrato | v0.1 |
| `boleto-cobranca.read` | listar, consultar, sumário, PDF, webhook (GET), callbacks | v0.1 |
| `boleto-cobranca.write` | cancelar (v0.2), emitir e editar (v0.3) | futuro |

## Ambientes
| Ambiente | URL base |
|---|---|
| Sandbox | `https://cdpj-sandbox.partners.uatinter.co` |
| Produção | `https://cdpj.partners.bancointer.com.br` |

Os caminhos começam em `/oauth/v2`, `/banking/v2` e `/cobranca/v3`, então a URL base fica sem caminho.

No sandbox, extrato e saldo devolvem dados fictícios, que servem só para validar a requisição.

## Paginação
- Cobranças: `paginacao.paginaAtual` (padrão 0), `paginacao.itensPorPagina` (padrão 100, máximo 1000). A resposta traz `totalPaginas`, `totalElementos`, `primeiraPagina`, `ultimaPagina`, `numeroDeElementos` e `cobrancas[]`.
- Extrato completo: `pagina` (padrão 0) e `tamanhoPagina` (padrão 50, máximo 10.000). O modo scroll (`scrollEnabled`, `scrollId`) não é usado: só um scroll ativo por conta, e ele expira em 6 minutos. A resposta traz `totalPaginas`, `totalElementos`, `ultimaPagina`, `primeiraPagina`, `tamanhoPagina`, `numeroDeElementos` e `transacoes[]`.
- Callbacks do webhook: `pagina` (padrão 0), `tamanhoPagina` (de 10 a 50).

## Limites
| Operação | Limite documentado |
|---|---|
| Token | 5/min |
| Cobranças: listar, consultar, sumário, PDF | 120/min (a página também mostra 10/min; tratar 10/min como o pior caso) |
| Extrato, extrato completo, saldo | 10/min |
| Webhook (GET) | 5/min |
| Callbacks (GET) | 10/min |

A documentação não cita `Retry-After`. O servidor faz no máximo 2 tentativas em 429/5xx de leitura, com espera crescente, e avisa o modelo para não insistir.

## Formato de erro
Corpo `application/json` ou `application/problem+json`, com `title`, `detail`, `timestamp`, `status` (às vezes) e `violacoes[]` (lista de objetos com a razão por campo). Status usados: 400, 403, 404, 500, 503 e 504.

## Idempotência
- Leituras: idempotentes.
- Emissão (v0.3): o Inter monta uma chave de idempotência com `seuNumero` + `valorNominal` + `dataVencimento` + `cpfCnpj`, que vale por 30 minutos. Equivale a `body-field` sobre `seuNumero`.
- Cancelamento (v0.2): resposta 202 (assíncrono). Para saber se foi aplicado, consulte a cobrança e confira se `situacao` = `CANCELADO`.

## Lacunas e verificação no sandbox (Wave 0)
Verificado em 2026-12-01 com a integração de sandbox "Perfex Velosite" (o Sandbox permite UMA integração ativa por conta; decisão do Gustavo: usar a existente). Resultados no fim desta seção.

1. Campos de cada item de `transacoes[]` (extrato completo): a documentação não expande o exemplo. Verificar no sandbox e mapear só campos estáveis (data, tipo C/D, valor, título/descrição, tipo de transação).
2. Período máximo da listagem de cobranças: não documentado. Limitar a 366 dias e verificar.
3. Escopos realmente concedidos à integração de sandbox atual (criada em 30/11/2026, válida até 30/12/2026): verificar com um pedido de token só de leitura.
4. Formato do `scope` devolvido no token (para a tool de diagnóstico).
5. Se `x-conta-corrente` vazio é aceito em integração de conta única (esperado: omitir o cabeçalho).

### Resultado da verificação (2026-12-01, sandbox)
- **Ping**: `GET cobranca/v3/cobrancas/sumario` com HTTP 200 em cerca de 2,1 s. Certificado válido até 2026-12-30.
- **Lacuna 1** (itens do extrato completo):
  - campos: `idTransacao`, `dataInclusao` (data e hora), `dataTransacao` (AAAA-MM-DD), `tipoTransacao`, `tipoOperacao` (C/D), `valor` (**string**, ex.: "180.0"), `titulo`, `descricao`;
  - `detalhes` é um objeto variável conforme o tipo (ex.: `dataVencimento`, `nossoNumero`, `codBarras`), por isso fica fora da saída.
  - O extrato simples (`/banking/v2/extrato`) devolve tudo sem paginação (1.237 itens no sandbox). Confirma a escolha do extrato completo paginado.
- **Valores numéricos**:
  - chegam como **string** na listagem de cobranças (`valorNominal`, `valorTotalRecebido`) e no extrato;
  - chegam como **number** no detalhe da cobrança (`valorNominal`), no saldo e no sumário.

  Os schemas aceitam os dois formatos e convertem para número.
- **Listagem de cobranças**: cada item vem aninhado como `{ cobranca: {...}, boleto: {...}, pix: {...} }`, igual ao detalhe. O pagador na listagem traz só `nome` e `cpfCnpj`.
- **Saldo**: sem data, devolve `disponivel`, `bloqueadoCheque`, `bloqueadoJudicialmente`, `bloqueadoAdministrativo` e `limite`, sem `dataReferencia`. Com `dataSaldo`, devolve só `disponivel`.
- **PDF**: `{ pdf: <base64> }`. O conteúdo decodificado começa com `%PDF-` (cerca de 69 KB).
- **Webhook**: `{ webhookUrl, criacao, atualizacao }`. Os **callbacks** devolveram HTTP 500 ("Erro desconhecido") no sandbox. A tool trata o erro e informa; reavaliar em produção.
- **Lacuna 3/4 (escopos)**: o token devolve **só os escopos pedidos** (`extrato.read boleto-cobranca.read`), não todos os da integração. Por isso o **controle C2 não consegue detectar** escopos a mais pela resposta do token. Mitigação: o diagnóstico informa essa limitação, e o README e o guia orientam a criar a integração de produção só com os escopos de leitura.
- **Lacuna 5**: sem `x-conta-corrente`, a integração de conta única funciona (o cabeçalho é omitido).
- **Lacuna 2** (período máximo da listagem): uma consulta de 2 meses funcionou. Mantido o limite de 366 dias.
- **Fixtures**: o sandbox já tem 23 cobranças da homologação do Perfex (RECEBIDO, CANCELADO, A_RECEBER). O script de fixture com escopo de escrita **não é necessário**. Nenhum escopo de escrita é usado em nenhum ponto da v0.1.

## Constantes do servidor (src/constants.ts)
- `API_BASE_URLS`: sandbox `https://cdpj-sandbox.partners.uatinter.co`, produção `https://cdpj.partners.bancointer.com.br`.
- **Autenticação**: o template usa chave estática (`authHeaders(apiKey)`). O Inter exige mTLS e um token OAuth. Mudança necessária (Wave 0):
  - novo módulo `src/inter-auth.ts`: carrega certificado e chave do disco, cria um `undici.Agent` com `connect: { cert, key }`, pede o token com os escopos de leitura e guarda em memória até 5 min antes de vencer. Em 401 renova uma única vez;
  - o `http-client` passa a receber o `dispatcher` mTLS e um provedor de token, em vez de `apiKey`. Todas as proteções do template ficam (validação de caminho, limite de bytes, retry só em leitura, classificação de escrita, redação de segredos).
- `API_KEY_ENV`: substituído por `INTER_CLIENT_ID`, `INTER_CLIENT_SECRET`, `INTER_CERT_PATH`, `INTER_KEY_PATH` e, opcional, `INTER_CONTA_CORRENTE`. `validateApiKeyForEnv`: confere que certificado e chave existem, são legíveis só pelo dono (aviso se as permissões forem abertas) e que o certificado não venceu.
- `PING_PATH`: `cobranca/v3/cobrancas/sumario`, com `PING_QUERY` de `dataInicial` = `dataFinal` = hoje (barato, só leitura).
- `RETRY_POLICY`: `retryStatuses` [429, 500, 502, 503, 504]; `maxAttempts` 2; `waitHeaders` ["retry-after"]; orçamento total de 20 s.
- `IDEMPOTENCY`: `{ kind: "body-field", field: "seuNumero" }` (só importa na v0.3).
- `WRITE_INCONCLUSIVE_STATUSES`: [408, 409] (só importa na v0.2+).
- `extractUpstreamErrorDetail`: `title` + `detail` + até 3 itens de `violacoes` (campo: razão).
- `SERVICE_TIMEZONE`: America/Sao_Paulo.

## Catálogo do MVP (v0.1.0)
| Tool | Risco | WRITE_LEVEL | Idempotente | Endpoint | Escopo |
|---|---|---|---|---|---|
| `inter_verificar_configuracao` | R0 | none | sim | `POST /oauth/v2/token` (só leitura de escopos) | — |
| `inter_consultar_saldo` | R0 | none | sim | `GET /banking/v2/saldo` | extrato.read |
| `inter_consultar_extrato` | R0 | none | sim | `GET /banking/v2/extrato/completo` | extrato.read |
| `inter_listar_cobrancas` | R0 | none | sim | `GET /cobranca/v3/cobrancas` | boleto-cobranca.read |
| `inter_consultar_cobranca` | R0 | none | sim | `GET /cobranca/v3/cobrancas/{codigoSolicitacao}` | boleto-cobranca.read |
| `inter_resumir_cobrancas` | R0 | none | sim | `GET /cobranca/v3/cobrancas/sumario` | boleto-cobranca.read |
| `inter_salvar_pdf_cobranca` | R0 | none | sim | `GET /cobranca/v3/cobrancas/{codigoSolicitacao}/pdf` | boleto-cobranca.read |
| `inter_consultar_webhook` | R0 | none | sim | `GET /cobranca/v3/cobrancas/webhook` e `GET .../webhook/callbacks` | boleto-cobranca.read |

São 8 tools, dentro da faixa de 5 a 12.

## Tool Contracts

### inter_verificar_configuracao
- **Descrição**: mostra se o MCP está pronto. Informa:
  - ambiente (sandbox/produção);
  - conta corrente configurada (mascarada);
  - escopos que o Inter concedeu;
  - validade do certificado (dias restantes);
  - WRITE_LEVEL.

  Use primeiro quando algo falhar.
- **Entrada**: nenhuma.
- **Saída**: `{ ambiente, contaCorrente: "****1234" | null, escoposConcedidos[], certificado: { validoAte, diasRestantes }, writeLevel }`. Nunca devolve client id, secret, token ou caminho completo dos arquivos.
- **Texto livre externo**: nenhum.
- **Risco**: R0. Pede um token (consome 1 das 5/min). Reaproveita o token do cache quando houver.

### inter_consultar_saldo
- **Descrição**: saldo da conta: disponível, bloqueados e limite. Se receber uma data, devolve só o saldo disponível daquele dia.
- **Entrada**: `data?` (AAAA-MM-DD, não futura, até 5 anos atrás).
- **Saída**: `{ dataReferencia, disponivel, bloqueadoCheque?, bloqueadoJudicialmente?, bloqueadoAdministrativo?, limite? }` em reais (número com 2 casas), com uma versão em texto pt-BR.
- **Texto livre externo**: nenhum.
- **Risco**: R0.

### inter_consultar_extrato
- **Descrição**: movimentações (entradas e saídas) de um período de até 90 dias, com filtro por tipo de operação e de transação. Paginado.
- **Entrada**:
  - `dataInicio`, `dataFim` (AAAA-MM-DD; fim ≥ início; no máximo 90 dias; não futuras);
  - `tipoOperacao?` (`C` entrada | `D` saída);
  - `tipoTransacao?` (PIX, CAMBIO, ESTORNO, INVESTIMENTO, TRANSFERENCIA, PAGAMENTO, BOLETO_COBRANCA, OUTROS);
  - `pagina?` (≥ 0, padrão 0);
  - `tamanhoPagina?` (1 a 100, padrão 50).
- **Saída**: `{ pagina, totalPaginas, totalElementos, ultimaPagina, transacoes: [{ data, tipoOperacao, tipoTransacao, valor, titulo, descricao }], totais: { entradas, saidas } da página }`.
- **Texto livre externo**: `titulo` e `descricao` (podem conter nome e mensagem de quem pagou ou recebeu; não confiável).
- **Risco**: R0.

### inter_listar_cobrancas
- **Descrição**: lista cobranças (boleto + Pix) de um período, por data de vencimento, emissão ou pagamento. Filtros: situação, pagador, CPF/CNPJ, seu número e tipo.
- **Entrada**:
  - `dataInicial`, `dataFinal` (AAAA-MM-DD; no máximo 366 dias);
  - `filtrarDataPor?` (VENCIMENTO | EMISSAO | PAGAMENTO);
  - `situacao?` (enum oficial);
  - `pessoaPagadora?` (até 100 caracteres);
  - `cpfCnpjPessoaPagadora?` (só dígitos, 11 ou 14);
  - `seuNumero?` (até 15);
  - `tipoCobranca?` (SIMPLES | PARCELADO | RECORRENTE);
  - `ordenarPor?` e `tipoOrdenacao?` (enums oficiais);
  - `pagina?` (≥ 0);
  - `itensPorPagina?` (1 a 100, padrão 50).
- **Saída**:
  - `{ pagina, totalPaginas, totalElementos, ultimaPagina, cobrancas: [...] }`;
  - cada cobrança: `{ codigoSolicitacao, seuNumero, situacao, dataEmissao, dataVencimento, valorNominal, valorTotalRecebido?, dataSituacao?, origemRecebimento?, pagador: { nome, cpfCnpj mascarado se CPF } }`.
- **Texto livre externo**: `pagador.nome`.
- **Risco**: R0.

### inter_consultar_cobranca
- **Descrição**: detalhe de uma cobrança pelo código do Inter: situação, valores, multa, mora, descontos, pagador, linha digitável, código de barras e Pix copia e cola.
- **Entrada**: `codigoSolicitacao` (UUID).
- **Saída**:
  - cobrança completa (CPF do pagador por inteiro, porque é consulta de um registro só);
  - boleto: `nossoNumero`, `linhaDigitavel`, `codigoBarras`;
  - pix: `txid`, `pixCopiaECola`.
- **Texto livre externo**: nome, endereço e e-mail do pagador; mensagens do boleto.
- **Risco**: R0.

### inter_resumir_cobrancas
- **Descrição**: totais por situação (quantidade e valor) num período. Mais barato que listar quando a pergunta é "quanto tenho a receber/recebido/vencido".
- **Entrada**: os mesmos filtros de listar, sem paginação nem ordenação.
- **Saída**: `[{ situacao, quantidade, valor }]` + total geral.
- **Texto livre externo**: nenhum.
- **Risco**: R0.

### inter_salvar_pdf_cobranca
- **Descrição**: baixa o PDF do boleto (com código de barras e QR Code Pix) e salva na pasta configurada. Devolve o caminho do arquivo, não o conteúdo.
- **Entrada**: `codigoSolicitacao` (UUID).
- **Saída**: `{ arquivo: "<INTER_PDF_DIR>/boleto-<seuNumero ou código>-<data>.pdf", bytes }`.
- **Texto livre externo**: nenhum.
- **Risco**: R0 na API (leitura). Grava um arquivo local. Controles:
  - pasta fixa na configuração;
  - nome gerado pelo servidor, sem entrada livre;
  - não sobrescreve arquivos;
  - verifica a assinatura `%PDF`;
  - limite de 5 MB.

### inter_consultar_webhook
- **Descrição**: diagnóstico das notificações. Mostra o webhook cadastrado no Inter e, se pedido, os últimos callbacks enviados (sucesso ou falha), por período ou cobrança.
- **Entrada**:
  - `incluirCallbacks?` (bool);
  - `dataHoraInicio?`, `dataHoraFim?` (ISO; no máximo 7 dias);
  - `codigoSolicitacao?`;
  - `pagina?`.
- **Saída**: `{ webhookUrl (host + caminho, sem query string), criacao, atualizacao, callbacks?: [...] }`.
- **Texto livre externo**: a URL do webhook (configurada por terceiros) e as respostas dos callbacks.
- **Risco**: R0.

## Descartado (e motivo)
- Pagamento de boleto, Pix enviado, TED, agendamentos (`/banking/v2/pagamento`, `/banking/v2/pix`): movem dinheiro para fora. Proibido no escopo.
- Criar/editar/excluir webhook e reenviar callbacks: R1–R2 sobre a integração de outros sistemas da empresa. Fora de escopo.
- Extrato em PDF: o extrato em dados cobre a necessidade. Pode entrar depois.
- Pagar cobrança (sandbox): só sandbox. Fica como script de teste, não como tool.
- Qualquer tool de passagem genérica ou de URL livre: proibido.

## Roadmap (não entra na v0.1)
- `inter_cancelar_cobranca` (R3): `POST /cobranca/v3/cobrancas/{codigoSolicitacao}/cancelar`, corpo `{ motivoCancelamento }` (texto até 50 caracteres), resposta 202.
  - "Dar baixa" = este mesmo endpoint, com motivo padronizado, por exemplo "Pago por outra forma: dinheiro" ou "Cobrança cancelada pela empresa".
  - A API v3 **não tem endpoint para marcar como recebido**. A situação `MARCADO_RECEBIDO` só é definida pelo app ou Internet Banking do Inter.
- `inter_emitir_cobranca` (R2) e `inter_alterar_cobranca` (R2, `PATCH`, até 30 min para refletir).

---
# Delta v0.2.0 (2026-12-01): cancelar e dar baixa

## Operação nova
`POST /cobranca/v3/cobrancas/{codigoSolicitacao}/cancelar`. Fonte: developers.inter.co/references/cobranca-bolepix (lida em 2026-12-01).
- Escopo: `boleto-cobranca.write`. Limite: 120/min (10/min no pior caso).
- Corpo: `{ "motivoCancelamento": string <= 50 }` (texto livre; exemplo oficial: "Devedor pagou por outra forma").
- Resposta: **202** (assíncrona). Erros: 400, 403, 404, 500.
- **Não existe endpoint para marcar como recebido** (situação `MARCADO_RECEBIDO` só pelo app ou Internet Banking). "Dar baixa" pela API = cancelar com o motivo de pagamento por outro meio.

## Catálogo do delta
| Tool | Risco | WRITE_LEVEL | Idempotente | Endpoint | Escopo |
|---|---|---|---|---|---|
| `inter_cancelar_cobranca` | **R3** | high | não* | `GET .../{codigo}` (pré-checagem) + `POST .../{codigo}/cancelar` | boleto-cobranca.read + .write |

*Cancelar uma cobrança já cancelada não muda nada, mas o Inter pode devolver erro. A tool recusa antes de chamar se a situação não for A_RECEBER ou ATRASADO.

### Tool Contract: inter_cancelar_cobranca
- **Descrição:** cancela um boleto com Pix no Inter, ou "dá baixa" quando o cliente pagou por outro meio ou a cobrança foi cancelada no negócio. DESTRUTIVA: o boleto e o Pix deixam de poder ser pagos. Nunca executa na primeira chamada: confirmação humana (elicitation), ou prévia + token em sandbox. Se a cobrança foi emitida por outro sistema (ERP/CRM), prefira cancelar por ele para manter os dois lados iguais.
- **Entrada:**
  - `codigo_solicitacao` (UUID);
  - `motivo`: `pago_por_outro_meio` | `cancelada_pela_empresa` | `emitida_por_engano` | `substituida_por_outra`;
  - `forma_pagamento` (só com `pago_por_outro_meio`, obrigatória nesse caso): `dinheiro` | `pix_direto` | `transferencia` | `cartao` | `cheque` | `outro`;
  - `confirmation_token`.
  - Sem texto livre: o servidor monta o `motivoCancelamento` (até 50 caracteres) a partir dos enums, por exemplo "Pago por outro meio: Pix direto" ou "Cobrança cancelada pela empresa".
- **Pré-checagem (GET):** a cobrança precisa existir e estar A_RECEBER ou ATRASADO. Senão, recusa com a situação atual e não chama o POST.
- **Prévia:** operação, seu número, código, pagador (nome e documento mascarado), valor, vencimento, situação atual, motivo exato a enviar e ambiente.
- **Saída:**
  - "Cancelamento solicitado (HTTP 202)" + nova consulta. Se ainda não constar CANCELADO, explica que o processamento é assíncrono e orienta conferir com `inter_consultar_cobranca`.
  - Resultado incerto (5xx, timeout): "pode ou não ter sido aplicado", com orientação de consultar a situação antes de repetir.
- **Risco:** R3. Destrutiva e irreversível: o boleto cancelado não volta.

---

# Delta v0.3.0 — emitir e alterar cobrança (lido em 01/12/2026)

Fonte oficial: developers.inter.co/references/cobranca-bolepix (página renderizada só por JavaScript; não deu para ler os campos pelo WebFetch). Evidência usada: o módulo Perfex da Velosite, que emite e altera boletos v3 no sandbox e em produção (Inter_regras.php, Inter_api.php, testes e2e "Sandbox_real"), e o teste real da v0.2 (fixture MCPTEST2).

## Emitir — `POST /cobranca/v3/cobrancas` (escopo `boleto-cobranca.write`)
- Obrigatórios: `seuNumero` (até 15), `valorNominal` (número, mín. R$ 2,50), `dataVencimento` (AAAA-MM-DD, hoje ou futura), `numDiasAgenda` (0–60, dias após o vencimento em que ainda pode ser pago), `pagador` { `cpfCnpj`, `tipoPessoa` FISICA|JURIDICA, `nome`, `endereco`, `cidade`, `uf`, `cep` }.
- `bairro` e `email`: na prática exigidos no sandbox (sem eles a emissão devolveu HTTP 500 em 01/12/2026). Opcionais: `numero`, `complemento`, `ddd`, `telefone`.
- `multa`: { `codigo`: PERCENTUAL, `taxa` } ou { VALORFIXO, `valor` }. Sem multa: objeto ausente (NAOTEMMULTA é recusado).
- `mora`: { `codigo`: TAXAMENSAL, `taxa` } ou { VALORDIA, `valor` }. Sem juros: objeto ausente (ISENTO é recusado).
- `mensagem`: { `linha1`..`linha5` }, até 78 caracteres cada.
- Resposta: 200 com `{ codigoSolicitacao }`; a cobrança passa por EM_PROCESSAMENTO antes de A_RECEBER (segundos a minutos).
- Idempotência do Inter: chave seuNumero + valorNominal + dataVencimento + cpfCnpj por 30 minutos.
- 429 depois de cerca de 10 emissões por minuto (observado no Perfex).

## Alterar — `PATCH /cobranca/v3/cobrancas/{codigoSolicitacao}`
- Usado pelo Perfex só para `dataVencimento` e `valorNominal`; só cobranças em aberto (A_RECEBER, ATRASADO).
- Resposta assíncrona: a alteração pode levar até 30 minutos para aparecer na consulta.

## Achado sobre o cancelamento (v0.2)
O Perfex envia `motivoCancelamento` como código (`ACERTOS`, `APEDIDODOCLIENTE`, `PAGODIRETOAOCLIENTE`, `SUBSTITUICAO`), testado no sandbox real. A v0.2 envia texto ("Pago por outro meio: dinheiro"), também aceito no sandbox (MCPTEST2 cancelado). Em produção só o código foi exercitado (pelo Perfex). Proposta: a v0.3 passa a enviar o código do Inter, mantendo a forma de pagamento só no retorno ao usuário.
