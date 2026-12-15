/**
 * Configuração única dos status de Ordem de Serviço (nome, ordem e cor oficial).
 * Toda a interface, os relatórios e os PDFs devem ler daqui.
 */
export const OS_STATUSES = [
  { key: 'aguardando_avaliacao', label: 'Aguardando avaliação', color: '#64748B' },
  { key: 'em_avaliacao', label: 'Em avaliação', color: '#2563EB' },
  { key: 'aguardando_aprovacao', label: 'Aguardando aprovação', color: '#D97706' },
  { key: 'servico_em_andamento', label: 'Serviço em andamento', color: '#7C3AED' },
  { key: 'aguardando_peca', label: 'Aguardando peça', color: '#C2410C' },
  { key: 'em_testes', label: 'Em testes', color: '#0891B2' },
  { key: 'servico_concluido', label: 'Serviço concluído', color: '#0D9488' },
  { key: 'cliente_avisado', label: 'Cliente avisado', color: '#16A34A' },
  { key: 'pronta_para_retirada', label: 'Pronta para retirada', color: '#65A30D' },
  { key: 'entregue', label: 'Entregue', color: '#166534' },
  { key: 'recusada', label: 'Recusada', color: '#9F1239' },
  { key: 'cancelada', label: 'Cancelada', color: '#DC2626' },
] as const;

export type OsStatusKey = (typeof OS_STATUSES)[number]['key'];
