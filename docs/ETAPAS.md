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
