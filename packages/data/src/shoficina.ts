import MDBReader from 'mdb-reader';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { DEFAULT_WARRANTY_TERMS, normalizeSearch, onlyDigits, type ShPreviewDTO } from '@enova/contracts';
import { newId } from '@enova/core';
import type { Db, OpenedDatabase } from './database';
import {
  customers,
  equipment,
  financeBills,
  orderAttachments,
  paymentMethods,
  payments,
  photos,
  products,
  sequences,
  serviceOrderEvents,
  serviceOrderItems,
  serviceOrders,
  services,
  stockMovements,
  suppliers,
  warranties,
} from './schema';

/*
 * Importação do SHOficina (banco Access "Dados.MDB" + pasta Fotos).
 * Regras combinadas com o Scharlles (2026-12-15):
 * - Cada registro guarda legacy_id "sh:<tabela>:<código>": rodar de novo não duplica.
 * - Números das OS são mantidos; o ENOVA continua do maior número.
 * - Recebimentos antigos entram com a forma "Não informada (SHOficina)" e NÃO entram no caixa.
 * - OS encerradas ficam quitadas: contas a receber delas viram recebidas e o que faltar vira desconto.
 * - Devolvidas sem reparo e condenadas entram como Entregue, sem garantia.
 */

type Row = Record<string, unknown>;

export interface ShFile {
  /** Nome do arquivo na pasta Fotos (ex.: O0005351.Bmp). */
  name: string;
  data: Uint8Array;
}

export interface ShSnapshot {
  tables: Record<string, Row[]>;
  files: ShFile[];
}

const TABLES = [
  'CLIENTES',
  'EQUIPAMENTOS',
  'ORDEMS',
  'OS_SERVICOS',
  'OS_PECAS',
  'ORDEMS_CONTATO',
  'SERVICOS',
  'ITENS',
  'FORNECEDORES',
  'CONTAS',
  'FCAIXA',
  'PLANOS',
  'OSPERSON',
  'SITUACOES',
  'AGENDA',
  'ORCAS',
  'VENDAS',
  'FUNCIONARIOS',
] as const;

/** Lê o banco do SHOficina sem alterá-lo. */
export function readShOficina(mdb: Uint8Array, files: ShFile[] = []): ShSnapshot {
  let reader: MDBReader;
  try {
    reader = new MDBReader(Buffer.from(mdb));
  } catch {
    throw new Error('O arquivo não parece ser um banco do SHOficina (Dados.MDB).');
  }
  const names = new Set(reader.getTableNames());
  if (!names.has('ORDEMS') || !names.has('CLIENTES')) throw new Error('O banco não tem as tabelas do SHOficina (CLIENTES e ORDEMS).');
  const tables: Record<string, Row[]> = {};
  for (const t of TABLES) tables[t] = names.has(t) ? (reader.getTable(t).getData() as Row[]) : [];
  return { tables, files };
}

// ---------------- leitura dos campos ----------------

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\r\n/g, '\n').trim();
  return s ? s : null;
};
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const int = (v: unknown) => Math.round(num(v));
const cents = (v: unknown) => Math.round(num(v) * 100);
const code = (v: unknown) => String(int(v));
/**
 * O Access guarda a hora local sem fuso; o leitor devolve como se fosse UTC.
 * Converte para o instante real (America/Sao_Paulo, UTC-3, sem horário de verão desde 2019).
 */
const when = (v: unknown): string | null => {
  if (!(v instanceof Date) || Number.isNaN(v.getTime()) || v.getUTCFullYear() < 1990) return null;
  return new Date(v.getTime() + 3 * 3600_000).toISOString();
};
const dayOf = (iso: string) => {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000);
  return d.toISOString().slice(0, 10);
};
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (s: string | null) =>
  s
    ? s
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
        .join('')
    : null;
const joinNotes = (...parts: (string | null | false | undefined)[]) => {
  const s = parts.filter(Boolean).join('\n');
  return s ? s : null;
};

export const SH_STATUS: Record<string, { status: (typeof serviceOrders.$inferInsert)['status']; label: string; closed: boolean }> = {
  '1': { status: 'aguardando_avaliacao', label: 'Aguardando avaliação do técnico', closed: false },
  '3': { status: 'aguardando_aprovacao', label: 'Aguardando autorização do orçamento', closed: false },
  '4': { status: 'entregue', label: 'Equipamento condenado', closed: true },
  '6': { status: 'servico_em_andamento', label: 'Autorizado, reparo em andamento', closed: false },
  '7': { status: 'aguardando_peca', label: 'Autorizado, aguardando peça', closed: false },
  '8': { status: 'pronta_para_retirada', label: 'Pronto, avisar cliente', closed: false },
  '9': { status: 'cliente_avisado', label: 'Pronto, cliente avisado', closed: false },
  '10': { status: 'entregue', label: 'Equipamento entregue reparado', closed: true },
  '11': { status: 'entregue', label: 'Equipamento devolvido sem reparo', closed: true },
};

const EXPENSE_BY_PLAN: Record<string, string> = {
  '9': 'impostos',
  '10': 'salarios',
  '12': 'compra',
  '14': 'internet',
};
const INCOME_BY_PLAN: Record<string, string> = { '3': 'venda', '4': 'servico_avulso' };

function equipmentType(desc: string) {
  const d = normalizeSearch(desc);
  const gamer = d.includes('gamer');
  if (/note|laptop|ultrabook|macbook|chromebook/.test(d)) return gamer ? 'notebook_gamer' : 'notebook';
  if (/console|playstation|xbox|nintendo|\bps[2345]\b/.test(d)) return 'console';
  if (/computador|desktop|\bpc\b|gabinete|cpu|all in one|imac/.test(d)) return gamer ? 'pc_gamer' : 'pc_office';
  return 'outro';
}

/** Número da OS e tipo do arquivo da pasta Fotos (O0005351.Bmp = OS 535, foto 1; O00052001.pdf = OS 520, PDF 01). */
export function parseShFileName(name: string): { orderNumber: number; kind: 'foto' | 'pdf' } | null {
  const m = /^O(\d{6})(\d{1,2})\.(bmp|jpe?g|png|pdf)$/i.exec(name.split(/[\\/]/).pop() ?? '');
  if (!m) return null;
  return { orderNumber: Number(m[1]), kind: m[3]!.toLowerCase() === 'pdf' ? 'pdf' : 'foto' };
}

