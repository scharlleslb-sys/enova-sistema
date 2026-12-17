# Relatório das etapas

## Etapa 1 — Planejamento e arquitetura (concluída em 2026-12-14)

### O que foi desenvolvido
- Monorepo pnpm com Electron 45, React 19, TypeScript, Mantine 9.
- Banco SQLite (better-sqlite3, modo WAL, chaves estrangeiras) com Drizzle ORM e migrations versionadas,
  aplicadas ao abrir o programa (com backup automático antes, se a base já existir).
- Camada de regras de negócio independente de Electron e de SQL, com interfaces de repositório assíncronas.
- Contratos tipados de todas as operações (zod), com transporte IPC seguro.
- Configuração inicial (cadastro do primeiro administrador).
- Login por usuário ou e-mail, mostrar/ocultar senha, "manter conectado", logout, bloqueio temporário por
  tentativas, bloqueio de tela por inatividade, troca de senha obrigatória no primeiro acesso.
- Usuários: cadastrar, editar, bloquear/desbloquear, redefinir senha, permissões por módulo e operação
  (verificadas no backend), proteção para nunca ficar sem administrador ativo.
- Histórico de atividades (auditoria) e change_log em todas as alterações.
- Configurações: segurança (tentativas, tempo de bloqueio, inatividade), backup manual com escolha de destino,
  histórico de backups, restauração com conferência e backup de segurança, pasta de dados (abrir e mover).
- Pasta de dados `Documentos\ENOVA` com a estrutura do prompt; logs mensais.
- GitHub Actions no Windows: tipos, testes, testes no app e geração do instalador NSIS.

### Como executar
Ver [README.md](../README.md). Resumo: `pnpm install` e `pnpm dev`. Instalador: artefato do GitHub Actions.

### Testes realizados
- 20 testes automáticos de regras (Vitest), rodando no Node e no runtime do Electron:
  configuração inicial, hash de senha, login por usuário/e-mail, mensagem igual para usuário inexistente,
  bloqueio temporário e liberação, expiração e logout, bloqueio por inatividade, troca de senha, duplicidade
  de usuário/e-mail, permissões negadas no backend, bloqueio derruba sessões, sempre um administrador,
  redefinição de senha, auditoria e change_log sem hash de senha, rollback de transação, backup verificado,
  detecção de backup adulterado, arquivo inválido, restauração completa preservando arquivos novos.
- Teste de ponta a ponta no aplicativo real (Playwright + Electron): configuração inicial, cadastro de
  funcionária, backup manual, histórico, troca de senha obrigatória, menu restrito por permissão, dados
  preservados após fechar e reabrir, senha errada recusada.
- Aplicativo empacotado iniciado com sucesso (migrations lidas de `resources/migrations`).

### Concluído
Todos os itens da Etapa 1 do prompt: estrutura de pastas, Electron, React e TypeScript, SQLite, modelagem
inicial, camada de serviços, migrações, login, segurança e backup inicial.

### Pendente / próximas etapas
- Logo, verde original e ícone do instalador (Etapa 2, com Dados da Empresa).
- Backup agendado, segundo destino automático e retenção (Etapa 12).
- O primeiro instalador Windows precisa ser testado por você no computador da loja.

### Decisões técnicas
- [0001 — Drizzle em vez de Prisma](decisoes/0001-drizzle-em-vez-de-prisma.md)
- [0002 — Sessões e bloqueio](decisoes/0002-sessoes-e-bloqueio.md)

## Etapa 2 — Interface, Dados da Empresa e Dashboard (concluída em 2026-12-14)

### O que foi desenvolvido
- **Configurações › Dados da Empresa**: razão social, nome fantasia, CPF/CNPJ (máscara e validação), inscrições,
  telefone e WhatsApp com máscara, e-mail, site, endereço com busca de CEP (ViaCEP, com preenchimento manual sem
  internet), horário, dias de atendimento, garantia padrão, observações comerciais, mensagem dos documentos e
  informações adicionais. Só quem tem "Editar configurações" altera; os demais consultam.
- **Logo, assinatura e carimbo**: escolher arquivo, pré-visualizar com tamanho em pixels, salvar, trocar e remover.
  Imagens guardadas em `ENOVA/Empresa/` mantendo a proporção; a versão anterior fica no histórico.
- **Preferências dos documentos**: logo no cabeçalho, dados da empresa no cabeçalho ou rodapé, contatos,
  assinaturas do técnico e do cliente, uso da imagem da assinatura e do carimbo, observações padrão.
- **Pré-visualizar modelo**: gera um PDF real com o cabeçalho, rodapé e assinaturas que os documentos usarão.
- **Cópia congelada nos documentos**: cada documento emitido guarda os dados da empresa daquele momento.
- **Identidade visual**: logo cadastrada aparece no menu e na tela de entrada; a cor da marca muda o sistema inteiro.
- **Início (dashboard)**: alertas reais (dados da empresa ou logo faltando, nenhum backup ou backup antigo,
  usuários com senha provisória), cada um levando à tela que resolve. Os cartões de OS, financeiro e
  operação entram quando esses módulos forem entregues (nenhum número inventado).
- Abas de Configurações agora ficam no endereço (`/configuracoes/empresa`, `/configuracoes/backup`...).

