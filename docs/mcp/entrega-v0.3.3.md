# Entrega v0.3.3 — MCP Inter

**Data:** 01/12/2026 · **Tag:** v0.3.3 · **Impressão digital:** `8fd48b610a739acd8673e3ee65a4a8264b12fceaab4f239734533110626d5fe1`

## 0.3.3 (correção de instalação)
- O servidor fechava logo depois de iniciar no Claude Desktop, sem mensagem, quando um campo vinha num formato inesperado (ex.: "Sandbox", "High", pasta como `${HOME}/...`).
- Agora esses formatos são aceitos; com configuração inválida, o MCP fica no ar só com `inter_verificar_configuracao`, que diz qual campo corrigir; o erro também vai para o log.
- Testes 440/440; auditoria independente: aprovado com ressalvas baixas (ver ameacas.md).

## O que mudou na 0.3.2 (em relação à 0.3.1) (revisão interna + auditoria)
- Campos de texto do pagador (nome, endereço, número, complemento, bairro, cidade) recusam links, sites, e-mails, chaves, telefones e pedidos de contato por Pix/WhatsApp. CPF ou raiz do CNPJ do próprio pagador no nome (MEI) é aceito.
- Trava contra confirmações simultâneas em emitir, alterar e cancelar (alterar e cancelar a mesma cobrança também não saem juntos). Um seu_numero enviado ao Inter nos últimos 30 minutos é recusado antes da prévia; libera em recusa clara do Inter ou quando a cobrança criada consta encerrada.
- Instalador: campo opcional não preenchido vale como vazio.
- Pacote sem o arquivo morto `tools/demo.js` (build limpa a pasta).
- Diagnóstico testa a permissão de escrita quando o nível é high.
- Prévia da alteração destaca queda de mais de 50% ou aumento acima de 2 vezes.
- Falha local de certificado numa escrita deixa de ser tratada como resultado incerto.

## Duas chaves (mesma impressão digital)
| Chave | Resultado |
|------|-----------|
| 1. Testes | 435/435, smoke OK, mutações 131/131 na rodada completa e 100% nas regras alteradas depois, `npm audit` 0 |
| 2. Auditoria independente | Rodadas 1 e 2: aprovado com ressalvas (corrigidas). Rodada 3: **APROVADO** |

Sem novo teste no sandbox real nesta versão: as chamadas ao Inter não mudaram (só validações locais antes do envio).

## Limitações conhecidas (baixas)
- Razão social terminada em "Ltda. ME" ou "Cia. Co" é recusada: escreva "Ltda ME".
- Nome com ".com" colado, "Pix", "Zap" ou "Chave" (ex.: "Chave de Ouro Ltda") é recusado.
- Endereço numa linha só com mais de 10 dígitos é recusado: use os campos número e complemento.
- O filtro do pagador é uma segunda barreira; a prévia que você confirma continua sendo a principal.
- Sem limite diário de emissões (só teto por cobrança); aviso de operação incerta some ao reiniciar; instalação real no Claude Desktop ainda não testada.
