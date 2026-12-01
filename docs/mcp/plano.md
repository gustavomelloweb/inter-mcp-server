# Plano: inter-mcp-server v0.1.0
Status: confirmado em 2026-12-01 (Gustavo: "sim, confirmo"). Credencial de sandbox: integração nova dedicada ao MCP (opção b).

## Resumo
- **Objetivo**: MCP do Banco Inter reutilizável por qualquer empresa, para consultar saldo, extrato e cobranças (boleto + Pix).
- **Transporte**: stdio, local. Distribuição por `.mcpb` no Claude Desktop e por config no Claude Code.
- **WRITE_LEVEL do MVP**: none (só leitura). O pedido de token traz apenas `extrato.read boleto-cobranca.read`.
- **Ambiente padrão**: sandbox. Produção só com `MCP_ENV=production`.
- **Pasta do projeto**: `/Users/gmfortunato/Projetos/velosite/inter-mcp-server`.
- **Stack**: Node 22 + TypeScript + SDK MCP oficial v2, a partir do template validado do squad (`scaffold.mjs --transport stdio`), com `undici` para o mTLS.

## Waves

### Wave 0: fundação (autenticação mTLS + OAuth)
- **Entregas**:
  - scaffold verde;
  - `src/constants.ts` com as URLs oficiais;
  - configuração `INTER_CLIENT_ID`, `INTER_CLIENT_SECRET`, `INTER_CERT_PATH`, `INTER_KEY_PATH` e, opcional, `INTER_CONTA_CORRENTE`, `INTER_PDF_DIR`;
  - novo `src/inter-auth.ts`:
    - agente mTLS;
    - token por escopo com cache e trava de concorrência;
    - renovação única em 401;
    - 429 do token sem retry;
  - `http-client` usando o agente e o token, sem remover nenhuma proteção do template;
  - `npm run ping` no sandbox;
  - verificação das lacunas 1, 3, 4 e 5 do dossiê.
- **Testes** (sem rede, com mocks):
  - cache e expiração do token;
  - concorrência (10 chamadas simultâneas geram 1 pedido de token);
  - 401 renova uma vez;
  - 429 no token não repete;
  - segredo nunca aparece em erro ou log;
  - certificado vencido e chave ausente geram erro claro;
  - aviso de permissão aberta e de pasta sincronizada;
  - host de produção nunca usado em sandbox.
- **Controles**: C1, C3, C4, C7, C10.
- **Aceite**: `npm run check` e `npm audit --audit-level=high` verdes; ping no sandbox com HTTP 200; `docs/mcp/revisoes/wave-0.md` aprovado.

### Wave 1: posição financeira e diagnóstico
- **Tools**: `inter_verificar_configuracao`, `inter_consultar_saldo`, `inter_consultar_extrato`. Remove as tools demo do template.
- **Testes**:
  - contrato de cada tool, com limites de data, 90 dias e página até 100;
  - mapeamento do extrato só com campos estáveis;
  - texto externo sanitizado e marcado;
  - alerta de escopo excessivo.
- **Controles**: C2, C3, C5, C8.
- **Aceite**: check verde; chamada real no sandbox das 3 tools; revisão da wave aprovada.

### Wave 2: cobranças
- **Tools**: `inter_listar_cobrancas`, `inter_consultar_cobranca`, `inter_resumir_cobrancas`.
- **Testes**:
  - filtros e enums oficiais;
  - período até 366 dias;
  - CPF mascarado na lista e completo no detalhe;
  - UUID inválido recusado antes de chamar a API;
  - nome do pagador sanitizado.
- **Controles**: C5, C8, C9.
- **Aceite**: check verde. Chamadas reais no sandbox sobre cobranças criadas por um **script de fixture**, que usa o endpoint de emissão do sandbox fora do MCP e nunca roda em produção. Revisão aprovada.

### Wave 3: PDF e webhook
- **Tools**: `inter_salvar_pdf_cobranca`, `inter_consultar_webhook`.
- **Testes**:
  - nome de arquivo gerado e filtrado;
  - sem sobrescrita;
  - pasta e arquivo com permissões 700/600;
  - conteúdo sem `%PDF` recusado;
  - limite de 5 MB;
  - URL do webhook sem query string;
  - janela de callbacks até 7 dias.
- **Controles**: C5, C6, C8.
- **Aceite**: check verde; PDF real salvo a partir do sandbox; revisão aprovada.

Depois das waves, as fases fixas do workflow:
- testes completos com matriz adversarial e prova por mutação (chave 1);
- 10 avaliações no sandbox;
- auditoria por subagente independente (chave 2);
- empacotamento `.mcpb` + README com o passo a passo para criar a integração no Inter;
- entrega.

## Fora de escopo (v0.1)
- Cancelar e dar baixa (v0.2, via `/adicionar-tool`, modo completo, WRITE_LEVEL=high e confirmação humana por elicitation).
- Emitir e editar cobrança (v0.3).
- Pagamentos, Pix enviado, TED: nunca.
- Gestão de webhook e reenvio de callbacks.

## Riscos residuais aceitos
- Certificado e chave mTLS ficam em arquivo no computador do usuário. O Inter exige isso. Mitigado por permissão 600, aviso de pasta sincronizada e escopo mínimo.
- A cota da API é compartilhada por conta: consultas intensas podem atrasar outros sistemas da empresa no mesmo minuto.
- Sandbox só funciona em dias úteis, das 8h às 20h. Extrato e saldo do sandbox são fictícios: o mapeamento do extrato só é confirmado de vez no primeiro uso em produção.
- Os campos dos itens do extrato não estão detalhados na documentação oficial (lacuna 1). O mapeamento é conservador e confirmado no sandbox.
- Trifecta entre servidores (outros MCPs com envio no mesmo cliente) depende de o usuário não aprovar automaticamente as tools de envio.

## Definition of Done (Two-Key Release)
- Chave 1 (QA): pirâmide de testes, matriz adversarial, mutações críticas detectadas, avaliações.
- Chave 2 (segurança): auditoria independente sem achado crítico ou alto aberto, com a mesma impressão digital da chave 1.
- `.mcpb` validado e instalado no Claude Desktop do Gustavo, com chamada real no sandbox.
