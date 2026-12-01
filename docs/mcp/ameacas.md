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
