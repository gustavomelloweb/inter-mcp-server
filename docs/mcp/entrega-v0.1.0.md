# Entrega: inter-mcp-server v0.1.0

Data: 2026-12-01 · Commit: d60149c (tag v0.1.0) · Impressão digital: `dda39afc2c2ab82d51bd82aefc635d23df2d16551439139fe6d28cc0adab1cbf`

## O que faz
MCP do Banco Inter (conta PJ, API oficial com mTLS + OAuth) para o Claude. Independente de Perfex, ERP ou CRM. Cada empresa instala o seu, com a própria integração. A v0.1 só consulta.

## Tools
| Risco | Tools |
|---|---|
| R0 (leitura) | `inter_verificar_configuracao`, `inter_consultar_saldo`, `inter_consultar_extrato`, `inter_listar_cobrancas`, `inter_consultar_cobranca`, `inter_resumir_cobrancas`, `inter_salvar_pdf_cobranca`, `inter_consultar_webhook` |
| R1 / R2 / R3 | nenhuma |

## Instalação
Pacote `inter-mcp-server-v0.1.0.mcpb` para o Claude Desktop, com Client ID, Client Secret (sensível), certificado e chave escolhidos no seletor de arquivos. Passo a passo e criação da integração no Inter estão no README.

## Como começar com segurança
- Integração de **produção exclusiva do MCP**, só com "Consultar extrato e saldo" e "Consultar cobranças e exportar para PDF".
- Certificado e chave fora do OneDrive, com `chmod 600`.
- Começar com Ambiente = `sandbox`. Passar para `production` depois de "verifique a configuração do Inter" responder **pronto**.

## Duas chaves
- Testes (`docs/mcp/testes.md`): **ok**. 244 testes, 73/73 mutações, smoke, 8 tools reais no sandbox.
- Auditoria independente (`docs/mcp/auditoria-v0.1.0.md`): **ok**, em 3 rodadas com subagentes novos. Nenhum crítico ou alto. Os 3 médios e os 11 baixos foram corrigidos.

## Riscos residuais
- Certificado e chave mTLS ficam em arquivo no computador (exigência do Inter).
- O Inter só devolve os escopos pedidos, então o MCP não detecta permissões a mais na integração. Mitigação: integração só de leitura.
- A cota da API é compartilhada pela conta. O MCP limita os pedidos de token e não repete 429.
- O sandbox tem extrato fictício. O formato dos itens só é confirmado de vez em produção.
- Nit aceito: crase isolada em campo do pagador com opt-in deixa um trecho de código mal fechado no Markdown (só visual).

## Próximos passos
1. Criar a integração de produção e instalar o `.mcpb`.
2. v0.2 via `/adicionar-tool`: `inter_cancelar_cobranca` (cancelar e dar baixa, R3, com confirmação humana). Inclui resolver a idempotência (N-03) e validar o telefone.
3. v0.3: emitir e editar cobrança (R2).
