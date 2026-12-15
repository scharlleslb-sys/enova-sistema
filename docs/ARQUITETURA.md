# ENOVA — Documento central de arquitetura e requisitos

Última atualização: Etapa 1 (2026-12-14). Este documento é atualizado ao fim de cada etapa e toda etapa
seguinte deve respeitar as decisões registradas aqui.

## 1. Requisitos

- Prompt mestre oficial: [requisitos/prompt-mestre.md](requisitos/prompt-mestre.md)
- Módulo adicional Dados da Empresa: [requisitos/modulo-dados-empresa.md](requisitos/modulo-dados-empresa.md)
- Planejamento aprovado: documento "ENOVA — Planejamento técnico" (aprovado em 2026-12-14).

Versão 1: programa Windows 100% local (Electron + React + TypeScript + SQLite). Sem servidor, hospedagem
ou Android nesta versão, mas com a arquitetura preparada para PostgreSQL, API online e sincronização.

## 2. Camadas

| Camada | Pacote | Pode depender de | Não pode |
| --- | --- | --- | --- |
| Interface | `apps/desktop/src/renderer` | contracts | acessar banco, Node ou arquivos; conter regra de negócio |
| Ponte segura | `apps/desktop/src/preload` | — | expor algo além de `enova.call` e `enova.desktop` |
| Transporte | `apps/desktop/src/main/ipc.ts` | todos | conter regra de negócio (só valida, resolve a sessão e chama o serviço) |
| Contratos | `packages/contracts` | zod | depender de Electron, Node ou banco |
| Regras de negócio | `packages/core` | contracts | importar Electron, SQL ou drizzle |
| Dados | `packages/data` | core, contracts | ser importado pela interface |
| Backup | `packages/backup` | data, contracts | — |

Fluxo de toda operação: interface → `enova.call(nome, dados)` → validação zod → sessão e permissão →
serviço do core dentro de transação → repositórios → auditoria + change_log → resposta `{ok, data}` ou `{ok:false, error}`.

Na fase online, o transporte IPC é trocado por HTTP (as operações já são nomeadas e validadas) e o
pacote data ganha uma implementação PostgreSQL das mesmas interfaces de `packages/core/src/ports.ts`.

## 3. Regras obrigatórias para todas as etapas

1. **Identificadores**: UUID v7 em texto (`newId()`). Números legíveis (OS, laudo, garantia) são colunas
   separadas, sequenciais, únicas e geradas dentro de transação.
2. **Colunas comuns**: `id, created_at, updated_at, created_by, updated_by, version, deleted_at, deleted_by,
   origin_device_id, legacy_id` em toda tabela de negócio (ver `common()` em `schema.ts`).
3. **Datas** em ISO 8601 UTC (texto). **Dinheiro** em centavos (inteiro). Nunca ponto flutuante para valores.
4. **Nada é apagado** de verdade: exclusão lógica. Pagamentos, movimentos de caixa e de estoque só recebem
   inserções; correção = estorno/ajuste com justificativa.
5. **Permissões** são conferidas no serviço (`requirePermission`), nunca só na interface. Novas operações
   entram em `PERMISSION_CATALOG` (packages/contracts/src/permissions.ts).
6. **Transações**: toda escrita passa por `uow.run(...)`. Operações financeiras sempre em uma única transação.
7. **Auditoria**: toda alteração relevante grava `audit_log` (quem, quando, o quê, antes/depois) e o
   repositório grava `change_log` (futura fila de sincronização).
8. **Arquivos** (fotos, PDFs, anexos) ficam na pasta de dados, nomeados por UUID; o banco guarda caminho
   relativo, tamanho e hash. Nunca blobs grandes no SQLite.
9. **Documentos emitidos** guardam cópia congelada dos dados da empresa no momento da emissão.
10. **Cores e nomes de status** de OS só em `packages/contracts/src/os-status.ts`.
11. **Sem dados fictícios, botões sem função ou telas demonstrativas.** O menu mostra apenas módulos prontos.
12. Mudanças no banco: alterar `schema.ts` → `pnpm db:generate` → migration versionada. O programa faz
    backup automático antes de aplicar migrations em uma base existente.

## 4. Pasta de dados (padrão `C:\ENOVA\Dados`, configurável)

