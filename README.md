# MCP Inter (inter-mcp-server)

Servidor MCP que conecta o Claude à conta PJ do **Banco Inter** pela API oficial (mTLS + OAuth). Consulta saldo, extrato e cobranças (boleto com Pix), PDF do boleto e diagnóstico do webhook. Com a escrita ligada (`WRITE_LEVEL=high`), também emite cobranças, altera vencimento ou valor, cancela boletos e dá baixa em cobranças pagas por outro meio, sempre com confirmação humana. É independente de qualquer sistema (Perfex, ERP, CRM) e reutilizável por qualquer empresa: cada uma instala o seu, com a própria integração do Inter.

Construído com o padrão Velosite (velosite-mcp-builder): só leitura por padrão, sandbox por padrão, testes sem rede, prova por mutação e auditoria de segurança independente.

## Tools

| Tool | Risco | O que faz | Disponível com |
|------|-------|-----------|----------------|
| `inter_verificar_configuracao` | R0 | Diagnóstico: ambiente, conta, validade do certificado, token aceito, escopos concedidos | sempre |
| `inter_consultar_saldo` | R0 | Saldo disponível, bloqueios e limite, agora ou numa data | sempre |
| `inter_consultar_extrato` | R0 | Entradas e saídas de até 90 dias, com filtros, paginado | sempre |
| `inter_listar_cobrancas` | R0 | Cobranças por período (vencimento, emissão ou pagamento), situação, pagador, CPF/CNPJ, seu número | sempre |
| `inter_consultar_cobranca` | R0 | Detalhe de uma cobrança: valores, multa, juros, pagador, linha digitável, Pix copia e cola | sempre |
| `inter_resumir_cobrancas` | R0 | Totais por situação (a receber, recebido, vencido, cancelado...) | sempre |
| `inter_salvar_pdf_cobranca` | R0 | Salva o PDF do boleto numa pasta fixa (nunca sobrescreve) | sempre |
| `inter_consultar_webhook` | R0 | Webhook cadastrado e avisos enviados pelo Inter (diagnóstico de baixa automática) | sempre |
| `inter_emitir_cobranca` | R2 | Emite uma cobrança (boleto + Pix) para um pagador, com multa, juros e mensagem opcionais. Até o teto de valor configurado. | `WRITE_LEVEL=high` |
| `inter_alterar_cobranca` | R2 | Muda vencimento e/ou valor de uma cobrança em aberto (o Inter leva até 30 min para refletir) | `WRITE_LEVEL=high` |
| `inter_cancelar_cobranca` | R3 | Cancela um boleto (cobrança cancelada no negócio, emitida por engano, substituída) ou **dá baixa** quando o cliente pagou por outro meio (dinheiro, Pix direto, transferência, cartão, cheque). Irreversível. | `WRITE_LEVEL=high` |

Riscos: **R0** leitura, **R1** escrita reversível, **R2** financeira ou irreversível, **R3** destrutiva.

### Escrita: emitir, alterar, cancelar e dar baixa

A API do Inter não tem "marcar como recebido": dar baixa num boleto pago por outro meio é **cancelar** o boleto com o motivo oficial `PAGODIRETOAOCLIENTE`. O MCP envia só os códigos oficiais do Inter (`PAGODIRETOAOCLIENTE`, `APEDIDODOCLIENTE`, `ACERTOS`, `SUBSTITUICAO`), nunca texto livre.

**Emitir**: uma cobrança por chamada. O MCP valida CPF/CNPJ, UF e CEP, recusa valor acima do teto (`INTER_VALOR_MAXIMO`, padrão R$ 5.000), recusa `seu_numero` de cobrança ainda válida e não aceita links, e-mails, telefones ou números longos na mensagem do boleto nem nos campos de texto do pagador (proteção contra golpe). Duas confirmações ao mesmo tempo da mesma cobrança não saem as duas. Em resposta incerta, procura a cobrança pelo `seu_numero` em vez de emitir de novo.

**Alterar**: só vencimento e valor, só de cobrança a receber ou vencida, com prévia "antes → depois".

- Desligado por padrão. Para ligar: `WRITE_LEVEL=high` (no Claude Desktop, campo **Nível de escrita** = `high`) e, na integração do Inter, marcar também **Emitir e cancelar cobranças** (escopo `boleto-cobranca.write`). O MCP usa um token de escrita separado, só no momento do cancelamento.
- Só cobranças **a receber** ou **vencidas** podem ser alteradas ou canceladas; qualquer outra situação é recusada sem chamar o Inter.
- **Confirmação humana sempre**: o Claude pergunta direto a você (elicitation) mostrando seu número, pagador (CPF mascarado), valor, vencimento, situação e motivo. Se o cliente não suportar essa pergunta, no sandbox o MCP mostra uma prévia e exige um código de uso único; em **produção a operação fica bloqueada**. O pacote .mcpb não oferece outro modo; só uma instalação manual (Claude Code) pode definir `CONFIRMATION_MODE=token` em produção, assumindo o risco.
- **Nunca marque "permitir sempre"** para `inter_emitir_cobranca`, `inter_alterar_cobranca` e `inter_cancelar_cobranca` no Claude: a pergunta de confirmação a cada uso é a proteção principal.
- O cancelamento é assíncrono no Inter (resposta 202). Em falha de rede ou erro 5xx, o MCP **não repete**: consulta a cobrança e diz se ela foi ou não cancelada.
- Se a cobrança veio de outro sistema (Perfex, ERP, CRM), atualize-o também: o MCP não mexe em outros sistemas.

