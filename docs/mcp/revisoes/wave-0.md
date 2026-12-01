# Revisão da Wave 0 — fundação (mTLS + OAuth)

Data: 2026-12-01 · Revisor: @mcp-chief (com checagem de segurança dos itens tocados)

## Evidência (check + audit)
- `npm run check`: typecheck, lint, 9 arquivos e 179 testes passando, build e smoke OK ("tools: 3 de leitura, 2 de escrita": as demo do template, removidas na Wave 1).
- `npm audit --audit-level=high`: 0 vulnerabilidades. O scaffold nasceu com 10 alertas, todos de dependências de desenvolvimento (eslint/minimatch/cross-spawn); corrigidos com `npm audit fix`, que não mexe em dependências de produção.
- `grep TODO(scaffold)`: vazio. Só `@scaffold-demo` resta, o que é permitido na Wave 0.
- Commits: `scaffold` (template intocado + audit fix) e `wave 0`.

## Correção (QA)
- `src/constants.ts` segue o dossiê:
  - URLs oficiais de sandbox e produção, hosts fixos;
  - `READ_SCOPES` = `extrato.read boleto-cobranca.read`;
  - `RETRY_POLICY` com 2 tentativas, 500 incluído e orçamento de 70 s;
  - erro do Inter lido como `title`, `detail` e `violacoes`, sem o `valor`;
  - ping no sumário de cobranças de hoje.
- `IDEMPOTENCY` ficou no padrão do template de propósito: sem efeito na v0.1, que não tem escritas, e as tools demo dependem dele. Vira `seuNumero` na v0.3. Registrado no próprio arquivo.
- Configuração nova:
  - `INTER_CLIENT_ID`, `INTER_CLIENT_SECRET` (o "segredo" do template), `INTER_CERT_PATH` e `INTER_KEY_PATH`;
  - opcionais `INTER_CONTA_CORRENTE` e `INTER_PDF_DIR`;
  - caminhos só absolutos ou começando com `~/`.
- `src/inter-auth.ts`:
  - certificado e chave lidos sob demanda, validando par, validade, permissões e pasta sincronizada;
  - fetch mTLS com undici 7;
  - token com cache, uma renovação concorrente, 429 sem nova tentativa e 400/401/403 com mensagem de credencial.
- `http-client`:
  - o token vem do provedor; o client secret nunca vai como Bearer (teste dedicado);
  - em 401, uma renovação por chamada (teste contra laço);
  - envia `x-conta-corrente` quando configurada;
  - falha de token conta como "não aplicada".
- Testes ajustados ao novo contrato: retry com 2 tentativas, formato de erro do Inter e helpers com `fakeAuth`/`fakeCredentials`. Foram 31 testes novos de autenticação e configuração. Os certificados de teste são gerados na hora com openssl, nunca credenciais reais.

## Segurança (itens tocados)
- **C1**: o token só pede escopos de leitura (teste confere o corpo `scope`, sem `write`).
- **C3**: client secret, client id e token ficam fora das mensagens e do log (testes); as mensagens de credencial citam só o nome do arquivo (teste).
- **C4**: par trocado, vencido e não-PEM são recusados. Há aviso para menos de 15 dias, chmod aberto e pastas OneDrive, iCloud, Dropbox ou Google Drive (testes).
- **C7**: cache, concorrência (10 chamadas viram 1 pedido), renovação com folga de 5 min, 429 sem retry (testes).
- **C10**: hosts fixos por ambiente, sem variável que troque o host.
- TLS: `rejectUnauthorized: true` explícito; `redirect: "error"` mantido em todas as chamadas, inclusive no token.
- Nova dependência de produção: `undici@^7` (mantida pelo Node.js, engines >= 20.18.1), com audit limpo.

## Melhorias
- **Registrada:** o cache de credenciais vale até o vencimento. Se o usuário trocar os arquivos por um certificado novo antes de vencer o antigo, precisa reiniciar o cliente. O README deve dizer isso.
- **Registrada:** a `inter_verificar_configuracao` (Wave 1) mostra os escopos concedidos. A lacuna 4 do dossiê (o Inter devolve todos os escopos da integração ou só os pedidos?) é confirmada no ping.

## Conexão real no sandbox (2026-12-01)
- O Sandbox do Inter permite UMA integração ativa por conta. O Gustavo decidiu usar a existente ("Perfex Velosite", válida até 30/12), em vez de cancelá-la.
- `npm run ping`:
  - "certificado: válido até 2026-12-30 (28 dias)";
  - "ping OK: ambiente sandbox (https://cdpj-sandbox.partners.uatinter.co), 2142 ms";
  - "escopos concedidos: extrato.read boleto-cobranca.read".
- As credenciais ficaram num `.env` na área de trabalho temporária (permissão 600), fora do repositório e das pastas sincronizadas.
- As lacunas do dossiê foram verificadas; resultados em `dossie-api.md`. A descoberta que muda a implementação é que valores chegam como string em parte dos endpoints.
- O controle C2 é limitado: o token só devolve os escopos pedidos. Registrado em `ameacas.md`.

## Veredicto: aprovada
