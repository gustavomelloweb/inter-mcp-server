# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/pt-BR/).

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