Programa em `C:\ENOVA\Programa` (instalador) e dados em `C:\ENOVA\Dados`, a pedido da Enova. Instalações antigas
(`Documentos\ENOVA`) são copiadas automaticamente na primeira abertura, mantendo a cópia antiga.

```
ENOVA/
  Database/        enova.db (SQLite WAL)
  Backups/         arquivos .enova
  Fotografias/ Documentos/ Clientes/ Equipamentos/ OrdensServico/
  Laudos/ Garantias/ Relatorios/ Empresa/
  Logs/            enova-AAAA-MM.log
```

`%APPDATA%\ENOVA\config.json` guarda só o caminho dessa pasta. "Mover para outra pasta" copia tudo,
reinicia usando o novo local e mantém a pasta antiga.

## 5. Banco de dados (estado atual)

| Tabela | Uso |
| --- | --- |
| app_meta | identificador do computador (device_id) |
| users, user_permissions | usuários, perfil (admin/funcionário), permissões por módulo e operação |
| sessions | sessões (hash do token, expiração, bloqueio por inatividade) |
| audit_log | histórico de atividades (somente inserção) |
| change_log | registro de alterações por registro, futura fila de sincronização |
| settings | configurações (ex.: `security`) |
| backups_history | backups gerados e verificados |
| company_profile | dados da empresa (cadastro, endereço, informações comerciais, cor da marca, preferências dos documentos) |
| company_assets | logo, assinatura e carimbo; trocar uma imagem desativa a anterior, que fica guardada no histórico |
| customers | clientes (PF/PJ, documento, contatos, endereço); `name_search` normalizado para pesquisa e duplicidade |
| equipment | equipamentos do cliente; campos de configuração conforme o tipo; `search_text` para pesquisa |
| visual_inspections | avaliações visuais (estado geral, itens observados e acessórios, cada um com observação); imutáveis; a avaliação de entrada guarda o `service_order_id` da OS |
| photos | fotos (arquivo em `Fotografias/Equipamentos/<id>/`, miniatura `_mini.jpg`); substituir exclui a anterior logicamente e mantém o arquivo |
| sequences | numeradores (ex.: `os`); o próximo número é tirado dentro da mesma transação que grava a OS |
| service_orders | ordens de serviço: número sequencial único, status, datas de entrada/mudança/conclusão/entrega/cancelamento, defeito relatado, diagnóstico, observações, quem retirou, motivo do cancelamento |
| service_order_events | histórico da OS (abertura, avaliação, status, textos com antes/depois, fotos, impressão, entrega, cancelamento); **imutável**: gatilhos do SQLite recusam UPDATE e DELETE |
| services | serviços cadastrados (preço padrão, tempo estimado, garantia, ativo/inativo); `search_text` para pesquisa |
| products | produtos e componentes (códigos interno e de barras únicos, custo, preço, estoque atual e mínimo, fornecedor, garantia, foto em `Fotografias/Produtos/<id>/`) |
| service_order_items | serviços e produtos lançados na OS: cópia do nome, detalhe, garantia e preço do cadastro no momento; quantidade, valor unitário, desconto (R$ ou %), totais em centavos, uso da peça e nº de série; remover = exclusão lógica + evento no histórico |
| payment_methods | formas de pagamento: 6 padrão (dinheiro, PIX, cartões, transferência, boleto) e outras cadastráveis; `kind` separa dinheiro físico do resto para o caixa |
| payments | pagamentos das OS: valor, data, forma (cópia do nome e do tipo), quem recebeu, nº de comprovante sequencial, `request_id` único contra duplicidade, excedente (crédito do cliente), estorno com justificativa; gatilhos impedem apagar e alterar valores; `cash_session_id` = caixa em que entrou (gravado uma única vez) |
| cash_sessions | caixas: número sequencial, abertura (valor inicial em dinheiro, quem, quando), fechamento (esperado, contado, diferença, justificativa), reaberturas; só um caixa aberto por vez (índice único parcial); nunca apagados |
| cash_movements | movimentações do caixa: entrada de OS, estorno de OS, entrada avulsa, saída (despesa, compra, fornecedor, retirada), sangria, suprimento; forma e tipo de pagamento; OS, cliente e comprovante de origem; um pagamento gera no máximo uma entrada e um estorno (índice único); cancelamento com justificativa; gatilhos impedem apagar e alterar valores |
| document_issues | cada documento emitido, com a cópia congelada (snapshot) dos dados e das imagens da empresa no momento da emissão |