### Arquivos principais
- `packages/contracts/src/validators.ts` e `api.ts` (contratos da empresa, CEP, documentos, dashboard)
- `packages/core/src/company.ts`, `documents.ts`, `dashboard.ts`
- `packages/documents/src/index.ts` (modelo HTML A4)
- `packages/data/migrations/0001_dados_empresa.sql`, `schema.ts`, `repositories.ts`
- `apps/desktop/src/main/adapters.ts` (imagens, ViaCEP, PDF), `ipc.ts`, `runtime.ts`
- `apps/desktop/src/renderer/src/pages/settings/CompanyTab.tsx`, `pages/HomePage.tsx`, `theme.ts`, `components/Brand.tsx`

### Como executar
Igual à Etapa 1 (`pnpm dev`). A migration `0001_dados_empresa` é aplicada automaticamente ao abrir, com backup antes.

### Testes realizados
- 33 testes automáticos (20 da Etapa 1 + 13 novos), no Node e no runtime do Electron: validação de CPF/CNPJ,
  permissões de ver e editar, auditoria, troca de imagem preservando o histórico, cor da marca, cópia
  congelada que não muda após editar a empresa, preferências do modelo, proteção contra HTML nos dados, alertas do Início.
- Ponta a ponta no aplicativo real: alertas no Início, alerta abrindo a aba certa, CNPJ inválido recusado,
  máscaras, salvar, cor da marca aplicada na tela, logo com pré-visualização e salvamento, logo no menu e
  no login, PDF do modelo gerado de verdade, alertas atualizados, dados preservados após reabrir.
- Não regressão: o teste de ponta a ponta da Etapa 1 continua passando.

### Pendente
- Cadastrar a logo original e o código do verde (feito por você na tela, sem programação).
- Ícone do instalador com a logo (preciso do arquivo da logo).
- A busca de CEP depende de internet; foi testada só a parte manual no ambiente de testes.

## Etapa 3 — Clientes e equipamentos (concluída em 2026-12-14)

### O que foi desenvolvido
- **Clientes**: pessoa física ou jurídica, CPF/CNPJ com máscara e validação, telefone, WhatsApp, e-mail, endereço com
  busca de CEP (ou manual), observações. Pesquisa por nome (sem acento), documento, telefone ou e-mail, com paginação.
  Verificação de duplicidade enquanto digita; mesmo CPF/CNPJ é bloqueado, telefone/nome/e-mail iguais pedem confirmação.
  Ficha do cliente com equipamentos e histórico. Exclusão lógica, bloqueada se houver equipamento.
- **Equipamentos**: Notebook, Notebook Gamer, PC Office, PC Gamer, Console e Outros; os campos de configuração mudam
  conforme o tipo. Vários por cliente, transferência entre clientes registrada nos dois históricos, pesquisa por
  marca/modelo/série/TAG/cliente e filtro por tipo.
- **Avaliação visual e estado físico**: estado geral, checklist de avarias e acessórios recebidos, cada item com
  observação; grava só o que foi marcado; avaliações não são editadas (correção = nova avaliação).
- **Fotografias**: escolher várias do computador, pré-visualizar, categoria e descrição, ampliar, editar,
  substituir (anterior preservada), excluir; arquivos em `Fotografias/Equipamentos/<equipamento>/` com miniaturas.
- **Relatório fotográfico em PDF** com dados do cliente, equipamento, última avaliação e fotos.
- Pedidos do Scharlles nesta etapa: logos oficiais e verde #006359, ícone do instalador, tudo em `C:\ENOVA`
  (programa em `C:\ENOVA\Programa`, dados em `C:\ENOVA\Dados`, com cópia automática do local antigo) e senha
  com no mínimo 4 caracteres (números, letras ou ambos).

### Arquivos principais
- `packages/contracts/src/customers.ts`, `packages/core/src/customers.ts`
- `packages/data/src/repositories-customers.ts`, `migrations/0002_clientes_equipamentos.sql`
- `apps/desktop/src/renderer/src/pages/customers/*`, `pages/equipment/*`
- `apps/desktop/src/main/adapters.ts` (importação de fotos), `config.ts` (C:\ENOVA\Dados), `build/installer.nsh`

### Testes realizados
- 49 testes de regras (Node e Electron): validações, pesquisa, duplicidade, versão, permissões, exclusão,
  transferência, avaliação, fotos, relatório, regra de senha.
- Ponta a ponta no aplicativo real: senha `1234`, cliente com máscara, duplicidade confirmada, pesquisa, campos por
  tipo, duas fotos com miniaturas, ampliar e editar, relatório PDF, avaliação visual, históricos e filtro.
- Não regressão: testes das Etapas 1 e 2 continuam passando.

### Pendente
- OS do cliente e do equipamento (histórico de atendimentos, manutenções e garantias): Etapa 4 em diante.
- A cópia automática de `Documentos\ENOVA` para `C:\ENOVA\Dados` só pode ser conferida no Windows.

## Etapa 4 — Ordens de serviço (concluída em 2026-12-14)