// ---------------- modelo intermediário ----------------

interface Plan {
  orders: Row[];
  skippedOrders: { number: number; reason: string }[];
  totals: Map<string, number>;
  paidByOrder: Map<string, number>;
  orderPayments: { conta: Row; orderCode: string; settledNow: boolean }[];
  bills: { row: Row; source: 'conta' | 'caixa'; kind: 'pagar' | 'receber'; paid: boolean }[];
  agendaByOrder: Map<string, Row[]>;
  agendaLoose: Row[];
}

function plan(s: ShSnapshot): Plan {
  const t = s.tables;
  const clientIds = new Set(t.CLIENTES!.map((c) => code(c.CODIGO)));
  const totals = new Map<string, number>();
  const orders: Row[] = [];
  const skippedOrders: Plan['skippedOrders'] = [];
  for (const o of t.ORDEMS!) {
    const n = int(o.CODIGO);
    if (!clientIds.has(code(o.COD_CLIENTE))) skippedOrders.push({ number: n, reason: 'OS sem cliente no SHOficina (registro vazio).' });
    else if (!SH_STATUS[code(o.SITUACAO)]) skippedOrders.push({ number: n, reason: `Situação desconhecida (${code(o.SITUACAO)}).` });
    else orders.push(o);
  }
  const orderCodes = new Set(orders.map((o) => code(o.CODIGO)));
  for (const i of t.OS_SERVICOS!) {
    const k = code(i.OS_NUM);
    totals.set(k, (totals.get(k) ?? 0) + Math.max(0, Math.round(cents(i.TOTAL) * Math.max(1, num(i.QTD) || 1)) - cents(i.DESCONTO)));
  }
  for (const i of t.OS_PECAS!) {
    const k = code(i.COD_OS);
    totals.set(k, (totals.get(k) ?? 0) + Math.max(0, Math.round(cents(i.VALOR) * Math.max(1, num(i.QTD) || 1)) - cents(i.DESCONTO)));
  }
  const closed = new Set(orders.filter((o) => SH_STATUS[code(o.SITUACAO)]!.closed).map((o) => code(o.CODIGO)));
  const paidByOrder = new Map<string, number>();
  const orderPayments: Plan['orderPayments'] = [];
  const bills: Plan['bills'] = [];
  for (const c of t.CONTAS!) {
    const ref = str(c.REFERENCIA) ?? '';
    const tipo = str(c.TIPO);
    const pago = str(c.PAGO) === 'S';
    const m = /^O(\d+)$/.exec(ref);
    if (tipo === 'R' && m && orderCodes.has(m[1]!)) {
      // Conta de OS: paga entra como pagamento; em aberto só se a OS já foi encerrada (já recebida, pelo Scharlles).
      if (pago || closed.has(m[1]!)) {
        orderPayments.push({ conta: c, orderCode: m[1]!, settledNow: !pago });
        paidByOrder.set(m[1]!, (paidByOrder.get(m[1]!) ?? 0) + cents(c.VALOR));
      }
      continue;
    }
    if (cents(c.VALOR) <= 0) continue;
    bills.push({ row: c, source: 'conta', kind: tipo === 'P' ? 'pagar' : 'receber', paid: pago });
  }
  for (const f of t.FCAIXA!) {
    // Lançamentos ligados a contas (R.../D...) já entram pela conta.
    if (str(f.COD_CONTA)) continue;
    if (cents(f.RECEITA) > 0) bills.push({ row: f, source: 'caixa', kind: 'receber', paid: true });
    else if (cents(f.DESPESA) > 0) bills.push({ row: f, source: 'caixa', kind: 'pagar', paid: true });
  }
  const agendaByOrder = new Map<string, Row[]>();
  const agendaLoose: Row[] = [];
  for (const a of t.AGENDA!) {
    const k = code(a.OS_VINC);
    if (orderCodes.has(k)) agendaByOrder.set(k, [...(agendaByOrder.get(k) ?? []), a]);
    else agendaLoose.push(a);
  }
  return { orders, skippedOrders, totals, paidByOrder, orderPayments, bills, agendaByOrder, agendaLoose };
}

// ---------------- prévia ----------------

export type ShPreview = ShPreviewDTO;