Modelo completo planejado (próximas etapas): ver seção "Modelagem inicial do banco" do planejamento aprovado.

## 6. Backup e restauração

- Arquivo `.enova` (zip) com `manifest.json`, `database/enova.db` (cópia consistente pela API de backup do
  SQLite) e `files/...` (fotos e documentos). O manifesto tem versão, contagem por tabela e SHA-256 de cada arquivo.
- Todo backup é verificado após gerado (hashes, `integrity_check`, chaves estrangeiras, contagens).
- Backup automático antes de migrations e antes de restaurações.
- Restauração: confere o arquivo, faz backup de segurança, substitui o banco (o anterior é guardado como
  `enova.db.antes-da-restauracao-<data>`), copia os arquivos sem apagar os atuais e reinicia.
- Backup agendado, segundo destino e retenção: Etapa 12 (o manual já permite escolher qualquer pasta).

## 6.1 Dados da Empresa e documentos

- Os dados da empresa ficam em `company_profile`; as imagens são copiadas para `ENOVA/Empresa/` (PNG, reduzidas
  só acima de 2400 px, sempre mantendo a proporção) e registradas em `company_assets` com SHA-256.
- Todo documento é gerado pelo pacote `documents` (HTML A4 → PDF pelo próprio Electron). Cabeçalho, rodapé,
  contatos, assinaturas, carimbo, observações padrão e mensagem vêm das preferências da empresa.
- Ao emitir, o documento grava em `document_issues` a cópia dos dados da empresa daquele momento.
  Alterar os dados depois **não muda** documentos já emitidos.
- A cor da marca (`brandColor`) gera a paleta da tela em tempo de execução e é usada como cor de destaque nos documentos.
- CEP: consulta ao ViaCEP pela internet; sem conexão, o endereço é digitado manualmente.

## 6.2 Clientes e equipamentos

- Mesmo CPF/CNPJ é bloqueado. Telefone, e-mail ou nome iguais pedem confirmação ("Salvar mesmo assim").
- Edição com controle de versão: se outra pessoa salvou antes, a alteração é recusada (preparação para vários dispositivos).
- Histórico do cliente = auditoria do cliente + de todos os equipamentos que já foram dele.
- Fotos: o arquivo original é copiado sem alteração (vale como registro); só acima de 2400 px é recomprimido.
- Relatório fotográfico: documento emitido em `Relatorios/AAAA/`, com cópia congelada da empresa.
- A ficha do cliente e a do equipamento listam as OS e têm o atalho "Nova OS".

## 6.3 Ordens de serviço

- Abertura guiada: cliente → equipamento → defeito relatado → avaliação visual e acessórios → fotos → confirmar.
  A OS, a avaliação de entrada e os eventos são gravados numa única transação; as fotos são gravadas em seguida.
- Equipamento com OS em aberto: o sistema avisa e só abre outra com confirmação.
- Status oficiais e cores ficam centralizados em `packages/contracts/src/os-status.ts`; as transições permitidas
  ficam em `OS_TRANSITIONS` (`orders.ts`) e são verificadas no serviço, nunca só na tela.
- Cancelar exige permissão própria (`os.cancelar`) e justificativa. Entregue e Cancelada são finais: textos não
  podem mais ser editados.
- Toda alteração gera evento no histórico da OS (com antes/depois) e entrada na auditoria.
- PDF da OS: documento emitido em `OrdensServico/AAAA/` com cópia congelada dos dados da empresa.
- Início: cartões por status (cores oficiais, clicáveis), OS recebidas hoje, concluídas e entregues no mês, tempo
  médio até concluir e alertas de OS paradas há 7 dias ou mais, orçamentos aguardando e equipamentos prontos.
  Datas do painel e dos documentos usam o horário de Brasília.

## 6.4 Serviços e produtos

- Cadastros independentes. Usado em OS não pode ser excluído, só inativado; inativo some da escolha mas continua
  nas OS antigas (o item guarda nome, detalhe, garantia e preço do cadastro no momento da inclusão).
