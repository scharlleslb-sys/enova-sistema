# 0001 — Drizzle ORM em vez de Prisma

Data: 2026-12-14 · Situação: aprovada no planejamento

## Contexto
O prompt mestre sugere Prisma "ou outra ORM adequada ao SQLite". O ENOVA é distribuído como instalador
Electron e precisa aplicar migrations no computador do usuário, sem ferramentas de desenvolvimento.

## Decisão
Usar Drizzle ORM com better-sqlite3.

## Motivos
- O Prisma depende de um motor binário separado e de um CLI para migrations, que funcionam mal dentro do
  pacote do Electron.
- O Drizzle gera migrations em SQL simples, aplicadas pelo próprio programa ao abrir (após backup automático).
- O Drizzle suporta SQLite e PostgreSQL, o que atende à migração futura.
- better-sqlite3 13 e @node-rs/argon2 usam N-API com binários prontos: o mesmo binário serve ao Node (testes)
  e ao Electron, sem recompilação.

## Consequências
- O esquema PostgreSQL será um segundo arquivo de esquema na fase online; as regras de negócio não mudam,
  pois só conhecem as interfaces de repositório (packages/core/src/ports.ts).