export function previewShOficina(db: Db, s: ShSnapshot): ShPreview {
  const t = s.tables;
  const p = plan(s);
  const cnt = (table: typeof customers | typeof serviceOrders) =>
    (db
      .select({ n: sql<number>`count(*)` })
      .from(table)
      .where(isNull(table.deletedAt))
      .get()?.n ?? 0) as number;
  const already = (db
    .select({ n: sql<number>`count(*)` })
    .from(serviceOrders)
    .where(isNotNull(serviceOrders.legacyId))
    .get()?.n ?? 0) as number;
  const clientName = new Map(t.CLIENTES!.map((c) => [code(c.CODIGO), str(c.NOME) ?? '']));

  const duplicates: string[] = [];
  const docs = new Map<string, string[]>();
  const phones = new Map<string, string[]>();
  for (const c of t.CLIENTES!) {
    const d = onlyDigits(str(c.CPF_CNPJ) ?? '');
    if (d) docs.set(d, [...(docs.get(d) ?? []), str(c.NOME) ?? '']);
    const ph = onlyDigits(str(c.CELULAR) ?? '');
    if (ph.length >= 10) phones.set(ph, [...(phones.get(ph) ?? []), str(c.NOME) ?? '']);
  }
  for (const [d, n] of docs)
    if (n.length > 1) duplicates.push(`CPF/CNPJ ${d} em ${n.length} clientes: ${n.join(', ')} (o primeiro recebe os demais).`);
  for (const [ph, n] of phones)
    if (n.length > 1) duplicates.push(`Celular ${ph} em ${n.length} clientes: ${n.join(', ')} (entram separados).`);
  for (const c of t.CLIENTES!) {
    const d = onlyDigits(str(c.CPF_CNPJ) ?? '');
    if (!d) continue;
    const found = db
      .select({ name: customers.name })
      .from(customers)
      .where(and(eq(customers.document, d), isNull(customers.deletedAt), isNull(customers.legacyId)))
      .get();
    if (found) duplicates.push(`${str(c.NOME)} já existe no ENOVA (${found.name}, mesmo CPF/CNPJ): será usado o cadastro existente.`);
  }

  const photoFiles = s.files.filter((f) => parseShFileName(f.name)?.kind === 'foto');
  const pdfFiles = s.files.filter((f) => parseShFileName(f.name)?.kind === 'pdf');
  const settled = p.orderPayments.filter((x) => x.settledNow);
  const receivedCents = p.orderPayments.reduce((a, x) => a + cents(x.conta.VALOR), 0);
  const discountCents = p.orders
    .filter((o) => SH_STATUS[code(o.SITUACAO)]!.closed)
    .reduce((a, o) => a + Math.max(0, (p.totals.get(code(o.CODIGO)) ?? 0) - (p.paidByOrder.get(code(o.CODIGO)) ?? 0)), 0);
  const sumBills = (kind: 'pagar' | 'receber', paid: boolean) =>
    p.bills
      .filter((b) => b.kind === kind && b.paid === paid)
      .reduce((a, b) => a + (b.source === 'caixa' ? cents(kind === 'pagar' ? b.row.DESPESA : b.row.RECEITA) : cents(b.row.VALOR)), 0);

  const openOrders = p.orders
    .filter((o) => !SH_STATUS[code(o.SITUACAO)]!.closed)
    .map((o) => ({
      number: int(o.CODIGO),
      status: SH_STATUS[code(o.SITUACAO)]!.label,
      customer: clientName.get(code(o.COD_CLIENTE)) ?? '',
      balanceCents: Math.max(0, (p.totals.get(code(o.CODIGO)) ?? 0) - (p.paidByOrder.get(code(o.CODIGO)) ?? 0)),
    }))
    .sort((a, b) => a.number - b.number);

  return {
    counts: [
      { label: 'Clientes', source: t.CLIENTES!.length, willImport: t.CLIENTES!.length },
      { label: 'Equipamentos', source: t.EQUIPAMENTOS!.length, willImport: t.EQUIPAMENTOS!.length },
      { label: 'Ordens de serviço', source: t.ORDEMS!.length, willImport: p.orders.length },
      { label: 'Serviços lançados nas OS', source: t.OS_SERVICOS!.length, willImport: t.OS_SERVICOS!.length },
      { label: 'Peças lançadas nas OS', source: t.OS_PECAS!.length, willImport: t.OS_PECAS!.length },
      { label: 'Histórico das OS', source: t.ORDEMS_CONTATO!.length, willImport: t.ORDEMS_CONTATO!.length },
      {
        label: 'Garantias (OS entregues reparadas)',
        source: p.orders.filter((o) => code(o.SITUACAO) === '10' && when(o.GARANTIA)).length,
        willImport: p.orders.filter((o) => code(o.SITUACAO) === '10' && when(o.GARANTIA)).length,
        note: 'uma por item da OS',
      },
      { label: 'Cadastro de serviços', source: t.SERVICOS!.length, willImport: t.SERVICOS!.length },
      { label: 'Produtos', source: t.ITENS!.length, willImport: t.ITENS!.length },
      { label: 'Fornecedores', source: t.FORNECEDORES!.length, willImport: t.FORNECEDORES!.length },
      { label: 'Recebimentos de OS', source: p.orderPayments.length, willImport: p.orderPayments.length },
      { label: 'Contas e lançamentos financeiros avulsos', source: p.bills.length, willImport: p.bills.length },
      { label: 'Fotos', source: photoFiles.length, willImport: photoFiles.length },
      { label: 'PDFs anexados', source: pdfFiles.length, willImport: pdfFiles.length },
    ],
    money: [
      { label: 'Recebido nas OS (forma "Não informada")', cents: receivedCents },
      {
        label: `Contas a receber de OS encerradas, dadas como recebidas (${settled.length})`,
        cents: settled.reduce((a, x) => a + cents(x.conta.VALOR), 0),
      },
      { label: 'Diferença das OS encerradas lançada como desconto', cents: discountCents },
      { label: 'Despesas pagas', cents: sumBills('pagar', true) },
      { label: 'Contas a pagar em aberto', cents: sumBills('pagar', false) },
      { label: 'Receitas avulsas', cents: sumBills('receber', true) + sumBills('receber', false) },
      { label: 'Saldo em aberto das OS abertas (previsão de entrada)', cents: openOrders.reduce((a, o) => a + o.balanceCents, 0) },
    ],
    duplicates,
    notImported: [
      ...p.skippedOrders.map((o) => ({ label: `OS nº ${o.number}`, quantity: 1, reason: o.reason })),
      {
        label: 'Agenda sem OS ligada',
        quantity: p.agendaLoose.length,
        reason: 'O ENOVA não tem agenda (compromissos ligados a OS entram no histórico).',
      },
      { label: 'Orçamentos avulsos', quantity: t.ORCAS!.length, reason: 'O ENOVA só faz orçamento dentro da OS.' },
      { label: 'Vendas de balcão', quantity: t.VENDAS!.length, reason: 'O ENOVA não tem venda de balcão.' },
      { label: 'Usuários e funcionários', quantity: t.FUNCIONARIOS!.length, reason: 'Senhas não podem ser migradas.' },
      { label: 'Dados fiscais e log de acesso', quantity: 0, reason: 'O ENOVA não emite nota fiscal.' },
    ].filter((x) => x.quantity > 0 || x.label.startsWith('Dados')),
    openOrders,
    existing: { customers: cnt(customers), orders: cnt(serviceOrders), alreadyImported: already },
    photos: photoFiles.length,
    attachments: pdfFiles.length,
  };
}

// ---------------- importação ----------------

export interface ShImportContext {
  userId: string;
  userName: string;
  deviceId: string;
  now: Date;
}

export interface ShFileTask {
  kind: 'foto' | 'pdf';
  file: ShFile;
  orderId: string;
  orderNumber: number;
  equipmentId: string;
  legacyId: string;
}

export interface ShImportResult {
  created: { label: string; quantity: number }[];
  skipped: { label: string; quantity: number; reason: string }[];
  warnings: string[];
  fileTasks: ShFileTask[];
  lastOrderNumber: number;
}

const UNINFORMED_METHOD = 'Não informada (SHOficina)';

