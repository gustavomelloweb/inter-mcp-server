# Auditoria de segurança: inter-mcp-server v0.1.0

## Rodada 1
Commit: c07a719 · Impressão digital: `92e6273db4bbdcca80ab8380e749f08f23818ad93a5096deefa6e20d70077458`
Independência: **subagente** sem acesso à conversa nem ao histórico da construção, só aos artefatos do projeto.

### Evidência executada pelo auditor
- `npm ci`: 0 vulnerabilidades, `ignore-scripts` ativo.
- `npm run check`: 228/228 testes, build e smoke ("8 de leitura, 0 de escrita").
- `npm audit --audit-level=high`: 0.
- `npm run mutate`: 61/61.
- Sondas adversariais próprias fora do projeto (fetch falso). Nenhuma chamada à API real.

### Verificações sem achado (resumo do auditor)
- Nenhum segredo em código, testes ou histórico. Redação confirmada para client secret, client id e token, cru e codificado em URL. Erros de token descartam o corpo. Erros de credencial mostram só o nome do arquivo. Nada de stack trace ao modelo.
- fetch só em `http-client.ts` e `inter-auth.ts`, com `redirect: "error"`. Agent com `rejectUnauthorized: true`. Hosts fixos.
- Caminhos montados com `apiPath`/`buildUrl`. Nenhuma tool aceita URL ou caminho. Código da cobrança validado como UUID.
- Retry só em GET/HEAD. As 8 tools são R0, com annotations coerentes. Token pede só leitura.
- Toda resposta passa por `parseUpstream`. IDs, datas e códigos validados por regex. Texto externo sanitizado e com `markdownSafe` (exceção: M-02).
- PDF: pasta fixa, link simbólico recusado, nome gerado, `O_CREAT|O_EXCL|O_NOFOLLOW`, permissão 600, `%PDF-` e 5 MB.
- Webhook reduzido a protocolo, host e caminho. Descrições das tools sem instruções escondidas. Trifecta sem canal de saída neste servidor, com orientação no README para a trifecta entre servidores.
- Cadeia de suprimentos: `.npmrc` com `ignore-scripts` e `engine-strict`, integrity no lockfile, undici necessário (mTLS), 7.30.2 sem vulnerabilidade conhecida.

### Achados
| ID | Severidade | Local | Achado | Correção | Status |
|---|---|---|---|---|---|
| M-01 | MÉDIO | inter-auth.ts, http-client.ts | Sem pausa entre chamadas depois de 429 ou recusa no token: 10 chamadas geravam 10 pedidos. Atinge o Perfex no sandbox (integração compartilhada) | Pausa local de 60 s, limite local por minuto, sem renovar token recém-emitido | **Corrigido** (9949ddc) |
| M-02 | MÉDIO | tools/cobrancas.ts | Pix copia e cola interpolado em Markdown sem escape, com regex frouxa | Validar o BR Code (EMV + CRC16) e exibir como código | **Corrigido** |
| M-03 | MÉDIO | tools/cobrancas.ts | Detalhe devolvia CPF completo, e-mail e endereço por padrão (LGPD, minimização) | CPF mascarado e sem contato por padrão; opt-in `incluir_dados_pagador` | **Corrigido** |
| B-01 | BAIXO | tools/arquivos.ts | Erro de `mkdir`/`lstat` expunha o caminho local | try/catch com mensagem genérica | **Corrigido** |
| B-02 | BAIXO | tools/arquivos.ts | Campos dos avisos do webhook sem validação de formato | Regex por campo, `null` se não bater | **Corrigido** |
| B-03 | BAIXO | http-client.ts, constants.ts | Detalhe de erro sem `markdownSafe`; corpo não JSON repassado | `markdownSafe` no detalhe; corpo não JSON ignorado | **Corrigido** |
| B-04 | BAIXO | constants.ts | Retry em 429 sem Retry-After gastava cota | 429 fora de `retryStatuses` | **Corrigido** |
| B-05 | BAIXO | inter-auth.ts | Dias restantes e avisos do certificado congelados no cache | Recarga a cada hora | **Corrigido** |
| B-06 | BAIXO | constants.ts | `IDEMPOTENCY` divergente do dossiê | `seuNumero` | **Corrigido** |
| B-07 | BAIXO (info) | package.json | undici com `^` | Fixado em `7.30.2`; acompanhar avisos da linha 7.x a cada release | **Corrigido** |

### Veredicto da rodada 1: APROVADO (nenhum crítico ou alto)
Mesmo aprovado, todos os achados foram corrigidos. Isso mudou a impressão digital e exige a rodada 2, focada no diff.
