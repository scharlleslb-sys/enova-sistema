# ENOVA — Sistema de Gestão de Assistência Técnica

Programa Windows da Enova Informática para gerenciar clientes, equipamentos, ordens de serviço,
orçamentos, pagamentos, caixa, estoque, financeiro, laudos e garantias. Funciona 100% no computador,
sem internet, com a arquitetura preparada para PostgreSQL, API online e aplicativo Android.

- Documento central de arquitetura e requisitos: [docs/ARQUITETURA.md](docs/ARQUITETURA.md)
- Relatório de cada etapa: [docs/ETAPAS.md](docs/ETAPAS.md)
- Decisões técnicas: [docs/decisoes/](docs/decisoes/)

## Instalar (usuário final)

1. Baixe o instalador `ENOVA-Setup-<versão>.exe` (gerado pelo GitHub Actions em
   **Actions › Windows — testes e instalador › artefato ENOVA-instalador-windows**).
2. Execute e siga os passos. Como o instalador ainda não tem assinatura digital, o Windows pode mostrar
   "O Windows protegeu o computador": clique em **Mais informações › Executar assim mesmo**.
3. No primeiro uso, cadastre o administrador.

Tudo fica em `C:\ENOVA`: o programa em `C:\ENOVA\Programa` e os dados (banco, fotos, backups, documentos) em
`C:\ENOVA\Dados` (configurável). Atualizar ou desinstalar o programa **não apaga** a pasta de dados.
Quem tinha dados em `Documentos\ENOVA` (versões até a Etapa 2) tem tudo copiado automaticamente para `C:\ENOVA\Dados`
na primeira abertura; a cópia antiga fica como segurança.

## Desenvolvimento

Requisitos: Node.js 22+ e pnpm 10 (`corepack enable`).

```bash
pnpm install          # instala dependências
pnpm dev              # abre o aplicativo em modo desenvolvimento
pnpm typecheck        # verificação de tipos de todos os pacotes
pnpm test             # testes das regras de negócio (Vitest)
pnpm test:electron    # os mesmos testes no runtime do Electron
pnpm test:e2e         # testes de ponta a ponta no aplicativo (Playwright)
pnpm dist:win         # gera o instalador Windows em apps/desktop/release
pnpm db:generate      # gera uma nova migration após alterar packages/data/src/schema.ts
```

No Linux, rode os testes de ponta a ponta com `xvfb-run -a pnpm test:e2e`.

## Estrutura

```
apps/desktop          Electron: processo principal, preload e interface React
packages/contracts    contratos das operações (zod), permissões, cores dos status
packages/core         regras de negócio e serviços (sem Electron e sem SQL)
packages/data         esquema do banco, migrations e repositórios SQLite
packages/backup       backup, verificação e restauração
tests/e2e             testes de ponta a ponta no aplicativo
docs/                 arquitetura, etapas e decisões
```