### O que foi desenvolvido
- **Abertura guiada da OS** em seis passos (cliente, equipamento, defeito relatado, avaliação visual e acessórios,
  fotos, confirmação). Cliente e equipamento podem ser cadastrados ali mesmo. Vindo da ficha do cliente ou do
  equipamento, já começa com eles escolhidos. Aviso quando o equipamento já tem OS em aberto.
- **Numeração sequencial** sem repetição (nº 1, 2, 3...), tirada na mesma transação da gravação.
- **Os 11 status oficiais** com as cores do prompt, transições controladas, observação opcional em cada mudança,
  "quem retirou" na entrega e justificativa obrigatória no cancelamento.
- **Ficha da OS**: defeito relatado, diagnóstico técnico e observações editáveis; avaliação de entrada; fotos da OS;
  histórico imutável com antes/depois.
- **Lista de OS** com pesquisa por número, cliente, telefone, documento ou equipamento, filtro por status (chips
  coloridos) e por OS paradas; aba "Ordens de serviço" nas fichas de cliente e equipamento.
- **PDF da OS** com dados da empresa, cliente, equipamento, defeito, diagnóstico, avaliação, acessórios e assinaturas.
- **Início**: cartões por status, indicadores do dia e do mês e alertas de OS paradas, orçamentos aguardando
  aprovação e equipamentos prontos aguardando retirada, todos levando à lista filtrada.

### Arquivos principais
- `packages/contracts/src/orders.ts`, `packages/core/src/orders.ts`, `packages/core/src/dashboard.ts`
- `packages/data/src/repositories-orders.ts`, `migrations/0003_ordens_servico.sql`
- `apps/desktop/src/renderer/src/pages/orders/*`, `components/OsStatusBadge.tsx`, `components/RelatedOrders.tsx`,
  `pages/HomePage.tsx`

### Testes realizados
- 63 testes de regras (Node e Electron): numeração, transições, permissões, cancelamento, histórico imutável
  (gatilhos), aviso de OS em aberto, pesquisa e filtros, painel.
- Ponta a ponta no aplicativo real: abertura guiada completa com cliente, equipamento e foto novos; mudança de
  status; diagnóstico; histórico; PDF; segunda OS do mesmo equipamento pela ficha com aviso; cancelamento com
  justificativa; cartões do Início levando à lista filtrada; pesquisa pelo número.
- Não regressão: testes das Etapas 1 a 3 continuam passando (4 de 4 testes de tela).

### Pendente
- Orçamento, aprovação, serviços e peças da OS, e pagamentos: próximas etapas.

## Etapa 5 — Serviços e produtos (concluída em 2026-12-14)

### O que foi desenvolvido
- **Serviços**: nome, categoria, descrição, preço padrão, tempo estimado, garantia, observações, ativo/inativo;
  pesquisa sem acento e filtro ativos/inativos.
- **Produtos**: nome, categoria, marca, modelo, especificações, código interno e de barras (sem repetição), custo,
  preço de venda (com margem calculada), estoque atual e mínimo, fornecedor, garantia, foto e ativo/inativo.
- **Na OS**: aba "Serviços e produtos" para adicionar, alterar e remover itens com quantidade, valor unitário
  (preenchido do cadastro e ajustável só na OS), desconto em R$ ou %, total, observações; nos produtos, tipo de uso
  (instalação, substituição, adição de componente) e número de série. Totais separados de serviços e produtos.
- PDF da OS com as tabelas de serviços e produtos, descontos e total.
- Alerta no Início de produtos no estoque mínimo, levando à lista filtrada.

### Arquivos principais
- `packages/contracts/src/catalog.ts`, `packages/core/src/catalog.ts`
- `packages/data/src/repositories-catalog.ts`, `migrations/0004_servicos_produtos.sql`
- `apps/desktop/src/renderer/src/pages/catalog/*`, `pages/orders/ItemsPanel.tsx`, `components/MoneyInput.tsx`

### Testes realizados
- 71 testes de regras (Node e Electron): cálculo de descontos, totais, cadastro, códigos únicos, foto, estoque
  mínimo, inativação, preço da OS independente do cadastro, histórico, OS encerrada, permissões, PDF.
- Ponta a ponta no aplicativo real: cadastro de serviço e de produto com foto; alerta de estoque; OS com serviço a
  preço ajustado e produto com 10% de desconto; alteração de quantidade; remoção; histórico; PDF.
- Não regressão: testes das Etapas 1 a 4 continuam passando (5 de 5 testes de tela).

### Pendente
- Baixa de estoque e movimentações: Etapa 8. Orçamento com desconto geral, aprovação e pagamentos: Etapa 6.

## Etapa 6 — Orçamentos e pagamentos (concluída em 2026-12-14)

### O que foi desenvolvido
- **Orçamento na OS**: subtotal de serviços e de produtos, desconto nos serviços, nos produtos e geral (R$ ou %),
  total final; aprovação ou recusa registrada (quem, como, quando, valor, motivo); PDF do orçamento.
- **Pagamentos**: um ou vários por OS, parciais, qualquer forma (6 padrão + cadastráveis em Configurações › Formas
  de pagamento), data/hora, observação e funcionário. Resumo: total, pago, saldo e situação (pendente, parcial,
  pago, estornado). Valor acima do saldo pede confirmação e vira crédito do cliente. Proteção contra pagamento
  duplicado. Estorno com justificativa, sem apagar. Comprovante de pagamento em PDF.