function nextSeq(db: Db, name: string, currentMax: number) {
  const cur = db.select().from(sequences).where(eq(sequences.name, name)).get();
  const value = Math.max(cur?.lastValue ?? 0, currentMax) + 1;
  if (cur) db.update(sequences).set({ lastValue: value }).where(eq(sequences.name, name)).run();
  else db.insert(sequences).values({ name, lastValue: value }).run();
  return value;
}
function raiseSeq(db: Db, name: string, value: number) {
  const cur = db.select().from(sequences).where(eq(sequences.name, name)).get();
  if (!cur) db.insert(sequences).values({ name, lastValue: value }).run();
  else if (cur.lastValue < value) db.update(sequences).set({ lastValue: value }).where(eq(sequences.name, name)).run();
}
const maxOf = (db: Db, col: typeof payments.receiptNumber | typeof financeBills.number | typeof warranties.number) =>
  (db
    .select({ m: sql<number>`coalesce(max(${col}), 0)` })
    .from(col.table)
    .get()?.m ?? 0) as number;

/**
 * Importa tudo numa única transação: se algo falhar, nada fica pela metade.
 * As fotos e PDFs voltam como tarefas (fileTasks) para quem chama copiar os arquivos e registrar com
 * `registerShFile` — arquivo não cabe na transação do banco.
 */
