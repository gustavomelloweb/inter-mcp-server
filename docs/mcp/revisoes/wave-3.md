# Revisão da Wave 3 — PDF e webhook

Data: 2026-12-01 · Revisor: @mcp-chief

## Evidência (check + audit)
- `npm run check`: 207 testes, build e smoke OK ("tools: 8 de leitura, 0 de escrita").
- `npm audit --audit-level=high`: 0 vulnerabilidades.
- `npm run mutate`: 61/61 detectadas. São 6 novas: O_EXCL, assinatura %PDF, pasta-link recusada, nome filtrado, URL do webhook sem credenciais e query, janela de 7 dias.
- **Chamada real no sandbox**:
  - `inter_salvar_pdf_cobranca`: salvou um PDF de 68 KB (1 página, PDF 1.3, verificado com `file`), com permissão 600.
  - `inter_consultar_webhook`: mostrou o webhook cadastrado (só host e caminho) e 1 aviso com código "falhou · HTTP 530 · tentativa 0". Bate com o histórico do teste de webhook do módulo Perfex em 30/11.
  - A consulta de avisos filtrada por cobrança funcionou. Sem filtro, ela tinha dado 500 na Wave 0; a tool trata o 500 sem esconder o webhook.

## Correção (QA)
- `inter_salvar_pdf_cobranca` devolve o caminho e o tamanho, nunca o conteúdo; o modelo não paga pelos 92 KB de base64.
- `inter_consultar_webhook`:
  - 404 vira "nenhum webhook cadastrado", com orientação;
  - janela padrão de 24 h, máximo de 7 dias;
  - os campos dos avisos são lidos de forma defensiva (o formato não está detalhado na documentação), e o payload bruto nunca é exibido.
- Testes novos (`test/arquivos.test.ts`, 13 testes).

## Segurança (itens tocados)
- **C6**:
  - pasta fixa da configuração, criada com permissão 700, e link simbólico recusado;
  - nome gerado pelo servidor e filtrado;
  - gravação com O_EXCL + O_NOFOLLOW (nunca sobrescreve nem segue link), arquivo 600;
  - conteúdo validado (base64 estrito, `%PDF-`, até 5 MB).
- **C3/C5**: a URL do webhook aparece sem usuário, senha, query e fragmento (podem conter tokens) e passa por sanitização e `markdownSafe`. As mensagens de erro dos avisos também são sanitizadas.
- Nenhuma tool altera o webhook. Criar e excluir webhook e reenviar callbacks continuam fora de escopo.

## Melhorias
- **Registrada:** o caminho do PDF é devolvido com `~/` quando fica dentro da pasta do usuário. É o comportamento esperado para o usuário saber onde abrir.

## Veredicto: aprovada
