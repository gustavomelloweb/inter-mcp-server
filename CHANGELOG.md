# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/pt-BR/).

## [0.3.4] - 2026-12-01

### Changed
- Pacote .mcpb com ícone (fornecido pelo usuário) e aviso de integração não oficial na descrição. Sem mudança de código.

## [0.3.3] - 2026-12-01

### Fixed
- Instalação no Claude Desktop: com um valor de configuração fora do esperado, o servidor saía sem dizer o motivo (no macOS a mensagem se perdia) e o Claude Desktop mostrava só "Server disconnected". Agora o servidor continua no ar em modo de diagnóstico, com só `inter_verificar_configuracao`, que diz qual campo corrigir (sem repetir valores e sem falar com o Inter).
- Ambiente, nível de escrita e modo de confirmação aceitam maiúsculas e espaços ("Sandbox", "High").
- Caminhos que chegam do instalador como `${HOME}/...`, `${DOWNLOADS}/...`, `${DOCUMENTS}/...` ou `${DESKTOP}/...` são expandidos.
- Erros de inicialização são escritos no log de forma síncrona.

## [0.3.2] - 2026-12-01

### Security
- Campos de texto do pagador (nome, endereço, número, complemento, bairro, cidade) recusam links, e-mails, chaves e números longos: eles também são impressos no boleto.
- Trava contra confirmações simultâneas em emitir, alterar e cancelar; um `seu_numero` já enviado ao Inter nos últimos 30 minutos por este MCP não é emitido de novo.
- Prévia da alteração destaca queda de mais de 50% no valor.

### Added
- `inter_verificar_configuracao` testa a permissão de escrita quando `WRITE_LEVEL=high`.

### Fixed
- Campo opcional não preenchido no instalador (`${user_config.x}`) vale como vazio em vez de impedir o servidor de subir.
- O build limpa a pasta `dist`: o pacote não leva mais o arquivo morto `tools/demo.js`.

## [0.3.1] - 2026-12-01

### Security
- Mensagem do boleto: as linhas são checadas também juntas (telefone, chave ou domínio dividido entre linhas) e "dominio. com" é recusado.
- Busca de `seu_numero` repetido inclui cobranças vencidas ainda pagáveis (até 60 dias), em fatias de até 366 dias; página cheia sem indicação de última página conta como busca incompleta.

### Fixed
- Multa e juros enviados com 2 casas decimais.

## [0.3.0] - 2026-12-01

### Added
- `inter_emitir_cobranca` (R2): emite uma cobrança (boleto + Pix) com validação de CPF/CNPJ, UF e CEP, teto de valor, checagem de `seu_numero` repetido, multa/juros/mensagem opcionais, confirmação humana e verificação pelo `seu_numero` em resultado incerto.
- `inter_alterar_cobranca` (R2): altera vencimento e/ou valor de cobrança em aberto, com prévia antes → depois.
- `INTER_VALOR_MAXIMO` (padrão R$ 5.000): teto por cobrança emitida ou alterada.

### Changed
- `inter_cancelar_cobranca` envia o código oficial do motivo (`PAGODIRETOAOCLIENTE`, `APEDIDODOCLIENTE`, `ACERTOS`, `SUBSTITUICAO`) em vez de texto, como o módulo Perfex já faz em produção.

### Security
- Mensagem do boleto sem links, e-mails, chaves Pix ou números longos; logs só com `seu_numero` e código, sem dados do pagador.

## [0.2.0] - 2026-12-01

### Added
- `inter_cancelar_cobranca` (R3, só com `WRITE_LEVEL=high`): cancela boleto ou dá baixa em cobrança paga por outro meio. Motivo de opções fixas (até 50 caracteres), pré-checagem da situação (só a receber ou vencida), confirmação humana por elicitation ou prévia + código de uso único, verificação do estado depois do 202 e em resultado incerto.
- Token de escrita separado (`boleto-cobranca.write`), usado só no POST de cancelamento.
- `scripts/sandbox-fixture-boleto.mjs` (só sandbox) para criar um boleto de teste.

### Fixed
- Cabeçalho `Accept` passa a incluir `application/problem+json`: o Inter respondia 406 e escondia o erro real em algumas operações.

### Security
- Cota de pedidos de token compartilhada entre leitura e escrita (no máximo 4 por minuto somados).
- 83 mutações das proteções detectadas pelos testes; teste real no sandbox; auditoria de segurança independente do delta.

## [0.1.0] - 2026-12-01

### Added
- Autenticação do Banco Inter: mTLS (certificado + chave da integração) e OAuth2 client credentials com token em cache (cota de 5 tokens/min), escopos só de leitura (`extrato.read`, `boleto-cobranca.read`).
- `inter_verificar_configuracao`: diagnóstico de ambiente, conta, certificado (validade, par, permissões, pasta sincronizada), token e escopos.
- `inter_consultar_saldo` e `inter_consultar_extrato` (até 90 dias, paginado, filtros de entrada/saída e tipo).
- `inter_listar_cobrancas`, `inter_consultar_cobranca` e `inter_resumir_cobrancas` (Cobrança v3, boleto com Pix).
- `inter_salvar_pdf_cobranca` (pasta fixa, nunca sobrescreve, arquivo 600) e `inter_consultar_webhook` (webhook e avisos enviados).
- `scripts/sandbox-check.mjs` para chamadas reais no sandbox via cliente MCP.

### Security
- Nenhum segredo (client secret, client id, token, caminho dos arquivos) em respostas, erros ou logs.
- CPF de pagadores mascarado nas listagens (LGPD); texto de terceiros sanitizado e sem Markdown ativo.
- 61 mutações das proteções detectadas pelos testes; auditoria de segurança independente.