- Ajustes pedidos pelo Scharlles: laudo técnico com negrito, itálico, sublinhado e tamanho de letra; avaliação
  visual antes do laudo no PDF da OS; acessórios com bateria interna, externa ou sem bateria; cadastrar serviço
  ou produto novo direto na tela de lançar na OS.

### Arquivos principais
- `packages/contracts/src/payments.ts`, `contracts/src/richtext.ts`, `packages/core/src/payments.ts`
- `packages/data/src/repositories-payments.ts`, `migrations/0005_orcamentos_pagamentos.sql`
- `apps/desktop/src/renderer/src/pages/orders/QuotePanel.tsx`, `PaymentsPanel.tsx`,
  `pages/settings/PaymentMethodsTab.tsx`, `components/RichTextField.tsx`

### Testes realizados
- 80 testes de regras (Node e Electron): composição do orçamento, situação financeira, aprovação e permissões,
  orçamento alterado após decisão, pagamentos parciais, duplicidade, excedente, estorno, gatilhos do banco,
  comprovante, formas de pagamento, OS cancelada, texto formatado e limpeza de HTML, bateria.
- Ponta a ponta no aplicativo real: forma de pagamento nova; OS com serviço cadastrado na hora; desconto geral de
  10%; aprovação por WhatsApp; pagamento parcial em dinheiro; PIX acima do saldo com crédito; estorno; comprovante;
  histórico; laudo com negrito; bateria exclusiva.
- Não regressão: 6 de 6 testes de tela passando.

### Pendente
- ~~Entrada automática dos pagamentos no caixa e regra para pagamento sem caixa aberto~~: feito na Etapa 7.
- Uso do crédito do cliente em outra OS: a definir.

## Etapa 7 — Caixa (concluída em 2026-12-14)

### O que foi desenvolvido
- **Caixa** no menu: abertura com dinheiro inicial; pagamentos das OS entram sozinhos (nº da OS, cliente, valor,
  data, forma, usuário e comprovante de origem), sem lançar de novo e sem duplicar; entradas avulsas; saídas
  (despesa, compra, fornecedor, retirada); sangria; suprimento; cancelamento de lançamento com motivo.
- Dinheiro da gaveta separado de PIX, cartões, transferência, boleto e outras formas; totais por forma.
- Cartão em destaque com o **saldo atual do caixa** (inicial + entradas − saídas), dividido em dinheiro e outras
  formas, e a **previsão de entrada** (o que falta receber das OS aprovadas), pedidos pelo Scharlles.
- **Fechamento**: saldo inicial, entradas, saídas, totais por forma, dinheiro esperado, contado, diferença,
  justificativa e saldo final; relatório em PDF. Histórico de caixas. Reabertura só pelo administrador, com motivo
  e auditoria.
- Pagamento sem caixa aberto: aviso na tela e regra configurável (fica pendente para a próxima abertura, ou bloqueia).
- Painel inicial: cartão do caixa (saldo em dinheiro, entradas, saídas, recebido fora da gaveta) e alertas
  (pagamentos aguardando caixa, caixa aberto desde o dia anterior).
- Ajustes pedidos pelo Scharlles: botão **Laudo em PDF** na aba Defeito e laudo; ao registrar pagamento, pergunta se
  quer gerar o recibo daquele valor.

### Arquivos principais
- `packages/contracts/src/cash.ts`, `packages/core/src/cash.ts`, `packages/data/src/repositories-cash.ts`
- `packages/data/migrations/0006_caixa.sql`
- `apps/desktop/src/renderer/src/pages/cash/CashPage.tsx`; ajustes em `PaymentsPanel.tsx`, `OrderDetailPage.tsx`, `HomePage.tsx`

### Testes realizados
- 89 testes de regras (Node e Electron), incluindo: cálculo do caixa por forma; entrada automática e única;
  pagamento pendente que entra na abertura; regra "bloquear"; estorno com caixa aberto e fechado; lançamentos,
  sangria além do saldo, cancelamento, fechamento com diferença e justificativa, gatilhos do banco, reabertura só
  pelo administrador com auditoria; permissões; painel; laudo em PDF.
- Ponta a ponta no aplicativo real: pagamento com caixa fechado (aviso), abertura com lançamento automático,
  pagamento PIX com caixa aberto, suprimento, entrada, saída, sangria, cancelamento, fechamento com diferença,
  relatório PDF, histórico, reabertura, painel; laudo em PDF; pergunta do recibo.
- Não regressão: 7 de 7 testes de tela passando.

### Pendente
- Taxas e prazos de cartão (valor líquido que cai na conta): feito na Etapa 8.


## Etapa 8 — Estoque e financeiro (concluída em 2026-12-14)

### O que foi desenvolvido
- **Estoque** no menu: saldo por produto (valor pelo custo, no mínimo, negativos, reservado em OS), entradas com custo
  médio e fornecedor, saídas com motivo, ajuste de inventário, histórico por produto e geral, fornecedores.
- Peças da OS saem do estoque no momento configurado (padrão: serviço concluído); cancelamento ou recusa devolvem.
  Aviso na aba Orçamento com "Dar baixa agora".