- O valor cobrado é do item da OS; alterar o cadastro nunca muda OS já lançadas.
- Cálculo único em `computeItem`/`computeTotals` (`contracts/catalog.ts`), usado pela tela e pelo serviço.
  Desconto em reais ou percentual, nunca maior que o item. Valores em centavos.
- OS entregue ou cancelada não aceita mudança de itens. Toda inclusão, alteração e remoção vai para o histórico
  da OS (com antes/depois) e para a auditoria.
- Estoque: nesta etapa o estoque atual é editado no cadastro (com auditoria). Lançar produto na OS **não** baixa
  estoque; a baixa e as movimentações entram no módulo de estoque (Etapa 8).
- Alerta no Início para produtos ativos no estoque mínimo ou abaixo.

## 6.5 Orçamento e pagamentos

- Orçamento = itens da OS → desconto do grupo (serviços/produtos, em R$ ou %) → desconto geral. Conta única em
  `computeQuote` (`contracts/payments.ts`). Campos do orçamento ficam em `service_orders`.
- Aprovação/recusa registra quem decidiu, como (presencial, telefone, WhatsApp, e-mail), observação/motivo, o valor
  e o funcionário. Permissão própria (`os.aprovar_orcamento`). Aprovar com a OS em "Aguardando aprovação" passa para
  "Serviço em andamento". Mudar itens ou descontos depois da decisão marca o orçamento como "Alterado" (nova decisão).
- Aprovar não é pagar. Pagamentos: vários por OS, parciais, qualquer forma; saldo = total final − pagamentos válidos.
  Acima do saldo só com confirmação, e a diferença fica registrada como crédito do cliente.
- Pagamento não é alterado nem apagado (também no banco, por gatilho). Estorno exige permissão e justificativa e
  mantém o registro. Tudo vai para o histórico da OS e para a auditoria.
- PDFs: orçamento (`Orcamentos/`) e comprovante de pagamento (`Comprovantes/`, marcado ESTORNADO quando for o caso).
- Laudo técnico (campo `diagnosis`) aceita texto formatado; o HTML é limpo por lista de marcações permitidas
  (`contracts/richtext.ts`) antes de gravar e ao gerar documentos.
- Código formatado com Prettier (`.prettierrc`, 140 colunas).
- PDF do laudo técnico (`Laudos/`): identificação, defeito, avaliação visual, laudo formatado e itens lançados, sem valores.

## 6.6 Caixa

- Pagamento registrado na OS entra sozinho no caixa aberto, na mesma transação (`cashOnPayment` em `core/cash.ts`).
  O índice único (pagamento + tipo) impede lançar duas vezes.
- Sem caixa aberto vale a regra configurável `cash.noSessionRule` (tela do Caixa): **pendente** (padrão; o pagamento
  é gravado e entra no próximo caixa aberto, com a data original e marcado "recebido com o caixa fechado") ou
  **bloquear** (recusa o pagamento até alguém abrir o caixa). A tela de pagamento avisa antes.
- Estorno de pagamento que já entrou em algum caixa gera uma saída no caixa aberto, ou no próximo a ser aberto.
  Pagamento que nunca entrou no caixa não mexe no caixa.
- Dinheiro esperado na gaveta = valor inicial + entradas em dinheiro − saídas em dinheiro (sangria, despesas e
  estornos em dinheiro). PIX, cartões, transferência e boleto ficam separados ("recebido fora da gaveta"); cartões
  pelo valor bruto. Conta única em `cashSummary` (`contracts/cash.ts`).
- Saída em dinheiro maior que o dinheiro da gaveta é recusada. Lançamento manual errado é cancelado com motivo,
  só com o caixa aberto; os de OS seguem o pagamento (desfaz-se estornando na OS).
- Fechamento grava esperado, contado, diferença e justificativa (obrigatória se houver diferença) e gera o
  relatório em PDF (`Caixa/`). Reabrir: somente administrador, com motivo; o fechamento anterior fica na auditoria.
- Saldo atual do caixa = valor inicial + todas as entradas − todas as saídas = dinheiro na gaveta + PIX/cartões/outros.
- Previsão de entrada (`cashForecast`): soma do saldo a receber das OS com orçamento aprovado e não canceladas; OS
  com pagamento parcial entra só pelo que falta. Não faz parte do saldo do caixa.
