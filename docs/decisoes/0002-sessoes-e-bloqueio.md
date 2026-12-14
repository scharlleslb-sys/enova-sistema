# 0002 — Sessões, "manter conectado" e bloqueio por inatividade

Data: 2026-12-14 · Situação: implementada na Etapa 1

- O token da sessão nunca chega à interface: fica no processo principal. O banco guarda só o hash SHA-256.
- Sessão normal: 12 horas. "Manter conectado": 30 dias, com o token gravado criptografado pelo Windows (DPAPI, `safeStorage`).
- Bloqueio por inatividade (padrão 30 minutos, configurável, 0 desativa): a interface bloqueia após o tempo sem teclado/mouse,
  e o processo principal também confere o tempo desde a última operação. Desbloquear exige a senha; errar conta como tentativa.
- Tentativas erradas (padrão 5) bloqueiam o usuário temporariamente (padrão 15 minutos). Usuário inexistente recebe a mesma
  mensagem e o mesmo tempo de resposta.
- "Recuperação de senha por procedimento administrativo": o administrador redefine uma senha provisória; o usuário é obrigado
  a trocá-la no próximo acesso e as sessões abertas são encerradas.
