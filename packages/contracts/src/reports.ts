import { z } from 'zod';

/*
 * Etapa 10: relatórios gerenciais.
 * Cada relatório tem colunas fixas, os filtros que aceita e a permissão (operacional ou financeiro).
 * A mesma tabela alimenta a tela, o PDF e a planilha (CSV).
 */

export type ReportFilterKey =
  | 'customer'
  | 'user'
  | 'osStatus'
  | 'warrantyStatus'
  | 'reportStatus'
  | 'method'
  | 'category'
  | 'groupBy'
  | 'dateBy';

export type ReportColumnType = 'text' | 'money' | 'int' | 'datetime' | 'day';

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
  /** Soma a coluna na linha de totais. */
  total?: boolean;
}

export interface ReportDefinition {
  title: string;
  description: string;
  group: 'financeiro' | 'operacional';
  filters: ReportFilterKey[];
  columns: ReportColumn[];
}

const money = (key: string, label: string, total = true): ReportColumn => ({ key, label, type: 'money', total });
const int = (key: string, label: string, total = true): ReportColumn => ({ key, label, type: 'int', total });
const text = (key: string, label: string): ReportColumn => ({ key, label, type: 'text' });

export const REPORTS = {
  entradas: {
    title: 'Total Bruto x Líquido',
    description:
      'Tudo o que entrou e tudo o que saiu no período (taxas de cartão, custo das peças usadas nas OS finalizadas e despesas) e o valor que fechou: o total líquido.',
    group: 'financeiro',
    filters: [],
    columns: [
      { key: 'at', label: 'Data', type: 'datetime' },
      text('type', 'Tipo'),
      text('description', 'Lançamento'),
      text('category', 'Categoria'),
      text('method', 'Forma'),
      money('income', 'Entrada'),
      money('outgo', 'Saída'),
    ],
  },
  financeiro: {
    title: 'Lançamentos financeiros',
    description: 'Receitas, despesas e retiradas do período, como no Financeiro.',
    group: 'financeiro',
    filters: ['method', 'category'],
    columns: [
      { key: 'at', label: 'Data', type: 'datetime' },
      text('type', 'Tipo'),
      text('origin', 'Lançamento'),
      text('description', 'Descrição'),
      text('category', 'Categoria'),
      text('method', 'Forma'),
      money('income', 'Entrada'),
      money('outgo', 'Saída'),
    ],
  },
  pagamentos: {
    title: 'Pagamentos das OS',
    description: 'Pagamentos recebidos nas ordens de serviço, com taxas e estornos.',
    group: 'financeiro',
    filters: ['customer', 'user', 'method'],
    columns: [
      { key: 'at', label: 'Data', type: 'datetime' },
      text('receipt', 'Recibo'),
      int('order', 'OS', false),
      text('customer', 'Cliente'),
      text('method', 'Forma'),
      money('amount', 'Valor'),
      money('fee', 'Taxa'),
      text('user', 'Recebido por'),
      text('status', 'Situação'),
    ],
  },
  despesas: {
    title: 'Despesas',
    description: 'Contas pagas e saídas do caixa no período (compras de peças aparecem separadas, pois viram estoque).',
    group: 'financeiro',
    filters: ['method', 'category'],
    columns: [
      { key: 'at', label: 'Data', type: 'datetime' },
      text('origin', 'Lançamento'),
      text('description', 'Descrição'),
      text('category', 'Categoria'),
      text('method', 'Forma'),
      money('amount', 'Valor'),
    ],
  },
  caixa: {
    title: 'Caixa',
    description: 'Caixas abertos no período, com entradas, saídas e diferença no fechamento.',
    group: 'financeiro',
    filters: ['user'],
    columns: [
      int('number', 'Caixa', false),
      { key: 'openedAt', label: 'Abertura', type: 'datetime' },
      { key: 'closedAt', label: 'Fechamento', type: 'datetime' },
      text('user', 'Aberto por'),
      money('opening', 'Valor inicial', false),
      money('in', 'Entradas'),
      money('out', 'Saídas'),
      money('expected', 'Dinheiro esperado', false),
      money('counted', 'Dinheiro contado', false),
      money('difference', 'Diferença'),
    ],
  },
  os: {
    title: 'Ordens de serviço',
    description: 'OS que deram entrada (ou saíram) no período, com total, pago e saldo.',
    group: 'operacional',
    filters: ['dateBy', 'customer', 'user', 'osStatus'],
    columns: [
      int('number', 'Nº', false),
      { key: 'enteredAt', label: 'Entrada', type: 'datetime' },
      { key: 'leftAt', label: 'Saída', type: 'datetime' },
      text('customer', 'Cliente'),
      text('equipment', 'Equipamento'),
      text('status', 'Status'),
      text('user', 'Aberta por'),
      money('total', 'Total'),
      money('paid', 'Pago'),
      money('balance', 'Saldo'),
    ],
  },
  clientes: {
    title: 'Clientes',
    description: 'Clientes cadastrados ou atendidos no período, com quantidade de OS e valor pago.',
    group: 'operacional',
    filters: ['customer'],
    columns: [
      text('name', 'Cliente'),
      text('document', 'CPF/CNPJ'),
      text('phone', 'Telefone'),
      text('city', 'Cidade'),
      { key: 'createdAt', label: 'Cadastro', type: 'datetime' },
      int('orders', 'OS no período'),
      money('paid', 'Pago no período'),
    ],
  },
  equipamentos: {
    title: 'Equipamentos',
    description: 'Equipamentos que tiveram OS no período.',
    group: 'operacional',
    filters: ['customer'],
    columns: [
      text('type', 'Tipo'),
      text('model', 'Marca e modelo'),
      text('serial', 'Nº de série / TAG'),
      text('customer', 'Cliente'),
      int('orders', 'OS no período'),
      { key: 'lastAt', label: 'Última entrada', type: 'datetime' },
    ],
  },
  servicos: {
    title: 'Serviços executados',
    description: 'Serviços das OS concluídas no período (não conta OS canceladas).',
    group: 'operacional',
    filters: ['category', 'user'],
    columns: [
      text('name', 'Serviço'),
      text('category', 'Categoria'),
      int('quantity', 'Quantidade'),
      int('orders', 'OS'),
      money('total', 'Total'),
    ],
  },
  produtos: {
    title: 'Produtos vendidos',
    description: 'Produtos usados ou vendidos nas OS concluídas no período, com custo e lucro.',
    group: 'operacional',
    filters: ['category'],
    columns: [
      text('name', 'Produto'),
      text('category', 'Categoria'),
      int('quantity', 'Quantidade'),
      money('total', 'Venda'),
      money('cost', 'Custo'),
      money('profit', 'Lucro'),
    ],
  },
  estoque: {
    title: 'Estoque',
    description: 'Posição atual do estoque e movimentações do período.',
    group: 'operacional',
    filters: ['category'],
    columns: [
      text('name', 'Produto'),
      text('category', 'Categoria'),
      int('in', 'Entradas no período'),
      int('out', 'Saídas no período'),
      int('stock', 'Estoque atual'),
      int('min', 'Mínimo', false),
      money('cost', 'Custo unitário', false),
      money('value', 'Valor em estoque'),
      text('situation', 'Situação'),
    ],
  },
  garantias: {
    title: 'Garantias',
    description: 'Garantias que começaram no período.',
    group: 'operacional',
    filters: ['customer', 'warrantyStatus'],
    columns: [
      int('number', 'Nº', false),
      text('customer', 'Cliente'),
      text('description', 'Coberto'),
      { key: 'start', label: 'Início', type: 'day' },
      { key: 'end', label: 'Vencimento', type: 'day' },
      text('status', 'Situação'),
      int('claims', 'Solicitações'),
      int('order', 'OS', false),
    ],
  },
  laudos: {
    title: 'Laudos técnicos',
    description: 'Laudos criados no período.',
    group: 'operacional',
    filters: ['customer', 'reportStatus'],
    columns: [
      int('number', 'Nº', false),
      { key: 'createdAt', label: 'Data', type: 'datetime' },
      text('customer', 'Cliente'),
      text('equipment', 'Equipamento'),
      int('order', 'OS', false),
      text('technician', 'Técnico'),
      text('status', 'Situação'),
    ],
  },
  produtividade: {
    title: 'Produtividade por funcionário',
    description: 'O que cada usuário fez no período: OS abertas, concluídas e entregues, laudos emitidos e pagamentos recebidos.',
    group: 'operacional',
    filters: ['user'],
    columns: [
      text('user', 'Funcionário'),
      int('opened', 'OS abertas'),
      int('concluded', 'OS concluídas'),
      int('delivered', 'OS entregues'),
      int('reports', 'Laudos emitidos'),
      int('payments', 'Pagamentos recebidos'),
      money('received', 'Valor recebido'),
    ],
  },
} as const satisfies Record<string, ReportDefinition>;

