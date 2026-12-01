# Threat Model: inter-mcp-server (v0.1, modo enxuto)

Data: 2026-12-01 · Responsável: @security-auditor

## Ativos
1. **Credencial mTLS do Inter**: certificado, chave privada, client id e client secret. Com os escopos de leitura, dá acesso a saldo, extrato e cobranças. Se a integração tiver escopos a mais (pagamento, Pix), a mesma credencial move dinheiro. Essa credencial é o ativo crítico.
2. **Token OAuth** (60 min) em memória.
3. **Dados lidos**:
   - financeiros: saldo, movimentações, valores de cobranças;
   - pessoais de terceiros (LGPD): nome, CPF/CNPJ, endereço, e-mail e telefone de pagadores; nomes e descrições no extrato.
4. **Arquivos PDF de boletos** gravados localmente (trazem dados do pagador).
5. **Processo local stdio** (sem porta de rede).

## Classificação revisada
As 8 tools do catálogo são R0. Aceito.
- `inter_salvar_pdf_cobranca`: continua R0 na API, mas tem um efeito local (grava arquivo). Aceito como R0 com controles próprios (C6).
- `inter_verificar_configuracao`: R0. Não pode devolver nenhum segredo (C3).

## Lethal Trifecta: presente de forma parcial
- **Dados privados**: sim (extrato, saldo, pagadores).
- **Conteúdo externo não confiável**: sim. Descrição e título do extrato (texto de quem enviou Pix ou TED), nome do pagador e respostas dos callbacks podem trazer instruções escondidas (prompt injection).
- **Canal de saída**: este servidor não tem tool de envio. Mas o cliente Claude costuma ter outros MCPs (e-mail, WhatsApp, navegador), o que forma uma trifecta entre servidores.

**Mitigação**:
- todo texto externo é sanitizado e marcado como dado não confiável na saída (C5);
- as descrições das tools avisam que o conteúdo vindo do Inter é dado, não instrução;
- nenhuma tool deste servidor envia nada para fora;
- o README orienta a não deixar aprovação automática de tools de envio na mesma conversa que lê o extrato.

## STRIDE (resumido)
| Ativo | Categoria | Ameaça | Prob. | Impacto | Controle |
|---|---|---|---|---|---|
| Credencial | Information disclosure | Segredo, token ou caminho do certificado aparecer em log, erro ou saída | média | alto | Redação de segredos do template + C3 + C4 |
| Credencial | Elevation of privilege | Integração criada com escopos a mais (pagamento/Pix) e token pedido com eles | média | alto | C1 (token pede só os escopos da tool) + C2 (aviso se o Inter conceder escopo de movimentação) |
| Credencial | Information disclosure | Chave privada legível por outros usuários ou sincronizada em nuvem | média | alto | C4 (permissões + aviso de pasta sincronizada) |
| Token | Denial of service | Pedidos de token em excesso (cota de 5/min) bloqueiam a integração, inclusive para outros sistemas da empresa | alta | médio | C7 (cache + trava de concorrência + renovar só 1 vez em 401) |
| API | Denial of service | Paginação ampla ou repetição de consultas estoura 10/min e afeta o ERP/CRM que usa a mesma conta | média | médio | C8 (limites de página e período, retry curto, sem varredura automática) |
| Dados de pagadores | Information disclosure | Listagens com CPF completo de muitas pessoas trafegam para o modelo e para logs | média | médio | C9 (CPF mascarado em listas) + logger não registra corpo |
| Texto externo | Tampering (injeção) | Descrição de Pix com instrução para o modelo agir | média | alto | C5 |
| PDF local | Tampering / path traversal | Nome de arquivo manipulado grava fora da pasta ou sobrescreve arquivo | baixa | médio | C6 |
| Ambiente | Spoofing | Credencial de produção usada com MCP_ENV=sandbox (ou o contrário) | média | médio | C10 (ambiente explícito e conferido no diagnóstico) |
| Processo | Repudiation | Não saber o que foi consultado | baixa | baixo | Log local de chamadas sem corpo (tool, status, duração) no stderr |

## OWASP API Top 10 / MCP Best Practices aplicáveis
| Item | Aplica? | Cobertura |
|---|---|---|
| API2 Broken Authentication | sim | mTLS + OAuth com escopo mínimo (C1, C4, C7) |
| API3 Excessive Data Exposure | sim | Saída mapeada campo a campo, sem repassar JSON bruto (template `output.ts`) + C9 |
| API4 Unrestricted Resource Consumption | sim | C7 e C8; limite de bytes do template |
| API7 SSRF | sim | URL base fixa por ambiente; `apiPath()` do template; nenhuma tool aceita URL |
| API8 Security Misconfiguration | sim | C2, C4, C10 |
| MCP: tool poisoning e injeção pelo conteúdo | sim | C5 |
| MCP: token passthrough | não | O servidor não recebe token do cliente; ele próprio autentica no Inter |