- Permissões: `caixa.visualizar`, `caixa.abrir_fechar`, `caixa.lancar`, `caixa.reabrir` (+ perfil administrador).

## 6.7 Estoque

- O estoque do produto só muda por movimentação (`stock_movements`, imutável por gatilhos): inicial, entrada
  (custo médio), saída com motivo, ajuste de inventário, uso e devolução de OS, compra e compra cancelada. Cada uma
  guarda data, quantidade, saldo depois, motivo, usuário e origem (OS, compra, fornecedor).
- Peças da OS (`syncOrderStock` em `core/stock.ts`): saem do estoque no evento configurado em `stock.consumeOn`
  (padrão: serviço concluído; ou orçamento aprovado, ou entregue). Orçamento não aprovado nunca baixa. Cancelar a OS
  ou recusar o orçamento devolve. Alterar itens depois da baixa ajusta a diferença. "Dar baixa agora" força a baixa.
- OS entregue ou cancelada pode ser **reaberta** (`orders.reopen`, permissão `os.reabrir`), com status de destino e
  motivo; fica no histórico e na auditoria, e o estoque é recalculado.

## 6.8 Financeiro

- Nada é contado duas vezes (`ledgerBetween` em `core/finance.ts`):
  - recebimento de OS: o pagamento da OS é a origem (o caixa só espelha);
  - entrada avulsa e saída do caixa: receita e despesa; retirada do dono fica fora do resultado; sangria e
    suprimento não contam (só mudam o dinheiro de lugar);
  - conta quitada **pelo caixa**: conta o lançamento do caixa (`cash_movements.bill_id`); cancelar esse lançamento
    reabre a conta;
  - conta quitada **fora do caixa** (banco): conta a própria conta.
- Contas a pagar e a receber (`finance_bills`): número, categoria, fornecedor/cliente, vencimento; nunca apagadas
  (gatilho), canceladas com motivo; valor travado depois de paga.
- Compras (`purchases`, `purchase_items`): dão entrada no estoque com custo médio e geram a conta a pagar (a prazo ou
  paga na hora, pelo caixa ou banco). Cancelar a compra tira as peças do estoque e cancela a conta em aberto; compra
  já paga exige desfazer o pagamento antes.
- Custo das peças (pedido do Scharlles): cada saída de peça para a OS guarda o custo médio do momento
  (`stock_movements.unit_cost_cents`). O resultado desconta só o custo das peças das OS finalizadas no período
  (OS que ainda não baixou o estoque usa o custo atual do produto). Compra de peças/mercadorias (categoria `compra`)
  vira estoque e não é despesa no resultado, para não contar o mesmo custo duas vezes; aparece à parte como
  "compras pagas". Resultado = recebido − taxas − custo das peças usadas − despesas.
- Taxas e prazos de cartão: `payment_methods.fee_bp` (centésimos de %) e `settle_days`. Cada pagamento guarda a taxa
  e o dia em que cai na conta (`payments.fee_cents`, `available_on`) na hora do recebimento; mudar a taxa não altera o
  passado.
- Visão do período: faturamento (OS concluídas, serviços e produtos) × recebido (bruto, taxas, líquido) × despesas ×
  resultado; pendências de hoje (saldo das OS aprovadas, contas a receber/pagar, vencidas, cartões a cair); grupos por
  forma de pagamento e por categoria; relatório em PDF (`Financeiro/`). Datas no horário de Brasília.
- Permissões: `financeiro.visualizar`, `financeiro.lancar`, `financeiro.editar` (compras exigem também
  `estoque.movimentar`).