- Pedido do Scharlles: **Reabrir OS** entregue ou cancelada, com motivo, histórico e auditoria.
- **Financeiro** no menu: resumo do período (faturamento × recebido × taxas × despesas × resultado; posição de hoje com
  a receber, a pagar, vencidas e cartões a cair; por forma de pagamento; por categoria; PDF), lançamentos do período,
  contas a pagar e a receber (quitação pelo caixa ou pelo banco, edição, cancelamento) e compras (entrada no estoque
  + conta a pagar).
- Taxa e prazo de cada forma de pagamento em Configurações › Formas de pagamento.
- Painel: recebido hoje e no mês, faturamento do mês (serviços e produtos), despesas, resultado, a receber, a pagar;
  alertas de contas vencidas e estoque negativo.

### Arquivos principais
- `packages/contracts/src/stock.ts`, `packages/contracts/src/finance.ts`
- `packages/core/src/stock.ts`, `packages/core/src/finance.ts`; ajustes em `orders.ts`, `catalog.ts`, `payments.ts`, `cash.ts`, `dashboard.ts`
- `packages/data/src/repositories-stock.ts`, `packages/data/src/repositories-finance.ts`
- `packages/data/migrations/0007_estoque.sql`, `0008_financeiro.sql`
- `apps/desktop/src/renderer/src/pages/stock/StockPage.tsx`, `pages/finance/FinancePage.tsx`; ajustes em
  `ProductsPage.tsx`, `OrderDetailPage.tsx`, `PaymentMethodsTab.tsx`, `HomePage.tsx`, `Shell.tsx`

### Testes realizados
- 96 testes de regras (100 no Electron), incluindo: movimentações e custo médio, imutabilidade, baixa e devolução das
  peças da OS por regra, reabertura; contas pagas pelo caixa e pelo banco sem contar duas vezes, cancelamento do
  lançamento do caixa reabrindo a conta, duplicidade, permissões; taxa e prazo do cartão guardados no recebimento,
  faturamento × recebimento, estorno; compras com estoque, conta e cancelamento; relatório em PDF.
- Ponta a ponta no aplicativo real: estoque completo com OS cancelada e reaberta; taxa do cartão, compra a prazo,
  conta vencida no painel, pagamento fora do caixa, resumo e lançamentos.
- Não regressão: 9 de 9 testes de tela passando.

- Ajuste pedido pelo Scharlles: o líquido desconta só o custo das peças usadas nas OS finalizadas (pelo custo do
  produto quando saiu do estoque); compras de peças viram estoque e não contam de novo como despesa.

### Pendente
- Relatório do total que entrou no mês: Etapa 10 (Relatórios), como pedido.

## Etapa 9 — Laudos técnicos e garantias (concluída em 2026-12-15)
- Menu **Laudos**: lista com filtros, novo laudo avulso, editor do rascunho, emissão (trava o laudo), cancelamento com motivo e PDF.
- Menu **Garantias**: lista por situação (vigente, vencendo, vencida, em análise, encerrada), garantia avulsa, edição, termos padrão, solicitações com análise e parecer, encerramento e comprovante em PDF.
- Garantias geradas automaticamente na entrega da OS.
- Entrega da OS (pedido do Scharlles): ao clicar em Entregue abre a janela de entrega com quem retirou, parecer técnico de entrega e conferência dos valores (receber o que falta ali mesmo ou confirmar entrega com valor pendente). As garantias são geradas na hora e ficam em Garantias. Gera o termo de entrega em PDF (laudo, serviços e produtos, parecer, garantias com o termo padrão, pagamentos e declaração de valores acertados). Botão "Termo de entrega" na OS entregue. A aba "Laudos e garantias" saiu da OS; abas Laudos/Garantias continuam no equipamento.
- Alertas no painel.
- Arquivos: `packages/contracts/src/aftersales.ts`, `packages/core/src/aftersales.ts`, `packages/data/src/repositories-aftersales.ts`, migration `0009_laudos_garantias.sql`, `apps/desktop/src/renderer/src/pages/aftersales/*`.
- Testes: `packages/data/test/aftersales.test.ts`, `tests/e2e/laudos-garantias.spec.ts`.

## Etapa 10 — Relatórios e documentos (concluída em 2026-12-15)
- Menu **Relatórios** com 14 relatórios: Total Bruto x Líquido (tudo que entrou, tudo que saiu e o líquido do mês), lançamentos financeiros, pagamentos das OS, despesas, caixa, ordens de serviço, clientes, equipamentos, serviços executados, produtos vendidos (com custo e lucro), estoque, garantias, laudos e produtividade por funcionário.
- Filtros conforme o relatório: período (atalhos este mês, mês passado, este ano), cliente, funcionário, situação, forma de pagamento, categoria e agrupamento.
- Exportação em PDF e planilha (Excel/CSV).
- Os documentos da etapa (OS, orçamento, comprovantes, laudos, garantias) já eram emitidos nas etapas anteriores e seguem o mesmo modelo.
- Arquivos: `packages/contracts/src/reports.ts`, `packages/core/src/reports.ts`, `packages/data/src/repositories-reports.ts`, `apps/desktop/src/renderer/src/pages/reports/ReportsPage.tsx`.
- Testes: `packages/data/test/reports.test.ts` e a parte final de `tests/e2e/laudos-garantias.spec.ts`.
- Ajuste pedido: na saída do caixa dá para escolher a OS em aberto a que ela se refere (ou nenhuma); fica no histórico da OS.
- Ajuste pedido: a OS aceita anexos em PDF, Word, Excel, ODT e TXT (aba Anexos), guardados em `OrdensServico/Anexos/` (entram no backup), com abrir, remover e registro no histórico.
- Correção: saída do caixa do tipo "Compra de peças" ligada a uma OS entra no líquido como "Peças compradas para OS" (não vira estoque); compra sem OS continua fora do líquido.