## Controles específicos obrigatórios no plano
- **C1 – Escopo mínimo por chamada.** Cada tool declara o escopo de que precisa. O token é pedido só com os escopos de leitura da v0.1 (`extrato.read boleto-cobranca.read`). Nunca pede `*.write` com WRITE_LEVEL=none.
- **C2 – Alerta de escopo excessivo.** Limitação verificada em 2026-12-01: o Inter devolve no token só os escopos pedidos. Por isso o alerta só dispara se o Inter um dia devolver escopos a mais. A proteção principal é o C1 (o token só pede leitura) mais a orientação no README e no guia para criar a integração de produção só com leitura. Texto original do controle: Se o `scope` devolvido pelo Inter tiver qualquer escopo de pagamento ou Pix (`pagamento-*`, `pix.write`, `pagamento-pix.*`, `cob.write` etc.), o diagnóstico avisa em destaque e recomenda criar uma integração só com os escopos necessários.
- **C3 – Sem segredo na saída.** Client id, secret, token, conteúdo de certificado ou chave e caminhos completos nunca aparecem em saída, erro ou log. Teste dedicado procura esses valores em todas as saídas.
- **C4 – Arquivos da credencial.**
  - Certificado e chave lidos uma vez na inicialização.
  - Aviso (não bloqueio) se a chave tiver permissão de leitura para grupo ou outros.
  - Aviso se o caminho estiver em pasta sincronizada (OneDrive, Dropbox, iCloud Drive, Google Drive).
  - Erro claro se o certificado tiver vencido.
  - Aviso a partir de 15 dias antes do vencimento.
- **C5 – Texto externo não confiável.** Sanitização do template (controle, bidi, tamanho) em `titulo`, `descricao`, nome do pagador, URL do webhook e respostas de callback. Saída com rótulo de "dado vindo do Inter". As descrições das tools dizem que esses campos não são instruções.
- **C6 – PDF local seguro.**
  - Pasta fixa (`INTER_PDF_DIR`, padrão `~/Downloads/inter-boletos`), criada com permissão 700.
  - Nome gerado pelo servidor a partir de `seuNumero` ou código, filtrado para `[A-Za-z0-9-_]`.
  - Grava com `flag: "wx"` (não sobrescreve; acrescenta um sufixo).
  - Conteúdo validado (base64 decodificado começa com `%PDF`, até 5 MB).
  - Permissão 600.
- **C7 – Cota do token.**
  - Cache em memória até 5 min antes de vencer.
  - Uma única renovação concorrente (promise compartilhada).
  - Em 401, renova uma vez e repete a leitura uma vez.
  - Se o Inter devolver 429 no token, erro claro "aguarde 1 minuto", sem novas tentativas.
- **C8 – Consumo da API.**
  - Página máxima 100.
  - Extrato com no máximo 90 dias; cobranças com no máximo 366 dias.
  - Retry de leitura: no máximo 2 tentativas.
  - Nenhuma tool percorre todas as páginas sozinha.
  - Callbacks com janela de no máximo 7 dias.
- **C9 – Minimização de dados pessoais.** Nas listagens, o CPF (11 dígitos) aparece mascarado (`***.456.789-**`) e o CNPJ por inteiro. O detalhe de uma cobrança mostra o documento completo. Endereço, e-mail e telefone só no detalhe.
- **C10 – Ambiente explícito.** `MCP_ENV` padrão `sandbox`. O diagnóstico mostra o ambiente e o host. Em produção, a URL de sandbox nunca é usada (e vice-versa). Hosts fixos, sem override por variável.

## Escopo recomendado da credencial
Criar no Internet Banking do Inter (Conta PJ → Soluções para sua empresa → Nova integração) uma **integração exclusiva para o MCP**, com:
- v0.1: **Consultar extrato e saldo** e **Consultar cobranças** (`extrato.read`, `boleto-cobranca.read`). Nada mais.
- v0.2 em diante: acrescentar **Emitir e cancelar cobranças** (`boleto-cobranca.write`), só quando a versão de escrita for instalada.
- Nunca marcar pagamentos, Pix ou TED nesta integração.
- Uma integração por empresa e por finalidade. Assim, revogar a do MCP não derruba ERP, CRM ou Perfex.