export function importShOficina(opened: OpenedDatabase, s: ShSnapshot, ctx: ShImportContext): ShImportResult {
  const { db, sqlite } = opened;
  const t = s.tables;
  const p = plan(s);
  const at = ctx.now.toISOString();
  const stamp = (createdAt?: string | null, legacyId?: string) => ({
    createdAt: createdAt ?? at,
    updatedAt: at,
    createdBy: ctx.userId,
    updatedBy: ctx.userId,
    version: 1,
    originDeviceId: ctx.deviceId,
    legacyId: legacyId ?? null,
  });
  const created = new Map<string, number>();
  const bump = (k: string, n = 1) => created.set(k, (created.get(k) ?? 0) + n);
  const skipped: ShImportResult['skipped'] = p.skippedOrders.map((o) => ({ label: `OS nº ${o.number}`, quantity: 1, reason: o.reason }));
  const warnings: string[] = [];
  const fileTasks: ShFileTask[] = [];
  let lastOrderNumber = 0;

  const findLegacy = (
    table: typeof customers | typeof equipment | typeof services | typeof products | typeof suppliers | typeof serviceOrders,
    legacyId: string,
  ) => (db.select({ id: table.id }).from(table).where(eq(table.legacyId, legacyId)).get()?.id as string | undefined) ?? null;

  const run = sqlite.transaction(() => {
    // --- forma de pagamento do histórico ---
    let method = db
      .select()
      .from(paymentMethods)
      .where(and(eq(paymentMethods.name, UNINFORMED_METHOD), isNull(paymentMethods.deletedAt)))
      .get();
    if (!method) {
      const id = newId();
      db.insert(paymentMethods)
        .values({ id, ...stamp(null, 'sh:forma:nao_informada'), name: UNINFORMED_METHOD, kind: 'outro', active: false, builtIn: false })
        .run();
      method = db.select().from(paymentMethods).where(eq(paymentMethods.id, id)).get()!;
    }

    // --- catálogo ---
    const serviceIds = new Map<string, string>();
    for (const r of t.SERVICOS!) {
      const legacy = `sh:servico:${code(r.CODIGO)}`;
      let id = findLegacy(services, legacy);
      if (!id) {
        id = newId();
        const name = str(r.DESCRICAO) ?? `Serviço ${code(r.CODIGO)}`;
        const category = str(r.GRUPO);
        db.insert(services)
          .values({
            id,
            ...stamp(null, legacy),
            name,
            category,
            priceCents: cents(r.VALOR),
            active: true,
            searchText: normalizeSearch([name, category].filter(Boolean).join(' ')),
          })
          .run();
        bump('Serviços no cadastro');
      }
      serviceIds.set(code(r.CODIGO), id);
    }
    const anchor = (kind: 'servico' | 'produto') => {
      const legacy = kind === 'servico' ? 'sh:servico:avulso' : 'sh:produto:avulso';
      const table = kind === 'servico' ? services : products;
      const found = findLegacy(table, legacy);
      if (found) return found;
      const id = newId();
      const name = kind === 'servico' ? 'Serviço avulso (SHOficina)' : 'Peça avulsa (SHOficina)';
      const notes = 'Criado pela importação do SHOficina para os itens que não estavam no cadastro. O nome real fica em cada OS.';
      if (kind === 'servico')
        db.insert(services)
          .values({ id, ...stamp(null, legacy), name, priceCents: 0, active: false, notes, searchText: normalizeSearch(name) })
          .run();
      else
        db.insert(products)
          .values({ id, ...stamp(null, legacy), name, priceCents: 0, active: false, specs: notes, searchText: normalizeSearch(name) })
          .run();
      return id;
    };
    const looseService = anchor('servico');
    const looseProduct = anchor('produto');

    const supplierIds = new Map<string, string>();
    for (const r of t.FORNECEDORES!) {
      const legacy = `sh:fornecedor:${code(r.CODIGO)}`;
      let id = findLegacy(suppliers, legacy);
      const document = onlyDigits(str(r.CNPJ_CPF) ?? '') || null;
      if (!id && document)
        id =
          (db
            .select({ id: suppliers.id })
            .from(suppliers)
            .where(and(eq(suppliers.document, document), isNull(suppliers.deletedAt)))
            .get()?.id as string) ?? null;
      if (!id) {
        id = newId();
        const address = [str(r.ENDERECO), str(r.BAIRRO), str(r.CIDADE), str(r.UF), str(r.CEP)].filter(Boolean).join(', ');
        db.insert(suppliers)
          .values({
            id,
            ...stamp(when(r.CADASTRADO), legacy),
            name: str(r.RAZAO) ?? str(r.FANTASIA) ?? `Fornecedor ${code(r.CODIGO)}`,
            document,
            phone: onlyDigits(str(r.TELEFONE) ?? '') || null,
            email: str(r.EMAIL),
            notes: joinNotes(
              str(r.FANTASIA) && str(r.FANTASIA) !== str(r.RAZAO) && `Nome fantasia: ${str(r.FANTASIA)}`,
              address && `Endereço: ${address}`,
              str(r.SITE) && `Site: ${str(r.SITE)}`,
              str(r.OBS),
            ),
            active: true,
          })
          .run();
        bump('Fornecedores');
      }
      supplierIds.set(code(r.CODIGO), id);
    }

    const productIds = new Map<string, string>();
    for (const r of t.ITENS!) {
      const legacy = `sh:produto:${code(r.CODIGO)}`;
      let id = findLegacy(products, legacy);
      if (!id) {
        id = newId();
        const name = str(r.NOME) ?? `Produto ${code(r.CODIGO)}`;
        const stock = int(r.ESTOQUE_DISP);
        if (stock < 0) warnings.push(`Produto "${name}" estava com estoque ${stock} no SHOficina e entrou com 0.`);
        const qty = Math.max(0, stock);
        const internalCode = str(r.NUMERO);
        const codeTaken = internalCode
          ? db
              .select({ id: products.id })
              .from(products)
              .where(and(eq(products.internalCode, internalCode), isNull(products.deletedAt)))
              .get()
          : null;
        const barcode = str(r.GTIN);
        const barTaken = barcode
          ? db
              .select({ id: products.id })
              .from(products)
              .where(and(eq(products.barcode, barcode), isNull(products.deletedAt)))
              .get()
          : null;
        const supplierId = supplierIds.get(code(r.FORNECEDOR)) ?? null;
        db.insert(products)
          .values({
            id,
            ...stamp(null, legacy),
            name,
            category: str(r.GRUPO),
            brand: str(r.FABRICANTE),
            internalCode: codeTaken ? null : internalCode,
            barcode: barTaken ? null : barcode,
            costCents: cents(r.CUSTO) || null,
            priceCents: cents(r.VENDA),
            stockQty: qty,
            minStock: Math.max(0, int(r.ESTOQUE_MIN)),
            supplierId,
            active: str(r.ARQUIVADO) !== '1' && r.ARQUIVADO !== true,
            searchText: normalizeSearch([name, str(r.GRUPO), str(r.FABRICANTE), internalCode].filter(Boolean).join(' ')),
          })
          .run();
        db.insert(stockMovements)
          .values({
            id: newId(),
            ...stamp(null),
            productId: id,
            productName: name,
            kind: 'inicial',
            quantity: qty,
            balanceAfter: qty,
            unitCostCents: cents(r.CUSTO) || null,
            reason: 'Saldo importado do SHOficina',
            occurredAt: at,
            userName: ctx.userName,
          })
          .run();
        bump('Produtos');
      }
      productIds.set(code(r.CODIGO), id);
    }

    // --- clientes e equipamentos ---
    const customerIds = new Map<string, string>();
    const firstByDoc = new Map<string, string>();
    for (const r of t.CLIENTES!) {
      const legacy = `sh:cliente:${code(r.CODIGO)}`;
      let id = findLegacy(customers, legacy);
      const doc = onlyDigits(str(r.CPF_CNPJ) ?? '');
      if (!id && doc)
        id =
          firstByDoc.get(doc) ??
          (db
            .select({ id: customers.id })
            .from(customers)
            .where(and(eq(customers.document, doc), isNull(customers.deletedAt)))
            .get()?.id as string) ??
          null;
      if (!id) {
        id = newId();
        const name = str(r.NOME) ?? `Cliente ${code(r.CODIGO)}`;
        db.insert(customers)
          .values({
            id,
            ...stamp(when(r.CADASTRADO), legacy),
            kind: doc.length === 14 ? 'pj' : 'pf',
            name,
            document: doc || null,
            phone: onlyDigits(str(r.TELEFONE) ?? '') || null,
            whatsapp: onlyDigits(str(r.CELULAR) ?? '') || null,
            email: str(r.EMAIL),
            cep: onlyDigits(str(r.CEP) ?? '') || null,
            street: str(r.ENDERECO),
            number: str(r.NUMERO),
            complement: str(r.COMPLEM),
            district: str(r.BAIRRO),
            city: str(r.CIDADE),
            state: str(r.UF)?.toUpperCase().slice(0, 2) ?? null,
            notes: joinNotes(
              code(r.SITUACAO) === '1' && 'Inativo no SHOficina.',
              str(r.NFANTASIA) && `Nome fantasia: ${str(r.NFANTASIA)}`,
              str(r.CONTATO) && `Contato: ${str(r.CONTATO)}`,
              str(r.IE_RG) && `IE/RG: ${str(r.IE_RG)}`,
              str(r.OBSERVACAO),
            ),
            nameSearch: normalizeSearch(name),
          })
          .run();
        bump('Clientes');
      }
      if (doc && !firstByDoc.has(doc)) firstByDoc.set(doc, id);
      customerIds.set(code(r.CODIGO), id);
    }

    const equipmentIds = new Map<string, string>();
    const createEquipment = (
      legacy: string,
      customerId: string,
      desc: string | null,
      brand: string | null,
      model: string | null,
      serial: string | null,
      tag: string | null,
      notes: string | null,
      createdAt: string | null,
    ) => {
      const found = findLegacy(equipment, legacy);
      if (found) return found;
      const id = newId();
      const type = equipmentType([desc, brand, model].filter(Boolean).join(' '));
      db.insert(equipment)
        .values({
          id,
          ...stamp(createdAt, legacy),
          customerId,
          type,
          brand,
          model,
          serialNumber: serial,
          tag,
          notes: joinNotes(desc && `Descrição no SHOficina: ${desc}`, notes),
          searchText: normalizeSearch([desc, brand, model, serial, tag].filter(Boolean).join(' ')),
        })
        .run();
      bump('Equipamentos');
      return id;
    };
    for (const r of t.EQUIPAMENTOS!) {
      const customerId = customerIds.get(code(r.COD_CLIENTE));
      if (!customerId) {
        skipped.push({ label: `Equipamento ${code(r.CODIGO)}`, quantity: 1, reason: 'Cliente não encontrado no SHOficina.' });
        continue;
      }
      equipmentIds.set(
        code(r.CODIGO),
        createEquipment(
          `sh:equipamento:${code(r.CODIGO)}`,
          customerId,
          str(r.DESCRICAO),
          str(r.MARCA),
          str(r.MODELO),
          str(r.SERIE),
          str(r.PAT),
          str(r.OBSERVACOES),
          null,
        ),
      );
    }

    // --- ordens de serviço ---
    const terms = str(t.OSPERSON![0]?.TERMO_GARANTIA) ?? DEFAULT_WARRANTY_TERMS;
    const historyByOrder = new Map<string, Row[]>();
    for (const h of t.ORDEMS_CONTATO!) historyByOrder.set(code(h.COD_ORDEM), [...(historyByOrder.get(code(h.COD_ORDEM)) ?? []), h]);
    const servicesByOrder = new Map<string, Row[]>();
    for (const i of t.OS_SERVICOS!) servicesByOrder.set(code(i.OS_NUM), [...(servicesByOrder.get(code(i.OS_NUM)) ?? []), i]);
    const partsByOrder = new Map<string, Row[]>();
    for (const i of t.OS_PECAS!) partsByOrder.set(code(i.COD_OS), [...(partsByOrder.get(code(i.COD_OS)) ?? []), i]);
    const tech = new Map(t.FUNCIONARIOS!.map((f) => [code(f.CODIGO), str(f.NOME)]));
    const orderIds = new Map<string, { id: string; customerId: string; equipmentId: string; number: number }>();
    let warrantyNumber = maxOf(db, warranties.number);

    for (const o of p.orders) {
      const k = code(o.CODIGO);
      const number = int(o.CODIGO);
      lastOrderNumber = Math.max(lastOrderNumber, number);
      const legacy = `sh:os:${k}`;
      const existing = db.select().from(serviceOrders).where(eq(serviceOrders.legacyId, legacy)).get();
      if (existing) {
        orderIds.set(k, { id: existing.id, customerId: existing.customerId, equipmentId: existing.equipmentId, number });
        continue;
      }
      const taken = db.select({ id: serviceOrders.id }).from(serviceOrders).where(eq(serviceOrders.number, number)).get();
      if (taken) {
        skipped.push({ label: `OS nº ${number}`, quantity: 1, reason: 'Já existe uma OS com este número no ENOVA (dados de teste?).' });
        continue;
      }
      const customerId = customerIds.get(code(o.COD_CLIENTE))!;
      let equipmentId = equipmentIds.get(code(o.COD_EQUIP));
      if (!equipmentId)
        equipmentId = createEquipment(
          `sh:equipamento:os${k}`,
          customerId,
          str(o.APARELHO),
          str(o.MARCA),
          str(o.MODELO),
          str(o.SERIE),
          str(o.PATRIMONIO),
          null,
          when(o.ENTRADA),
        );
      const map = SH_STATUS[code(o.SITUACAO)]!;
      const entered = when(o.ENTRADA) ?? when(o.SAIDA) ?? at;
      const ready = when(o.PRONTO);
      const out = when(o.SAIDA);
      const total = p.totals.get(k) ?? 0;
      const paid = p.paidByOrder.get(k) ?? 0;
      const discount = map.closed ? Math.max(0, total - paid) : 0;
      const sit = code(o.SITUACAO);
      const approved = ['6', '7', '8', '9', '10'].includes(sit) || (map.closed && paid > 0);
      const refused = map.closed && !approved;
      // Orçamento recusado (devolvido sem reparo ou condenado, sem pagamento): fica Recusada, com o motivo.
      const status = refused ? 'recusada' : map.status;
      const id = newId();
      db.insert(serviceOrders)
        .values({
          id,
          ...stamp(entered, legacy),
          number,
          customerId,
          equipmentId,
          status,
          enteredAt: entered,
          statusChangedAt: out ?? ready ?? entered,
          reportedDefect: str(o.DEFEITO) ?? 'Não informado no SHOficina.',
          diagnosis: toHtml(str(o.LAUDO)),
          notes: joinNotes(
            str(o.ACESSORIO) && `Acessórios: ${str(o.ACESSORIO)}`,
            str(o.OBS_APARELHO) && `Condição do equipamento: ${str(o.OBS_APARELHO)}`,
            str(o.OBS_SERVICO) && `Observações do serviço: ${str(o.OBS_SERVICO)}`,
            str(o.ORCA_FORMAS) && `Condições do orçamento: ${str(o.ORCA_FORMAS)}`,
            tech.get(code(o.TECNICO_FIXO)) && `Técnico no SHOficina: ${tech.get(code(o.TECNICO_FIXO))}`,
          ),
          concludedAt: !refused && (map.closed || ['8', '9'].includes(sit)) ? (ready ?? out ?? entered) : null,
          deliveredAt: status === 'entregue' ? (out ?? ready ?? entered) : null,
          deliveryOpinion:
            status === 'entregue' ? (sit === '11' ? 'Devolvido sem reparo.' : sit === '4' ? 'Equipamento condenado.' : null) : null,
          cancelledAt: refused ? (out ?? ready ?? entered) : null,
          cancelReason: refused ? `Orçamento recusado no SHOficina (${map.label.toLowerCase()}).` : null,
          generalDiscountType: 'valor',
          generalDiscountValue: discount,
          quoteStatus: approved ? 'aprovado' : refused ? 'recusado' : 'em_elaboracao',
          quoteDecidedAt: approved || refused ? (ready ?? out ?? entered) : null,
          quoteDecidedByName: approved || refused ? 'SHOficina' : null,
          quoteNote: approved || refused ? 'Decisão importada do SHOficina.' : null,
          quoteDecidedTotalCents: approved ? total - discount : null,
          // Peças das OS antigas não mexem no estoque atual.
          stockConsumedAt: approved ? (ready ?? out ?? entered) : null,
        })
        .run();
      orderIds.set(k, { id, customerId, equipmentId, number });
      bump('Ordens de serviço');

      const event = (
        atIso: string,
        kind: string,
        summary: string,
        userName: string | null,
        extra: Partial<typeof serviceOrderEvents.$inferInsert> = {},
      ) =>
        db
          .insert(serviceOrderEvents)
          .values({ id: newId(), orderId: id, at: atIso, userId: null, userName, kind, summary, deviceId: ctx.deviceId, ...extra })
          .run();
      event(entered, 'importacao', `OS importada do SHOficina. Situação lá: ${map.label}.`, ctx.userName, { toStatus: status });
      for (const h of (historyByOrder.get(k) ?? []).sort((a, b) =>
        String(when(a.DATA_CADASTRO)).localeCompare(String(when(b.DATA_CADASTRO))),
      )) {
        const text = str(h.DESCRICAO);
        if (!text) continue;
        const who = str(h.QUEM);
        event(when(h.DATA_CADASTRO) ?? entered, 'historico', who && who !== '-' ? `${text} (${who})` : text, str(h.USUARIO));
        bump('Registros de histórico');
      }
      for (const a of p.agendaByOrder.get(k) ?? []) {
        const d = when(a.dDATA);
        event(
          d ?? entered,
          'nota',
          `Agenda do SHOficina: ${str(a.COMPROMISSO) ?? ''} ${str(a.HORA) ? `às ${str(a.HORA)}` : ''} (${int(a.REALIZADO) ? 'realizado' : 'não realizado'}).`.replace(
            /\s+/g,
            ' ',
          ),
          'SHOficina',
        );
        bump('Compromissos da agenda (no histórico das OS)');
      }

      // itens
      const itemIds: { id: string; kind: 'servico' | 'produto'; name: string }[] = [];
      const addItem = (kind: 'servico' | 'produto', r: Row) => {
        const qty = Math.max(1, Math.round(num(r.QTD) || 1));
        const unit = kind === 'servico' ? cents(r.TOTAL) : cents(r.VALOR);
        const gross = unit * qty;
        const disc = Math.min(gross, cents(r.DESCONTO));
        const catalog =
          kind === 'servico' ? (serviceIds.get(code(r.COD_SERV)) ?? looseService) : (productIds.get(code(r.COD_PECA)) ?? looseProduct);
        const itemId = newId();
        const name = str(r.DESCRICAO) ?? (kind === 'servico' ? 'Serviço' : 'Peça');
        db.insert(serviceOrderItems)
          .values({
            id: itemId,
            ...stamp(
              when(kind === 'servico' ? r.INICIO : r.DIA) ?? entered,
              `sh:${kind === 'servico' ? 'os_servico' : 'os_peca'}:${code(r.CODIGO)}`,
            ),
            orderId: id,
            kind,
            serviceId: kind === 'servico' ? catalog : null,
            productId: kind === 'produto' ? catalog : null,
            name,
            catalogPriceCents: unit,
            quantity: qty,
            unitPriceCents: unit,
            discountType: 'valor',
            discountValue: disc,
            grossCents: gross,
            discountCents: disc,
            totalCents: gross - disc,
            unitCostCents: kind === 'produto' ? cents(r.CUSTO) || null : null,
          })
          .run();
        itemIds.push({ id: itemId, kind, name });
        bump(kind === 'servico' ? 'Serviços lançados nas OS' : 'Peças lançadas nas OS');
      };
      for (const r of servicesByOrder.get(k) ?? []) addItem('servico', r);
      for (const r of partsByOrder.get(k) ?? []) addItem('produto', r);

      // garantias: só OS entregues reparadas com data de garantia
      const until = when(o.GARANTIA);
      if (sit === '10' && until) {
        const start = dayOf(out ?? ready ?? entered);
        const end = dayOf(until);
        const days = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000));
        const targets = itemIds.length
          ? itemIds
          : [{ id: null as string | null, kind: 'outro' as const, name: `Serviço da OS nº ${number}` }];
        for (const it of targets) {
          warrantyNumber += 1;
          db.insert(warranties)
            .values({
              id: newId(),
              ...stamp(out ?? entered, `sh:garantia:${k}:${it.id ?? 'os'}`),
              number: warrantyNumber,
              customerId,
              equipmentId,
              orderId: id,
              orderItemId: it.id,
              itemKind: it.kind,
              description: it.name,
              startDate: start,
              days,
              endDate: end,
              terms,
              notes: 'Importada do SHOficina.',
              state: 'ativa',
            })
            .run();
          bump('Garantias');
        }
      }
    }
    raiseSeq(db, 'os', lastOrderNumber);
    raiseSeq(db, 'garantia', warrantyNumber);

    // --- recebimentos das OS (fora do caixa) ---
    for (const x of p.orderPayments) {
      const o = orderIds.get(x.orderCode);
      if (!o) continue;
      const requestId = `sh:conta:${code(x.conta.CODIGO)}`;
      if (db.select({ id: payments.id }).from(payments).where(eq(payments.requestId, requestId)).get()) continue;
      const order = p.orders.find((r) => code(r.CODIGO) === x.orderCode)!;
      const paidAt = x.settledNow
        ? (when(order.SAIDA) ?? when(x.conta.VENCIMENTO) ?? at)
        : (when(x.conta.DATA_PGTO) ?? when(x.conta.VENCIMENTO) ?? at);
      db.insert(payments)
        .values({
          id: newId(),
          ...stamp(paidAt, requestId),
          orderId: o.id,
          customerId: o.customerId,
          receiptNumber: nextSeq(db, 'recibo', maxOf(db, payments.receiptNumber)),
          requestId,
          amountCents: cents(x.conta.VALOR),
          paidAt,
          methodId: method.id,
          methodName: method.name,
          methodKind: method.kind,
          notes: joinNotes(
            'Importado do SHOficina.',
            x.settledNow && 'Estava em aberto no SHOficina; já recebido, conforme informado na migração.',
            str(x.conta.OBSERVACAO)?.split('\n')[0],
          ),
          receivedByName: 'SHOficina',
          status: 'valido',
        })
        .run();
      bump('Recebimentos de OS');
    }

    // --- contas e lançamentos avulsos ---
    const planName = new Map(t.PLANOS!.map((r) => [code(r.CODIGO), str(r.NOME) ?? '']));
    for (const b of p.bills) {
      const r = b.row;
      const requestId = `sh:${b.source}:${code(r.CODIGO)}`;
      if (db.select({ id: financeBills.id }).from(financeBills).where(eq(financeBills.requestId, requestId)).get()) continue;
      const plan_ = code(r.PLANO_CONTAS);
      const ref = str(r.REFERENCIA) ?? '';
      const category =
        b.kind === 'pagar'
          ? /^P\d/.test(ref)
            ? 'compra'
            : (EXPENSE_BY_PLAN[plan_] ?? 'despesa')
          : (INCOME_BY_PLAN[plan_] ?? (ref.startsWith('V') ? 'venda' : 'outra_receita'));
      const amount = b.source === 'caixa' ? cents(b.kind === 'pagar' ? r.DESPESA : r.RECEITA) : cents(r.VALOR);
      const date = b.source === 'caixa' ? when(r.DIA) : when(r.VENCIMENTO);
      const paidAt = b.paid ? (b.source === 'caixa' ? when(r.DIA) : (when(r.DATA_PGTO) ?? date)) : null;
      const obs = str(b.source === 'caixa' ? r.OBS : r.OBSERVACAO);
      const planLabel = planName.get(plan_);
      db.insert(financeBills)
        .values({
          id: newId(),
          ...stamp(date, requestId),
          number: nextSeq(db, 'conta', maxOf(db, financeBills.number)),
          kind: b.kind,
          description: (obs?.split('\n')[0] ?? planLabel ?? 'Lançamento do SHOficina').slice(0, 200),
          category,
          supplierId: null,
          customerId: b.source === 'conta' ? (customerIds.get(code(r.COD_CLIENTE)) ?? null) : null,
          amountCents: amount,
          dueDate: dayOf(date ?? at),
          status: b.paid ? 'pago' : 'aberto',
          paidAt,
          paidVia: b.paid ? 'conta' : null,
          paidMethodId: b.paid ? method.id : null,
          paidMethodKind: b.paid ? method.kind : null,
          paidMethodName: b.paid ? method.name : null,
          paidByName: b.paid ? 'SHOficina' : null,
          notes: joinNotes(
            'Importado do SHOficina.',
            planLabel && `Categoria no SHOficina: ${planLabel}.`,
            obs && obs.includes('\n') ? obs : null,
          ),
          requestId,
        })
        .run();
      bump(b.kind === 'pagar' ? (b.paid ? 'Despesas pagas' : 'Contas a pagar em aberto') : 'Receitas avulsas');
    }

    // --- arquivos (copiados depois, fora da transação) ---
    for (const f of s.files) {
      const info = parseShFileName(f.name);
      if (!info) {
        skipped.push({ label: `Arquivo ${f.name}`, quantity: 1, reason: 'Nome fora do padrão do SHOficina.' });
        continue;
      }
      const o = orderIds.get(String(info.orderNumber));
      if (!o) {
        skipped.push({ label: `Arquivo ${f.name}`, quantity: 1, reason: `OS nº ${info.orderNumber} não foi importada.` });
        continue;
      }
      const legacyId = `sh:arquivo:${f.name.toLowerCase()}`;
      const table = info.kind === 'foto' ? photos : orderAttachments;
      if (db.select({ id: table.id }).from(table).where(eq(table.legacyId, legacyId)).get()) continue;
      fileTasks.push({ kind: info.kind, file: f, orderId: o.id, orderNumber: o.number, equipmentId: o.equipmentId, legacyId });
    }
  });
  run();
  return {
    created: [...created].map(([label, quantity]) => ({ label, quantity })),
    skipped: skipped.filter((x) => x.quantity > 0),
    warnings,
    fileTasks,
    lastOrderNumber,
  };
}

