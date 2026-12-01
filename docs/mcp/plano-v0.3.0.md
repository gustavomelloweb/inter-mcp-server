# Plano v0.3.0 — emitir e alterar cobrança (confirmado em 01/12/2026: teto R$ 5.000, teste real autorizado)

## Tools novas (só com WRITE_LEVEL=high, mesmo token de escrita da v0.2)
1. `inter_emitir_cobranca` (R2): uma cobrança por chamada (boleto + Pix).
   - Entrada: seu_numero, valor, vencimento, dias_para_pagar_apos_vencimento (0–60, padrão 0), pagador (cpf_cnpj, nome, endereço completo, e-mail, telefone opcional), multa_percentual e juros_percentual_mes (opcionais; ausentes = sem multa/juros), mensagem (até 5 linhas).
   - Antes da prévia: valida CPF/CNPJ, teto de valor, data, e procura o seu_numero no Inter (avisa se já existe).
   - Prévia completa → confirmação humana → POST → mostra código, situação, linha digitável e Pix quando prontos (ou orienta consultar, se ainda EM_PROCESSAMENTO).
   - Resultado incerto: procura pelo seu_numero; nunca repete.
2. `inter_alterar_cobranca` (R2): muda vencimento e/ou valor de cobrança em aberto.
   - Pré-checagem (A_RECEBER/ATRASADO), prévia "antes → depois", confirmação humana, PATCH, aviso de até 30 min para refletir.

## Ajuste da v0.2
3. `inter_cancelar_cobranca` passa a enviar o código oficial do motivo (PAGODIRETOAOCLIENTE, APEDIDODOCLIENTE, SUBSTITUICAO, ACERTOS).

## Configuração nova
- `INTER_VALOR_MAXIMO` (padrão 5000): teto por cobrança emitida ou alterada; acima disso a tool recusa.

## Fora do escopo
Emissão em lote, desconto, editar pagador/multa/juros depois de emitir, pagamentos, Pix enviado, TED.

## Waves
- W5: emitir (schemas, validações, prévia, execução, incerteza) + testes.
- W6: alterar + ajuste do motivo de cancelamento + testes.
- Teste real no sandbox: emitir MCPTEST3 (R$ 2,50, pagador fictício), alterar vencimento, cancelar.
- Auditoria independente do delta, release 0.3.0 (.mcpb com o campo de teto de valor).