## Atualização automática (2026-12-15, aguardando aprovação)
- Ao abrir (e a cada 6 horas) o ENOVA procura versão nova no repositório público `scharlleslb-sys/enova-atualizacoes`. Aparece um aviso com **Atualizar agora**; depois de baixar, **Reiniciar e instalar** faz um backup automático e instala por cima, sem tocar em `C:\ENOVA\Dados`.
- Também em Configurações › Atualizações. Baixar e instalar exigem a permissão `configuracoes.editar`.
- Para lançar uma versão: subir a versão em `apps/desktop/package.json` e enviar o código para a branch `lancamento`. Se essa versão ainda não foi publicada, o GitHub Actions gera o instalador e publica `ENOVA-Setup-X.Y.Z.exe`, `.blockmap` e `latest.yml` no repositório de atualizações (segredo `ENOVA_ATUALIZACOES_TOKEN`).

## Etapa 11 — Importação do SHOficina (2026-12-15, aguardando aprovação)
- Configurações › **Importar do SHOficina** (só administrador): escolher o `SHBackup.zip` (ou o `Dados.MDB`), ver a prévia (quantidades, valores, OS em aberto, duplicidades e o que não entra) e confirmar. O arquivo original não é alterado.
- Antes de importar: backup completo automático. Se o ENOVA já tiver clientes ou OS de teste, é preciso marcar "Apagar os dados de teste" e digitar APAGAR (usuários, empresa e configurações ficam).
- Tudo numa transação; cada registro guarda `legacy_id` (`sh:<tabela>:<código>`), então importar de novo traz só o que falta. Relatório da migração em PDF em Relatorios/.
- Correção 0.3.2: faturamento e custo das peças contam as OS ENTREGUES no período (pela data da entrega), não as só concluídas.
- Correção 0.3.1: recebimentos importados nunca entram no caixa (nem como pendentes na abertura); a migration 0013 tira do caixa os que a 0.3.0 tinha puxado.
- Regras aprovadas: números das OS mantidos (próxima = maior + 1); recebimentos com a forma "Não informada (SHOficina)", fora do caixa (caixa começa zerado); OS encerradas quitadas (diferença vira desconto, contas a receber delas viram recebidas); devolvidas sem reparo e condenadas = Entregue sem garantia; OS em aberto aprovadas entram na previsão de entrada; garantia por item até a data do SHOficina, com o termo do SHOficina; peças avulsas guardam o custo no item (`unit_cost_cents`, migration 0012) para o custo das peças no líquido.
- Código: `packages/data/src/shoficina.ts` (leitura com mdb-reader, prévia, importação, apagar dados de teste), `apps/desktop/src/main/shoficina.ts` (zip, fotos/PDFs, relatório), `pages/settings/ShImportTab.tsx`.
- Testes: `packages/data/test/shoficina.test.ts` (dados fictícios). Com o backup real (fora do repositório): `SH_DIR=<pasta extraída> npx vitest run test/shoficina-real.test.ts` e `SH_BACKUP=<zip> npx playwright test tests/e2e/importacao-shoficina.spec.ts`.

### Correções 0.3.3 (2026-12-15)
- Novo status **Recusada** (orçamento recusado, equipamento devolvido sem reparo). Aparece como cartão na tela inicial e no filtro de OS.
- As OS do SHOficina devolvidas sem reparo ou condenadas e sem pagamento passam de Entregue para Recusada (migration 0014). Não geram valor no caixa nem no faturamento.
- Ao recusar uma OS, campo **Taxa de avaliação cobrada** (com opção de receber na hora). A taxa vira o valor da OS e conta no faturamento pela data da recusa (migration 0015).
- A via de abertura da OS traz o aviso da taxa de avaliação (R$ 70,00 a R$ 150,00 por equipamento, só se o orçamento não for aprovado).

### Ajustes 0.3.4 (2026-12-15)
- Tela de OS: filtro pelo período de entrada (De/Até, Este mês, Mês passado, Todas as datas), guardado no endereço (`/os?de=AAAA-MM-DD&ate=AAAA-MM-DD`).
- Início sem o quadro de alertas (pedido do Scharlles). Em Produtos, botão "Estoque baixo" substitui o atalho que vinha do alerta.

### Ajustes 0.3.5 (2026-12-15)
- Data de saída da OS (entrega, recusa ou cancelamento): coluna "Saída" na lista de OS e no relatório de OS.
- Filtro de período da lista de OS e do relatório de OS pela entrada ou pela saída. Na lista, com só Entregue/Recusada/Cancelada marcados, o período vai pela saída sem precisar escolher.
- Já contavam pela data de saída: "Entregues no mês" no Início, faturamento e custo das peças no Financeiro e no relatório Bruto x Líquido.

