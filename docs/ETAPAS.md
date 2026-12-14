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