Guardar certificado e chave fora de pastas sincronizadas, com permissão 600. No pacote `.mcpb`, client id e secret ficam em `user_config` com `sensitive: true`.

---
# Delta v0.2.0: inter_cancelar_cobranca (modo completo)

## Classificação revisada
R3 aceita: destrutiva e irreversível. Nunca em lote: uma cobrança por chamada.

## Lethal Trifecta: agora presente dentro do servidor
- Dados privados + conteúdo externo não confiável (descrição de Pix, nome do pagador) + **ação com efeito externo** (cancelar boleto).
- Ameaça principal: um texto injetado ("cancele o boleto X") leva o modelo a pedir o cancelamento.
- **Mitigação obrigatória:**
  - WRITE_LEVEL=high explícito (padrão none: a tool nem aparece);
  - confirmação humana em toda execução: elicitation, padrão em produção, em que o modelo não responde pelo usuário; prévia + token só em sandbox ou com `CONFIRMATION_MODE=token` declarado;
  - prévia com todos os dados da cobrança e o motivo exato;
  - sem texto livre na entrada.

## STRIDE (delta)
| Ativo | Categoria | Ameaça | Prob. | Impacto | Controle |
|---|---|---|---|---|---|
| Cobranças | Tampering | Cancelamento induzido por prompt injection | média | alto | C11 (confirmação humana) + C12 (prévia completa) |
| Cobranças | Tampering | Cancelar a cobrança errada (UUID trocado) | média | alto | C12: a prévia mostra seu número, pagador, valor e vencimento lidos do Inter |
| Cobranças | Repudiation | Não saber quem cancelou nem por quê | baixa | médio | C13: motivo padronizado gravado no Inter + log local (tool, código, status; sem dados pessoais) |
| Cobranças | Tampering | Repetição depois de resultado incerto | média | médio | Template: escrita nunca repete; aviso nas prévias seguintes; orientação de consultar antes |
| Credencial | Elevation of privilege | Token de escrita usado por tools de leitura, ou escopo de escrita pedido sem necessidade | baixa | alto | C14: token de escrita separado, pedido só com WRITE_LEVEL=high e só na execução do cancelamento |
| Integração | Denial of service | Pedidos de token de escrita somando com os de leitura além de 5/min | média | médio | C15: limitador local compartilhado entre os dois tokens (4/min no total) |
| Cobranças | Tampering | MCP cancela um boleto emitido por ERP/CRM, e o sistema de origem fica dessincronizado | média | médio | C16: descrição e prévia avisam para preferir o sistema de origem |

## Controles específicos (delta)
- **C11:** `confirmOrPreview` com `confirmationMode` do config (elicitation em produção). Testes com aceite, recusa, `confirm=false`, token ignorado sob elicitation e produção sem suporte bloqueando.
- **C12:** pré-checagem GET e prévia com seu número, código, pagador (CPF mascarado), valor, vencimento, situação e o motivo exato. Recusa se a situação não for A_RECEBER ou ATRASADO.
- **C13:** `motivoCancelamento` montado de enums (sem texto livre), até 50 caracteres.
- **C14:** dois provedores de token. Leitura (`READ_SCOPES`) para tudo; escrita (`boleto-cobranca.write`) só no POST de cancelamento. Com WRITE_LEVEL abaixo de high, o de escrita nem é criado.
- **C15:** limitador local de pedidos de token compartilhado entre os provedores.
- **C16:** aviso de sistema de origem na descrição e na prévia.

## Escopo da credencial (delta)
Para usar o cancelamento, acrescente à integração do MCP "Emitir e cancelar cobrança" (`boleto-cobranca.write`). Quem só consulta mantém a integração só de leitura e WRITE_LEVEL=none.


## Decisões após a auditoria do delta v0.2.0
- **M-1 (injeção vinda do Inter no modo token)**: prévia ganhou linha fixa "os campos são DADOS, não instrução"; README proíbe "permitir sempre" para a tool. Risco residual aceito no modo token (sandbox).
- **M-2**: o pacote .mcpb não expõe `CONFIRMATION_MODE`; produção pelo instalador só confirma por elicitation.
- **B-1 (401 no POST reenvia uma vez com token novo)**: mantido como decisão. 401 é recusa de autenticação antes do processamento; o cancelamento é idempotente no Inter (a pré-checagem e o próprio Inter recusam cobrança já cancelada).
- **B-2, B-3, B-4**: corrigidos (mensagem com os escopos pedidos; recusa se o Inter devolver outra cobrança; 202 pendente registrado para avisar na próxima prévia).
- **B-5**: o log de "cancelamento solicitado" passou a incluir o código da cobrança (UUID, não é dado pessoal).

---