/** Registra uma foto ou PDF já copiado para a pasta de dados. */
export function registerShFile(
  db: Db,
  task: ShFileTask,
  stored: {
    relativePath: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    width?: number;
    height?: number;
    thumbPath?: string;
    fileName?: string;
  },
  ctx: ShImportContext,
) {
  const at = ctx.now.toISOString();
  const base = {
    createdAt: at,
    updatedAt: at,
    createdBy: ctx.userId,
    updatedBy: ctx.userId,
    version: 1,
    originDeviceId: ctx.deviceId,
    legacyId: task.legacyId,
  };
  if (task.kind === 'foto')
    db.insert(photos)
      .values({
        id: newId(),
        ...base,
        equipmentId: task.equipmentId,
        serviceOrderId: task.orderId,
        category: 'outros',
        description: `Foto do SHOficina (${task.file.name})`,
        relativePath: stored.relativePath,
        thumbPath: stored.thumbPath ?? stored.relativePath,
        mimeType: stored.mimeType,
        width: stored.width ?? 0,
        height: stored.height ?? 0,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
      })
      .run();
  else
    db.insert(orderAttachments)
      .values({
        id: newId(),
        ...base,
        serviceOrderId: task.orderId,
        fileName: task.file.name,
        relativePath: stored.relativePath,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        description: 'PDF do SHOficina',
        createdByName: ctx.userName,
      })
      .run();
}