export type ReportKind = keyof typeof REPORTS;
export const REPORT_KINDS = Object.keys(REPORTS) as [ReportKind, ...ReportKind[]];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.');

export const reportFilterSchema = z
  .object({
    kind: z.enum(REPORT_KINDS),
    from: day,
    to: day,
    customerId: z.string().min(1).nullish(),
    userId: z.string().min(1).nullish(),
    /** Status da OS, situação da garantia ou do laudo, conforme o relatório. */
    status: z.string().min(1).max(40).nullish(),
    /** Tipo da forma de pagamento (dinheiro, pix, cartao_credito...). */
    methodKind: z.string().min(1).max(40).nullish(),
    category: z.string().min(1).max(80).nullish(),
    groupBy: z.enum(['mes', 'dia']).nullish(),
    /** OS: período pela data de entrada ou de saída (entrega, recusa ou cancelamento). */
    dateBy: z.enum(['entrada', 'saida']).nullish(),
  })
  .refine((v) => v.from <= v.to, { message: 'A data inicial deve ser antes da final.', path: ['to'] });
export type ReportFilter = z.infer<typeof reportFilterSchema>;

export type ReportCell = string | number | null;

export interface ReportResultDTO {
  kind: ReportKind;
  title: string;
  /** Texto com o período e os filtros usados. */
  subtitle: string;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  totals: Record<string, number> | null;
  /** Linhas de resumo exibidas acima da tabela (ex.: total geral). */
  summary: { label: string; value: string }[];
}

export interface ReportOptionsDTO {
  users: { id: string; name: string }[];
  /** Categorias que aparecem em cada relatório. */
  categories: Partial<Record<ReportKind, { value: string; label: string }[]>>;
}

export const reportsSchemas = {
  'reports.options': z.object({}),
  'reports.run': reportFilterSchema,
  'reports.pdf': reportFilterSchema,
  'reports.csv': reportFilterSchema,
} as const;

export interface ReportsOutputs {
  'reports.options': ReportOptionsDTO;
  'reports.run': ReportResultDTO;
  'reports.pdf': { filePath: string };
  'reports.csv': { filePath: string };
}
