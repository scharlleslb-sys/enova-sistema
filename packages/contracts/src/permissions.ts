/**
 * Catálogo central de permissões do ENOVA.
 * Cada permissão é "modulo.operacao". O perfil Administrador possui todas.
 * As permissões são verificadas nos serviços (packages/core), nunca apenas na interface.
 */
export const PERMISSION_CATALOG = {
  clientes: { label: 'Clientes', ops: { visualizar: 'Visualizar', cadastrar: 'Cadastrar', editar: 'Editar', excluir: 'Excluir' } },
  equipamentos: { label: 'Equipamentos', ops: { visualizar: 'Visualizar', cadastrar: 'Cadastrar', editar: 'Editar', excluir: 'Excluir' } },
  os: {
    label: 'Ordens de Serviço',
    ops: {
      visualizar: 'Visualizar',
      cadastrar: 'Abrir OS',
      editar: 'Editar',
      alterar_status: 'Alterar status',
      cancelar: 'Cancelar OS',
      reabrir: 'Reabrir OS entregue ou cancelada',
      aprovar_orcamento: 'Aprovar orçamento',
      registrar_pagamento: 'Registrar pagamento',
      estornar_pagamento: 'Estornar pagamento',
    },
  },
  servicos: { label: 'Serviços', ops: { visualizar: 'Visualizar', cadastrar: 'Cadastrar', editar: 'Editar', excluir: 'Excluir' } },
  produtos: { label: 'Produtos', ops: { visualizar: 'Visualizar', cadastrar: 'Cadastrar', editar: 'Editar', excluir: 'Excluir' } },
  estoque: { label: 'Estoque', ops: { visualizar: 'Visualizar', movimentar: 'Movimentar', ajustar: 'Ajustar' } },
  laudos: { label: 'Laudos Técnicos', ops: { visualizar: 'Visualizar', cadastrar: 'Emitir', editar: 'Editar' } },
  garantias: { label: 'Garantias', ops: { visualizar: 'Visualizar', cadastrar: 'Cadastrar', editar: 'Editar' } },
  financeiro: { label: 'Financeiro', ops: { visualizar: 'Visualizar', lancar: 'Lançar', editar: 'Editar' } },
  caixa: {
    label: 'Caixa',
    ops: {
      visualizar: 'Visualizar',
      abrir_fechar: 'Abrir e fechar caixa',
      lancar: 'Lançar movimentações',
      reabrir: 'Reabrir caixa fechado',
    },
  },
  relatorios: { label: 'Relatórios', ops: { operacionais: 'Relatórios operacionais', financeiros: 'Relatórios financeiros' } },
  usuarios: { label: 'Usuários', ops: { visualizar: 'Visualizar', gerenciar: 'Cadastrar, editar e bloquear' } },
  auditoria: { label: 'Auditoria', ops: { visualizar: 'Consultar histórico de atividades' } },
  configuracoes: { label: 'Configurações', ops: { visualizar: 'Visualizar', editar: 'Editar' } },
  backup: { label: 'Backup', ops: { executar: 'Fazer backup', restaurar: 'Restaurar backup' } },
} as const;

type Catalog = typeof PERMISSION_CATALOG;
export type PermissionModule = keyof Catalog;
export type Permission = {
  [M in PermissionModule]: `${M}.${Extract<keyof Catalog[M]['ops'], string>}`;
}[PermissionModule];

export const ALL_PERMISSIONS: Permission[] = Object.entries(PERMISSION_CATALOG).flatMap(([mod, def]) =>
  Object.keys(def.ops).map((op) => `${mod}.${op}` as Permission),
);

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as string[]).includes(value);
}

export type Role = 'admin' | 'funcionario';

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrador',
  funcionario: 'Funcionário',
};

/** Permissões sugeridas ao criar um funcionário. O administrador pode alterar. */
export const DEFAULT_EMPLOYEE_PERMISSIONS: Permission[] = [
  'clientes.visualizar',
  'clientes.cadastrar',
  'clientes.editar',
  'equipamentos.visualizar',
  'equipamentos.cadastrar',
  'equipamentos.editar',
  'os.visualizar',
  'os.cadastrar',
  'os.editar',
  'os.alterar_status',
  'os.registrar_pagamento',
  'servicos.visualizar',
  'produtos.visualizar',
  'estoque.visualizar',
  'laudos.visualizar',
  'laudos.cadastrar',
  'garantias.visualizar',
  'caixa.visualizar',
  'caixa.abrir_fechar',
  'caixa.lancar',
  'relatorios.operacionais',
  'backup.executar',
];
