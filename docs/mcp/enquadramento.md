# Enquadramento: inter-mcp-server

Data: 2026-12-01 · Responsável: @mcp-chief · Pedido por: Gustavo (Velosite)

## Objetivo
Dar ao Claude acesso seguro à conta PJ do Banco Inter de uma empresa para consultar saldo, extrato e cobranças (boleto + Pix) e, em versões seguintes, cancelar ou dar baixa em cobranças e emitir cobranças avulsas.

O MCP é **independente** do Perfex e de qualquer outro MCP, e **reutilizável**: qualquer empresa instala o próprio, com a própria integração do Inter (client id, client secret, certificado e chave mTLS).

## Quem usa e onde
- Cada empresa instala o seu, no próprio computador, pelo pacote `.mcpb` no Claude Desktop (ou config do Claude Code).
- Na Velosite, o primeiro usuário é o Gustavo, no Mac dele.
- Uma instalação = uma conta Inter. Quem tem várias empresas instala uma vez por empresa (nomes diferentes).

## Épicos
| # | Épico | Operações | Risco provável |
|---|-------|-----------|----------------|
| E1 | Posição financeira | saldo atual/por data; extrato por período, com filtro de entradas/saídas e tipo | R0 |
| E2 | Acompanhar cobranças | listar por período/situação/pagador/seu número; detalhe; resumo por situação; PDF do boleto | R0 |
| E3 | Diagnóstico da integração | configuração ativa (ambiente, conta, escopos concedidos, validade do certificado); webhook cadastrado; callbacks enviados | R0 |
| E4 | Encerrar cobranças | cancelar boleto; "dar baixa" quando o cliente pagou por outro meio (dinheiro, Pix direto, transferência) ou a cobrança foi cancelada no negócio | R3 |
| E5 | Emitir e ajustar cobranças | emitir boleto+Pix avulso; alterar vencimento ou valor | R2 |

## MVP (v0.1.0)
E1, E2 e E3, só leitura (R0).

## Roteiro depois do MVP
- v0.2.0: E4 (cancelar e dar baixa), via `/adicionar-tool`, com WRITE_LEVEL=high e confirmação humana.
- v0.3.0: E5 (emitir e editar), via `/adicionar-tool`.

## Fora de escopo
- Pagamentos, Pix enviado, TED, agendamentos e qualquer operação que tire dinheiro da conta (nem como roadmap).
- Gestão de webhook (criar/excluir) e reenvio de callbacks: alteram a integração de outros sistemas da empresa.
- Integração com Perfex, Asaas ou outros sistemas (cada sistema usa o seu MCP).
- Pix cobrança imediata (API Pix): pode virar épico futuro.

## Transporte: stdio
Nenhum gatilho de remoto: cada empresa usa no próprio computador, um usuário por instalação, credencial na máquina do dono da conta. Distribuição por `.mcpb` (credenciais em `user_config` sensível, guardadas pelo app).

## Modo do fluxo: enxuto (v0.1)
MVP só com R0 + stdio. Ameaças em formato curto, mas com os controles específicos do Inter (mTLS, cota de token, dados pessoais de pagadores, texto externo no extrato). Auditoria independente continua obrigatória. A v0.2 (R3) entra em modo completo.

## Chave de ligação com outros sistemas
Não se aplica no MVP (MCP independente). Para quem quiser cruzar com outro sistema, os campos úteis são `seuNumero` (até 15 caracteres, definido por quem emite) e `codigoSolicitacao` (UUID do Inter).

## WRITE_LEVEL alvo do MVP: none

## Conectores existentes
Busca no diretório de conectores em 2026-12-01 por "banco inter", "boleto", "pix cobrança": nenhum conector do Inter (nem documentação, nem operacional). Construir.

## Decisões do usuário (2026-12-01)
- Distribuição: cada empresa instala o seu (.mcpb local).
- v0.1 só consulta; cancelar e baixar na v0.2.
- "Dar baixa" = encerrar o boleto quando a cobrança foi cancelada no negócio por qualquer motivo, ou quando o cliente pagou por outro meio (dinheiro, Pix direto etc.).
- Emissão de cobranças: sim, numa versão posterior.