// ---------------- apagar dados de teste ----------------

/** Tabelas de movimento e cadastro apagadas para começar do zero (usuários, empresa e configurações ficam). */
const BUSINESS_TABLES = [
  'warranty_claims',
  'warranties',
  'technical_reports',
  'cash_movements',
  'payments',
  'cash_sessions',
  'stock_movements',
  'purchase_items',
  'purchases',
  'finance_bills',
  'service_order_items',
  'service_order_events',
  'order_attachments',
  'photos',
  'visual_inspections',
  'document_issues',
  'service_orders',
  'equipment',
  'customers',
  'services',
  'products',
  'suppliers',
  'change_log',
  'sequences',
];

/**
 * Apaga clientes, OS, financeiro, estoque e catálogo para importar num ENOVA zerado.
 * Faça backup antes. As travas do banco (triggers) são retiradas e recolocadas na mesma transação.
 */
export function wipeBusinessData(opened: OpenedDatabase): { deleted: Record<string, number> } {
  const { sqlite } = opened;
  const deleted: Record<string, number> = {};
  sqlite.pragma('foreign_keys = OFF');
  try {
    sqlite.transaction(() => {
      const triggers = sqlite.prepare("select name, sql from sqlite_master where type = 'trigger' and sql is not null").all() as {
        name: string;
        sql: string;
      }[];
      for (const tr of triggers) sqlite.exec(`DROP TRIGGER IF EXISTS "${tr.name.replace(/"/g, '""')}"`);
      const existing = new Set(
        (sqlite.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map((r) => r.name),
      );
      for (const table of BUSINESS_TABLES) if (existing.has(table)) deleted[table] = sqlite.prepare(`DELETE FROM "${table}"`).run().changes;
      // Formas de pagamento personalizadas saem; as padrão ficam.
      deleted.payment_methods = sqlite.prepare('DELETE FROM payment_methods WHERE built_in = 0').run().changes;
      for (const tr of triggers) sqlite.exec(tr.sql);
    })();
  } finally {
    sqlite.pragma('foreign_keys = ON');
  }
  return { deleted };
}