## 6.9 Laudos técnicos e garantias
- Tabelas `technical_reports`, `warranties` e `warranty_claims` (migration 0009). Nenhuma pode ser apagada (triggers).
- Laudo: rascunho → emitido (ou cancelado com motivo). Depois de emitido, o banco recusa qualquer mudança nos campos (trigger `issued_locked`). Pode nascer da OS (`techReports.fromOrder`, já traz defeito, laudo e configuração) ou avulso (cliente + equipamento). Fotos escolhidas entre as do equipamento/OS (até 24). PDF guardado em `document_issues`.
- Entrega: `orders.changeStatus` para entregue guarda `delivery_opinion` (migration 0010) e recusa saldo a receber sem `acceptPending`. `orders.deliveryTerm` gera o termo de entrega (PDF em `OrdensServico/`).
- Garantia: gerada sozinha quando a OS vai para **Entregue**, uma por item (prazo do item ou o padrão da empresa), sem duplicar (`order_item_id` único). Também pode ser cadastrada avulsa. Situação calculada: vigente, vencida, em análise (solicitação aberta) ou encerrada. Termos padrão em `settings['warranty.terms']`.
- Solicitação de garantia: problema relatado → análise → parecer procedente/improcedente (opcionalmente encerra a garantia).
- Painel: alerta de garantias vencendo em 7 dias e de solicitações em análise.

## 6.9.1 Anexos da OS
- Tabela `order_attachments` (migration 0011): só caminho e metadados; o arquivo é copiado sem alteração para `OrdensServico/Anexos/AAAA/OS-N/` (`FileStorage.importFile`, tipos em `ATTACHMENT_TYPES`, até 50 MB). Remover é exclusão lógica (o arquivo fica).

## 6.10 Relatórios
- Catálogo único em `packages/contracts/src/reports.ts` (`REPORTS`): título, grupo (financeiro/operacional → permissões `relatorios.financeiros` / `relatorios.operacionais`), filtros aceitos e colunas. A mesma tabela alimenta a tela, o PDF e a planilha.
- Consultas só de leitura em `packages/data/src/repositories-reports.ts` (SQL agregado). Relatórios financeiros (total que entrou, lançamentos, despesas) reusam `ledgerBetween` do Financeiro, então batem com o resumo financeiro.
- "Total Bruto x Líquido" (pedido do Scharlles): lista tudo que entrou e tudo que saiu (taxas de cartão, custo das peças usadas nas OS finalizadas, despesas) e fecha com o total bruto, o total de saídas e o total líquido, iguais ao resumo do Financeiro (`financeOverview`). Compras de peças e retiradas aparecem como informação, fora do líquido.
- Saída do caixa pode ser ligada a uma OS em aberto (`cash.addMovement.orderId`); o lançamento e o cancelamento entram no histórico da OS.
- PDF: documento interno emitido em `Relatorios/AAAA/` (com cópia dos dados da empresa). Planilha: CSV com `;` e vírgula decimal (abre direto no Excel em português), também em `Relatorios/AAAA/`, com registro na auditoria.

## 7. Segurança

- Janela com `contextIsolation`, `sandbox`, sem `nodeIntegration`, CSP restritiva e bloqueio de navegação externa.
- Senhas com Argon2id. Bloqueio temporário após tentativas erradas. Bloqueio de tela por inatividade.
- Ver [decisoes/0002-sessoes-e-bloqueio.md](decisoes/0002-sessoes-e-bloqueio.md).

## 8. Preparação para online e Android

| Futuro | Já preparado |
| --- | --- |
| PostgreSQL | regras só conhecem interfaces assíncronas; tipos portáveis (UUID texto, centavos, ISO) |
| API HTTP | operações nomeadas com contratos zod; transporte isolado em `ipc.ts` |
| Sincronização | UUID, versão, autor, dispositivo, exclusão lógica e `change_log` por alteração |
| Fotos no servidor | arquivos por UUID com hash, fora do banco |
| Nº da OS com vários dispositivos | servidor emitirá o número; offline usará número provisório |

Não há sincronização simulada: nenhuma tela de sincronização existe até ela ser implementada de fato.

## 9. Pendências conhecidas

- Marca: logos oficiais em `docs/marca/` (recebidas em 2026-12-14). Verde original medido nos arquivos: **#006359**
  (padrão do tema). A tela usa a logo horizontal oficial até outra ser cadastrada em Dados da Empresa.
  Ícone do programa e do instalador gerado da logo quadrada oficial, sem alterar a arte (`apps/desktop/build/icon.ico`).
- Documentos usam a logo cadastrada em Dados da Empresa (o usuário cadastra a oficial uma vez).
- Instalador sem assinatura digital (certificado é opcional e pago).