Fora do escopo: emissão em lote, desconto, editar pagador/multa/juros depois de emitir, pagamentos, Pix enviado e TED.

## 1. Criar a integração no Inter (uma vez por empresa)

1. No **Internet Banking PJ** do Inter: *Soluções para sua empresa* → *Nova integração* (produção). Para testes: [developers.inter.co/sandbox](https://developers.inter.co/sandbox) (o Sandbox permite uma integração ativa por conta).
2. Nome sugerido: `MCP Inter`. Marque **só**:
   - **Consultar extrato e saldo**
   - **Consultar cobranças e exportar para PDF**
   Não marque pagamentos, Pix, TED nem webhooks. O MCP pede ao Inter só esses dois escopos de leitura, mas uma integração com mais permissões é um risco maior se o certificado vazar.
3. Baixe o **certificado (.crt)** e a **chave (.key)** e anote **Client ID** e **Client Secret**.
4. Guarde certificado e chave numa pasta **local, fora do OneDrive/iCloud/Dropbox/Google Drive**, e proteja a chave:
   ```bash
   mkdir -p ~/.inter-mcp && mv ~/Downloads/*Inter*.crt ~/Downloads/*Inter*.key ~/.inter-mcp/
   chmod 700 ~/.inter-mcp && chmod 600 ~/.inter-mcp/*.key
   ```
   O certificado de produção vale 1 ano (sandbox: 30 dias). O MCP avisa 15 dias antes de vencer.

## 2. Instalar no Claude Desktop (pacote .mcpb)

1. Dê dois cliques em `inter-mcp-server-v0.3.5.mcpb` (ou arraste para a janela do Claude Desktop; ou *Settings → Extensions → Advanced settings → Install Extension*).
2. Preencha a tela de configuração:

| Campo | O que colocar |
|-------|---------------|
| Client ID | Client ID da integração |
| Client Secret | Client Secret (guardado de forma segura pelo app) |
| Certificado (.crt) | o arquivo .crt da integração (fora do OneDrive/iCloud) |
| Chave privada (.key) | o arquivo .key da integração (fora do OneDrive/iCloud) |
| Ambiente | `sandbox` (testes) ou `production` |
| Conta corrente | em branco, a não ser que a integração tenha mais de uma conta (números com dígito, sem zeros à esquerda) |
| Pasta dos PDFs | onde salvar boletos (padrão `~/Downloads/inter-boletos`) |
| Nível de escrita | `none` (só consulta, padrão) ou `high` (emitir, alterar, cancelar e dar baixa, sempre com sua confirmação) |
| Teto por cobrança (R$) | valor máximo de uma cobrança emitida ou alterada (padrão 5000) |

3. Peça ao Claude: *"verifique a configuração do Inter"*. A resposta deve dizer **pronto**. Se disser **com problema**, ela mostra qual campo corrigir: ajuste na configuração da extensão e reinicie o Claude Desktop.

Trocou certificado ou chave? Atualize os arquivos e reinicie o Claude Desktop.

### Claude Code (alternativa)

```bash
claude mcp add inter --scope user \
  -e INTER_CLIENT_ID=... -e INTER_CLIENT_SECRET=... \
  -e INTER_CERT_PATH=$HOME/.inter-mcp/certificado.crt -e INTER_KEY_PATH=$HOME/.inter-mcp/chave.key \
  -e MCP_ENV=sandbox \
  -- node /caminho/para/inter-mcp-server/dist/index.js
```
Atenção: nesse modo o client secret fica em texto no arquivo de configuração do Claude Code. Prefira o pacote .mcpb no Claude Desktop.

## Configuração (variáveis de ambiente)

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `INTER_CLIENT_ID` | (obrigatória) | Client ID da integração |
| `INTER_CLIENT_SECRET` | (obrigatória) | Client Secret da integração |
| `INTER_CERT_PATH` | (obrigatória) | Caminho absoluto (ou `~/...`) do certificado .crt |
| `INTER_KEY_PATH` | (obrigatória) | Caminho absoluto (ou `~/...`) da chave .key |
| `INTER_CONTA_CORRENTE` | vazio | Conta corrente, só para integração com várias contas |
| `INTER_PDF_DIR` | `~/Downloads/inter-boletos` | Pasta dos PDFs de boletos |
| `MCP_ENV` | `sandbox` | `sandbox` ou `production` (produção só de forma explícita) |
| `WRITE_LEVEL` | `none` | `high` liga emitir, alterar e cancelar; `none`/`standard` deixam o MCP só de leitura |
| `INTER_VALOR_MAXIMO` | `5000` | Teto em reais por cobrança emitida ou alterada |
| `CONFIRMATION_MODE` | `auto` (sandbox) / `elicitation` (produção) | Como a confirmação humana é pedida; `token` em produção só assumindo o risco |
| `REQUEST_TIMEOUT_MS` | `30000` | Timeout de cada chamada |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` (logs em stderr) |

## Segurança

- **Só leitura por padrão**: o token de leitura é pedido só com `extrato.read` e `boleto-cobranca.read`. O de escrita (`boleto-cobranca.write`) só existe com `WRITE_LEVEL=high` e só é usado nas chamadas de escrita (emitir, alterar, cancelar); leitura e escrita dividem a cota de tokens do Inter.
- **Cancelamento**: confirmação humana obrigatória, código de uso único atrelado aos argumentos, nunca repetido automaticamente, motivo só de opções fixas.
- **Sem segredos na saída**: client secret, client id, token, conteúdo e caminho dos arquivos de credencial nunca aparecem em respostas, erros ou logs.
- **Credenciais validadas**: certificado e chave precisam formar par e estar no prazo; há aviso para chave com permissão aberta, pasta sincronizada e vencimento próximo.
- **Cota do Inter respeitada**: token reaproveitado (o Inter permite 5 pedidos de token por minuto para a integração inteira) e consultas com no máximo 2 tentativas, sem varrer páginas sozinho. Uso intenso pode afetar outros sistemas que usam a mesma conta no mesmo minuto.
- **LGPD**: CPF de pagadores aparece mascarado nas listagens; o completo só no detalhe de uma cobrança.
- **Texto de terceiros** (descrição de Pix, nome do pagador) é tratado como dado: sanitizado e sem Markdown ativo.
- **PDF**: só na pasta configurada, nome gerado pelo servidor, nunca sobrescreve, arquivo com permissão 600.
- **Outros MCPs**: o extrato traz textos de terceiros. Não deixe aprovação automática ("permitir sempre") para tools que enviam e-mail, mensagens ou acessam sites na mesma conversa.

## Solução de problemas

| Sintoma | Causa provável | O que fazer |
|---------|----------------|-------------|
| "recusou as credenciais (HTTP 400/401/403)" | Client ID/Secret errados, ambiente trocado ou integração sem os escopos de leitura | Confira os dados e o campo Ambiente; `inter_verificar_configuracao` |
| "não conectar ao Inter ... certificado mTLS recusado" | Certificado/chave de outra integração ou de outro ambiente | Use os arquivos baixados com esta integração |
| "certificado venceu" | Validade expirada | Gere novo certificado na integração e atualize os arquivos |
| "limita a 5 pedidos de token por minuto" | Muitos reinícios ou outro sistema usando a mesma integração | Aguarde 1 minuto |
| Extrato com datas antigas no sandbox | Dados fictícios do ambiente de testes do Inter | Normal no sandbox |
| Extrato com "Atenção: ... ficaram de fora" ou "campos fora do formato" | O Inter mandou um campo num formato que o MCP não reconhece; as demais movimentações aparecem normalmente | Confira a movimentação citada no Internet Banking e envie o caminho do campo (ex.: `transacoes[3].valor`) para revisar a integração |

## Rotação e revogação

- **Vazou o client secret ou a chave?** No Internet Banking, revogue a integração do MCP e crie outra. Como ela é exclusiva do MCP, ERP, CRM e outros sistemas não param.
- **Rotação anual**: ao renovar o certificado, atualize os arquivos e reinicie o Claude Desktop.
- **Voltar uma versão**: reinstale o `.mcpb` anterior (Settings → Extensions).

## Desenvolvimento

Requisitos: Node.js 22.12 ou superior.

| Comando | O que faz |
|---------|-----------|
| `npm run check` | Typecheck, lint, testes (sem rede), build e smoke |
| `npm run ping` | Conexão real (com `.env` de sandbox): certificado, token e uma leitura; mostra só status |
| `node --env-file=.env scripts/sandbox-check.mjs '[["inter_consultar_saldo", {}]]'` | Chama tools reais via cliente MCP (só sandbox) |
| `npm run mutate` | Prova por mutação das proteções |
| `npm run fingerprint` | Impressão digital do código (registrada nos relatórios de testes e auditoria) |
| `npm run inspector` | MCP Inspector para exploração manual |

Documentação do projeto: `docs/mcp/` (enquadramento, dossiê da API, ameaças, plano, revisões, testes, auditoria).

## Autor

Velosite — contato@velosite.com.br. Veja CHANGELOG.md.

## Licença

MIT. Veja o arquivo LICENSE. Integração não oficial: não é afiliada nem endossada pelo Banco Inter.