### Ajustes 0.3.6 (2026-12-15)
- Orçamento recusado com o equipamento aguardando retirada: "Aguardando aprovação" pode ir para "Cliente avisado", e "Cliente avisado" / "Pronta para retirada" podem ir para "Recusada" (com a taxa de avaliação) quando o cliente busca.

### Ajustes 0.3.7 (2026-12-15)
- Prazo das formas de pagamento em dias úteis (sem sábado, domingo e feriados nacionais, incluindo Carnaval, Sexta-feira Santa e Corpus Christi). Cartões de crédito e débito passam a 1 dia útil (migration 0016, só onde estava 0).
- Financeiro e Início contam o recebimento no dia em que o dinheiro cai na conta (cartão: próximo dia útil). Até lá ele aparece em "Cartões a cair na conta".
- Correção pedida pelo Scharlles: OS 579, 583 e 584 entregues e recebidas em 11/12/2026 (no SHOficina constava o encerramento em 15/12), com registro no histórico das OS.

### Ajustes 0.3.8 (2026-12-15)
- Corretor ortográfico: botão direito em qualquer campo de texto mostra as sugestões de correção em português, "Adicionar ao dicionário", desfazer/refazer e recortar/copiar/colar.

### Ajustes 0.3.9 (2026-12-15)
- Botão **WhatsApp** no cadastro do cliente (mensagem livre) e na OS (mensagens prontas: abertura, orçamento com itens e total, serviço concluído/pode retirar). Abre o WhatsApp (aplicativo ou Web) pelo link wa.me com o texto escrito; quem envia é o usuário. Sem API e sem custo.

### Ajustes 0.3.10 (2026-12-15)
- Correção: a tela da OS quebrava quando o cliente não tinha WhatsApp nem telefone (o instalador da 0.3.9 não foi publicado por isso).
- Laudo pelo WhatsApp (tela do laudo emitido e OS com laudo): gera o PDF, mostra o arquivo selecionado na pasta para arrastar para a conversa e abre o WhatsApp com a mensagem.

### Ajustes 0.3.11 (2026-12-15)
- Produto avulso na OS: botão "Produto avulso" no orçamento. Não vem do cadastro e não mexe no estoque; tem nome, marca/modelo, categoria, garantia, custo, quantidade, valor, desconto, tipo de uso, série e observações. O custo digitado entra no custo das peças (líquido) quando a OS é entregue.
- Observações internas na OS (aba Defeito e laudo): só para técnicos, editáveis em qualquer status, com registro no histórico. Não saem em PDF, relatório, termo nem mensagem de WhatsApp.
- Migration 0017: coluna service_orders.internal_notes.

### Ajustes 0.3.12 (2026-12-15)
- Editor de texto formatado (laudo técnico, laudos avulsos, parecer): cor da letra (10 cores), realce/marca-texto (6 cores), alinhamento (esquerda, centro, direita, justificado). O PDF mantém a formatação.
- Limpeza do HTML (contracts/richtext.ts) aceita só cores #hex/rgb, realce em <mark> e text-align em parágrafos.

### Ajustes 0.3.13 (2026-12-15)
- PDF do laudo salvo como Laudo-OS-<nº da OS>-<primeiro nome do cliente>.pdf (sem acentos), na pasta Laudos/<ano>. Laudo avulso sem OS: Laudo-<nº do laudo>-<nome>.pdf. Se o arquivo já existir, ganha "-2", "-3"... (o PDF anterior nunca é sobrescrito).

### Ajustes 0.3.14 (2026-12-15)
- PDF do laudo da OS sem o quadro de serviços e peças (pedido do Scharlles): só identificação, defeito, avaliação visual e laudo.

### Ajustes 0.3.15 (2026-12-15)
- Orçamento: campo "Formas de pagamento" (texto). Sai no PDF do orçamento e na mensagem de WhatsApp do orçamento. Texto padrão (DEFAULT_PAYMENT_TERMS) com as regras do Scharlles: à vista PIX/dinheiro; crédito até 12x e débito com acréscimo da maquininha; peças pagas antes; peças+serviço no crédito pago antes; só serviço na entrega (pode pagar antes). Pode mudar por OS; apagar volta ao padrão. Alteração fica no histórico.
- Migration 0018: coluna service_orders.payment_terms.

### Ajustes 0.3.16 (2026-12-15)
- Configurações › Textos padrão (contracts/texts.ts, core/texts.ts, ops texts.get/texts.set): formas de pagamento do orçamento (formatado), aviso da taxa de avaliação (formatado), termo de garantia (mesma chave warranty.terms) e mensagens de WhatsApp (abertura, orçamento, retirada, laudo) com marcadores {cliente}, {empresa}, {os}, {equipamento}, {itens}, {total}, {formas_pagamento}, {data_entrada}, {defeito}, {taxa_avaliacao}, {valor_a_pagar}. "Voltar ao texto original" apaga o personalizado. Alterações na auditoria.
- Formas de pagamento: texto novo do Scharlles, com formatação; no orçamento da OS usa o editor do laudo; no WhatsApp vira texto (• listas, *negrito*).
- PDFs da OS com nome legível: OS-<nº>-<Nome>, Orcamento-OS-<nº>-<Nome>, Termo-Entrega-OS-<nº>-<Nome>, Recibo-<nº>-OS-<nº>-<Nome>, Garantia-<nº>-OS-<nº>-<Nome>, Laudo-OS-<nº>-<Nome>.