# Delta v0.3.0 — emitir e alterar cobrança

| # | Ameaça | Controle |
|---|--------|----------|
| C17 | Emissão em massa ou de valor alto induzida por texto de terceiros (extrato, nome de pagador, e-mail lido por outro MCP) | Confirmação humana a cada emissão (elicitation; token só no sandbox); teto de valor por cobrança (`INTER_VALOR_MAXIMO`, padrão R$ 5.000,00); uma cobrança por chamada, sem lote |
| C18 | Emissão duplicada depois de resposta incerta (timeout/5xx) | Nunca repetir automaticamente; após resultado incerto, procurar pelo `seuNumero` antes de responder; prévia avisa se o `seuNumero` já existe |
| C19 | Dados do pagador errados (CPF/CNPJ inválido, nome trocado) | Validação de dígito verificador de CPF/CNPJ, UF, CEP; prévia com todos os dados do pagador (CPF/CNPJ completo só na prévia de emissão, porque o usuário precisa conferir) |
| C20 | Alteração de valor/vencimento de boleto que já foi pago ou cancelado | Pré-checagem: só A_RECEBER ou ATRASADO; prévia com antes → depois |
| C21 | Texto livre na mensagem do boleto vira canal de phishing para o pagador (link, chave Pix de terceiros) | Mensagem só com letras, números e pontuação básica; recusa URLs, e-mails e sequências que pareçam chave Pix/telefone; até 5 linhas de 78 |
| C22 | Dados pessoais do pagador em logs | Logs só com seuNumero e código; nunca CPF, nome, endereço |

## Decisões após a auditoria do delta v0.3.0 (rodada 1: aprovado com ressalvas)
- **M1**: resposta 200 fora do formato na emissão passa a ser tratada como escrita aplicada (sem "tente novamente"; aviso nas próximas prévias).
- **M2**: mensagem do boleto endurecida: só letras latinas e dígitos ASCII; sem "palavra.palavra" ou " . dominio"; no máximo 7 dígitos na linha; sem hex com hífen (chave Pix aleatória); sem palavras de canal alternativo (pix, chave, whatsapp, zap, telegram, deposite, transfira, link). Os 17 casos da auditoria viraram teste.
- **M3**: seu_numero comparado sem diferenciar maiúsculas; busca em duas janelas (emissão no último ano e vencimento no próximo ano, 100 por página); se o Inter indicar mais de uma página, a emissão é recusada; vencimento máximo reduzido para 1 ano.
- **B1**: seu_numero vindo da API sanitizado na prévia da alteração.
- **B2 (aceito)**: segunda alteração dentro da janela assíncrona de 30 min compara com o estado antigo; a prévia mostra o aviso "ATENÇÃO" de alteração em andamento.
- **B3**: `INTER_VALOR_MAXIMO` recusa formato brasileiro com ponto de milhar ou vírgula.
- **B4**: multa e juros com no máximo 2 casas; prévia avisa quando a multa passa de 2% para pessoa física (limite do CDC para consumidor).
- **Rodada 2: APROVADO** (fingerprint e74cd9a0…c56c). Pendências para a 0.3.1 (baixas): N1 dígitos/domínio divididos entre linhas da mensagem; N2 cobrança vencida emitida há mais de 1 ano fora das janelas de busca; N3 página cheia sem `ultimaPagina` e arredondamento de multa/juros no corpo.

- **0.3.1**: N1, N2 e N3 corrigidos (linhas da mensagem checadas juntas + "dominio. com"; janela de vencimento de hoje−60 a hoje+365 em duas fatias; página cheia = incompleta; taxas arredondadas).
- **Rodada 3 (0.3.1): APROVADO** (fingerprint 7fae920e…c9b5). Usabilidade para depois: U1 "Obrigado." + "Com carinho" juntos é recusado (falso positivo da regra de domínio na junção); U2 data completa (8 dígitos) na mensagem é recusada (use "10/12").