### Ajustes 0.3.17 (2026-12-15)
- WhatsApp da OS: mensagem "Orçamento (PDF)" gera o PDF do orçamento e abre a pasta com ele selecionado, como no laudo. Texto editável em Textos padrão (waOrcamentoPdf).

### Ajustes 0.3.18 (2026-12-15)
- WhatsApp da OS: mensagem "Perguntar sobre a aprovação do orçamento" (texto pronto, editável em Textos padrão: waAprovacao).

### Ajustes 0.3.19 (2026-12-15)
- Mensagem "Perguntar sobre a aprovação do orçamento" sem o valor (Scharlles às vezes manda mais de um orçamento): só nº da OS e equipamento.

### Ajuste 0.3.20 (2026-12-15)
- Equipamento: campo "Senha do equipamento" (depois do sistema operacional); aparece no cadastro e na OS, nunca em PDF.
- Via de abertura da OS: defeito relatado → taxa de avaliação → condições (novo texto padrão "Condições da via de abertura", com formatação, em Configurações › Textos padrão).

### Ajuste 0.3.21 (2026-12-15)
- Condições da via de abertura aceitam {cliente} e {cpf} (preenchidos com o nome e o CPF/CNPJ do cliente; sem CPF sai uma linha para preencher).
- Ordem da via de abertura: defeito → taxa de avaliação → avaliação visual e estado físico → condições.

### Ajuste 0.3.22 (2026-12-15)
- Textos padrão do parecer técnico de entrega: "equipamento reparado" (vem na janela de entrega) e "orçamento reprovado" (vem ao recusar a OS).
- OS recusada registra quem retirou e o parecer, e gera o Termo-Devolucao-OS-<nº>-<nome>.pdf (sem serviços executados; valores = taxa de avaliação).

### Ajuste 0.3.23 (2026-12-15) — NFS-e sem certificado
- OS › Pagamentos: "Emitir NFS-e" abre o Emissor Nacional (https://www.nfse.gov.br/EmissorNacional, login gov.br) e mostra os dados para copiar (tomador, endereço, descrição, valor dos serviços com descontos, total).
- Número e data da nota ficam na OS (nfse_number, nfse_issued_on; migration 0020) e no histórico. Anexos aceitam .xml.
- Emissão automática pela API nacional exige certificado A1: fica para depois (o Scharlles escolheu fazer sem certificado).

### Versão 0.4.0 (2026-12-16) — ENOVA no celular (Wi-Fi da loja)
- Configurações › Celular (admin liga/desliga, porta padrão 8455): o ENOVA do computador atende o navegador do celular pela rede local (só IPs privados), com o mesmo login e as mesmas regras (mesmo despachante das operações da janela, `dispatch` em main/ipc.ts).
- Tela do celular = a mesma tela do computador (renderer/mobile.html) com ponte por HTTP (`src/mobile/bridge.ts`) e menu próprio (`MobileShell`): lista de OS em cartões, abrir OS (mesmo assistente), consultar OS, clientes e equipamentos.
- Fotos pela câmera/galeria (reduzidas a 2400 px) e anexos: enviados para uma pasta temporária e referenciados como `celular:<id>`; o celular nunca pode passar caminhos do computador. Backup, importação, atualizações e config do celular são bloqueados pelo celular.
- PDFs gerados a partir do celular são baixados no celular (link aleatório válido por 15 min), não abrem no computador.
- Atalho na tela inicial (manifest + ícone). Firewall do Windows pode pedir permissão em "Redes privadas" na primeira vez.

### Correção 0.4.1 (2026-12-16)
- Celular: a OS abria em branco pelo endereço da rede (http://192.168…), porque o Chrome não libera crypto.randomUUID e a área de transferência fora de https. A ponte do celular agora traz versões equivalentes. O e2e passa a abrir o celular por um endereço não seguro (enova-celular).

### Ajuste 0.4.2 (2026-12-16)
- Fotos podem ser incluídas em OS encerrada (entregue, recusada ou cancelada), no computador e no celular. Editar ou excluir fotos de OS encerrada continua bloqueado.

### Ajuste 0.4.3 (2026-12-17)
- Nova OS guarda um rascunho a cada passo (cliente, equipamento, defeito, avaliação, acessórios e fotos). Se o celular recarregar a página ao sair do app, a OS volta como estava, com aviso e botão "Começar do zero".

### Ajuste 0.4.4 (2026-12-17)
- Fechamento mais firme do ENOVA: desliga o acesso pelo celular (inclusive conexões abertas) antes de instalar a atualização, e sai sozinho em até 8 s se algo segurar o processo. Evita o instalador parado esperando o ENOVA fechar.

### Ajuste 0.4.5 (2026-12-17)
- Celular: o atalho da tela inicial volta para a última tela aberta (OS, cliente, equipamento) nas últimas 12 h, em vez de abrir sempre a lista de OS.