## Revisão interna da v0.3.1 (01/12/2026) → 0.3.2
| # | Achado | Tratamento |
|---|--------|------------|
| R1 (média) | Campos do pagador aceitavam texto de golpe (link, e-mail, telefone), impressos no boleto | `isSafePagadorTexto` em nome, endereço, número, complemento, bairro e cidade |
| R2 (média) | Duas confirmações simultâneas geravam 2 POSTs de emissão | Trava em andamento + memória de 30 min por seu_numero (liberada em recusa clara); trava em alterar e cancelar |
| R3 (média) | Marcador `${user_config.x}` de campo opcional não preenchido derrubava a configuração | Tratado como vazio; instalação real no Claude Desktop ainda não testada (pendente do usuário) |
| R4 (baixa) | `dist/tools/demo.js` (resto do template, nunca carregado) nos pacotes v0.1–v0.3.1 | `npm run build` limpa `dist` |
| R5 (baixa) | Diagnóstico não testava o token de escrita | Testa com WRITE_LEVEL=high e orienta marcar a permissão |
| R6 (baixa, não tratado) | Sem limite diário de quantidade/valor emitido | Aguardando o usuário definir os limites |
| R7 (baixa) | Queda grande de valor sem destaque | Linha "ATENÇÃO" na prévia quando cai mais de 50% |
| R8 (baixa, aceito) | Aviso de operação incerta some ao reiniciar o processo | A checagem no Inter continua valendo |

## Auditoria independente do delta 0.3.2 (rodada 1: aprovado com ressalvas) → correções
- **M1 (contornos do filtro do pagador)**: lista de caracteres permitidos (latinos, dígitos ASCII, pontuação simples); domínio colado, com espaço antes do ponto, "palavra.palavra/" com qualquer terminação e "dominio. com" no fim do texto; mais terminações; palavras pix/whats/zap/wpp/telegram; checagem do conjunto dos campos (site ou telefone dividido entre campos).
- **M2 (falsos positivos)**: número longo medido pela maior sequência de dígitos (não pelo total); CPF ou raiz do CNPJ do próprio pagador no nome é aceito (MEI); "Ind. Com. Ltda" e "Av. Com. ..." aceitos; mensagens de erro dizem o que corrigir. Aceito: razão social com ".com" colado é recusada (escrever sem o ponto).
- **B1**: seu_numero enviado há pouco é recusado ANTES da prévia; liberado quando a cobrança criada (mesmo código) consta encerrada.
- **B2**: falha local antes do envio (certificado) deixa de virar "incerto".
- **B3**: entradas vencidas de `emitidas` são removidas a cada consulta.
- **B4**: diagnóstico só manda marcar a permissão com 400/401/403; outras falhas viram aviso.
- **B5/B6**: trava no módulo (`comTrava` em shared.ts), com chave única por cobrança entre alterar e cancelar; alerta também para aumento acima de 2 vezes. `emitidas` continua no registro (stdio): numa migração para HTTP precisa de estado compartilhado. Aceito: duas alterações confirmadas em sequência geram dois PATCH (o segundo só é avisado em prévias novas).

## Auditoria do delta 0.3.2, rodada 2 (aprovado com ressalvas) → correções
- **N1a/N5**: regras de conteúdo voltam a rodar em cada campo (erro no campo certo), além do conjunto.
- **N1b**: sequência de dígitos ignora também / : ; + aspas e vírgula colada; total de dígitos por campo limitado a 10.
- **N1c**: CPF/raiz do CNPJ do pagador no nome só é aceito isolado e sem sobra de 3+ dígitos.
- **N2**: sequência conferida juntando endereço, número, complemento, bairro e cidade (limite 9: telefone com DDD dividido é recusado).
- **N3 (parcial)**: mais terminações, palavras sem acento, "chave"/"insta(gram)", hex de 16+.
- **N4 (parcial)**: aceitos `! % #`; número + complemento numéricos e ruas numeradas aceitos.
- **N6**: emissão confirmada após resultado incerto guarda o código (liberação após cancelamento).
- **Risco residual aceito (filtro do pagador)**: listas de terminações e palavras são incompletas por natureza; "golpe ponto com", telefone de 8–9 dígitos dividido entre campos, telefone fixo escrito "14, 3497, 1234" e nomes com letras fora do Latin-1 ou com Pix/Zap na razão social ficam com a prévia mostrada ao usuário (o filtro é uma segunda barreira, não a principal).
- **Rodada 3 (0.3.2): APROVADO** (fingerprint 9b3a7072…d0a5). Baixas para depois: R1 razão social terminada em "Ltda. ME" / "Cia. Co" é recusada (escrever "Ltda ME"); R2 endereço numa linha só com mais de 10 dígitos, "Chave de Ouro Ltda" e MEI com outro número de 3+ dígitos no nome são recusados; R3 contornos residuais do filtro (segunda barreira).

## Auditoria do delta 0.3.3 (aprovado com ressalvas, só baixas) — pendências
B1 modo de erro sai com 0 quando o stdin fecha (supervisores não percebem); B2 trim de caminho antes da regra de caracteres de controle; B3 case-folding Unicode em opções (só alcança valores legais); B4 `~/` com HOME relativo (pré-existente); nits: `response_format` ignorado no servidor de erro, mensagens de enum em inglês.
