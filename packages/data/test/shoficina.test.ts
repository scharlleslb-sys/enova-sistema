import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cashForecast } from '@enova/core';
import { importShOficina, parseShFileName, previewShOficina, wipeBusinessData, type ShSnapshot } from '../src';
import { MIGRATIONS, setup, withAdmin } from './helpers';

// Datas como o leitor do Access devolve: hora local de São Paulo marcada como UTC.
const d = (s: string) => new Date(`${s}Z`);

function snapshot(): ShSnapshot {
  return {
    files: [{ name: 'O0000101.Bmp', data: new Uint8Array([0xff, 0xd8, 0xff]) }],
    tables: {
      CLIENTES: [
        {
          CODIGO: 1,
          NOME: 'Maria Souza',
          CPF_CNPJ: '123.456.789-09',
          CELULAR: '(18) 99999-0000',
          SITUACAO: 0,
          CADASTRADO: d('2024-01-10T09:00:00'),
        },
        { CODIGO: 2, NOME: 'Loja ABC', CPF_CNPJ: '11.222.333/0001-81', SITUACAO: 1 },
      ],
      EQUIPAMENTOS: [{ CODIGO: 5, COD_CLIENTE: 1, DESCRICAO: 'NOTEBOOK', MARCA: 'Dell', SERIE: 'XYZ' }],
      ORDEMS: [
        // entregue, pagou menos que o total (desconto no pagamento), com garantia
        {
          CODIGO: 10,
          COD_CLIENTE: 1,
          COD_EQUIP: 5,
          SITUACAO: 10,
          ENTRADA: d('2025-03-01T10:00:00'),
          PRONTO: d('2025-03-05T10:00:00'),
          SAIDA: d('2025-03-06T15:00:00'),
          GARANTIA: d('2025-06-04T00:00:00'),
          DEFEITO: 'Não liga',
          LAUDO: 'Placa com curto.\n\nTrocado conector.',
          ACESSORIO: 'Carregador',
        },
        // cliente avisado, sem pagamento: entra na previsão
        {
          CODIGO: 11,
          COD_CLIENTE: 2,
          COD_EQUIP: 0,
          APARELHO: 'COMPUTADOR',
          MARCA: 'Positivo',
          SITUACAO: 9,
          ENTRADA: d('2026-12-01T10:00:00'),
          PRONTO: d('2026-12-10T10:00:00'),
        },
        // devolvido sem reparo, sem pagamento
        { CODIGO: 12, COD_CLIENTE: 1, COD_EQUIP: 5, SITUACAO: 11, ENTRADA: d('2025-04-01T10:00:00'), SAIDA: d('2025-04-03T10:00:00') },
        // conta a receber em aberto numa OS encerrada: já recebida
        { CODIGO: 13, COD_CLIENTE: 1, COD_EQUIP: 5, SITUACAO: 10, ENTRADA: d('2025-05-01T10:00:00'), SAIDA: d('2025-05-03T10:00:00') },
        // registro vazio
        { CODIGO: 75, COD_CLIENTE: 0, COD_EQUIP: 0, SITUACAO: 0 },
      ],
      OS_SERVICOS: [
        { CODIGO: 1, OS_NUM: 10, DESCRICAO: 'Reparo de placa', TOTAL: 300, QTD: 1, COD_SERV: 99, INICIO: d('2025-03-02T10:00:00') },
        { CODIGO: 2, OS_NUM: 11, DESCRICAO: 'Formatação', TOTAL: 150, QTD: 1, COD_SERV: 99 },
        { CODIGO: 3, OS_NUM: 12, DESCRICAO: 'Troca de tela', TOTAL: 500, QTD: 1, COD_SERV: 0 },
        { CODIGO: 4, OS_NUM: 13, DESCRICAO: 'Limpeza', TOTAL: 120, QTD: 1, COD_SERV: 99 },
      ],
      OS_PECAS: [
        { CODIGO: 1, COD_OS: 10, DESCRICAO: 'Conector DC', VALOR: 100, QTD: 1, CUSTO: 30, COD_PECA: 0, DIA: d('2025-03-02T10:00:00') },
      ],
      ORDEMS_CONTATO: [
        { CODIGO: 1, COD_ORDEM: 10, DESCRICAO: 'Abriu OS', QUEM: '-', USUARIO: 'Scharlles', DATA_CADASTRO: d('2025-03-01T10:00:00') },
      ],
      SERVICOS: [{ CODIGO: 99, DESCRICAO: 'Serviço geral', VALOR: 100, GRUPO: 'GERAL' }],
      ITENS: [{ CODIGO: 1, NUMERO: 'SSD240', NOME: 'SSD 240GB', CUSTO: 150, VENDA: 300, ESTOQUE_DISP: -1, ESTOQUE_MIN: 1 }],
      FORNECEDORES: [{ CODIGO: 1, RAZAO: 'Distribuidora X', CNPJ_CPF: '' }],
      CONTAS: [
        { CODIGO: 1, TIPO: 'R', PAGO: 'S', VALOR: 380, REFERENCIA: 'O10', DATA_PGTO: d('2025-03-06T15:00:00'), COD_CLIENTE: 1 },
        { CODIGO: 2, TIPO: 'R', PAGO: 'N', VALOR: 120, REFERENCIA: 'O13', VENCIMENTO: d('2025-05-03T10:00:00'), COD_CLIENTE: 1 },
        {
          CODIGO: 3,
          TIPO: 'P',
          PAGO: 'N',
          VALOR: 200,
          REFERENCIA: 'P1',
          PLANO_CONTAS: 0,
          VENCIMENTO: d('2027-01-10T00:00:00'),
          OBSERVACAO: 'Pedido de compra 1',
        },
      ],
      FCAIXA: [
        { CODIGO: 1, DIA: d('2025-03-10T12:00:00'), RECEITA: 0, DESPESA: 45.5, OBS: 'Almoço', PLANO_CONTAS: 7, COD_CONTA: '' },
        { CODIGO: 2, DIA: d('2025-03-06T15:00:00'), RECEITA: 380, DESPESA: 0, OBS: 'Pgto conta', PLANO_CONTAS: 4, COD_CONTA: 'R1' },
      ],
      PLANOS: [{ CODIGO: 7, NOME: 'Alimentação' }],
      OSPERSON: [{ TERMO_GARANTIA: 'Garantia de 90 dias.' }],
      SITUACOES: [],
      AGENDA: [{ CODIGO: 1, COMPROMISSO: 'Revisão', dDATA: d('2025-09-01T09:00:00'), OS_VINC: 10, REALIZADO: 0 }],
      ORCAS: [],
      VENDAS: [],
      FUNCIONARIOS: [],
    },
  };
}

describe('importação do SHOficina', () => {
  it('lê o padrão de nomes da pasta Fotos', () => {
    expect(parseShFileName('O0005351.Bmp')).toEqual({ orderNumber: 535, kind: 'foto' });
    expect(parseShFileName('Fotos/O00052001.pdf')).toEqual({ orderNumber: 520, kind: 'pdf' });
    expect(parseShFileName('outro.txt')).toBeNull();
  });

  it('importa com as regras combinadas, sem duplicar ao repetir', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const snap = snapshot();
    const preview = previewShOficina(env.opened.db, snap);
    expect(preview.counts.find((c) => c.label === 'Ordens de serviço')).toMatchObject({ source: 5, willImport: 4 });
    expect(preview.openOrders.map((o) => [o.number, o.balanceCents])).toEqual([[11, 15000]]);

    const ictx = { userId: ctx.userId, userName: ctx.userName, deviceId: env.deviceId, now: new Date('2026-12-15T15:00:00Z') };
    const res = importShOficina(env.opened, snap, ictx);
    expect(res.skipped.map((s) => s.label)).toEqual(['OS nº 75']);
    expect(res.lastOrderNumber).toBe(13);
    expect(res.fileTasks).toHaveLength(1);
    expect(res.warnings.join()).toContain('estoque -1');

    const sql = env.opened.sqlite;
    const os = (n: number) => sql.prepare('select * from service_orders where number = ?').get(n) as Record<string, unknown>;
    // OS 10: total 400, pago 380 → desconto 20, entregue, orçamento aprovado, laudo em HTML
    expect(os(10)).toMatchObject({
      status: 'entregue',
      general_discount_value: 2000,
      quote_status: 'aprovado',
      entered_at: '2025-03-01T13:00:00.000Z',
    });
    expect(os(10).diagnosis).toBe('<p>Placa com curto.</p><p>Trocado conector.</p>');
    expect(String(os(10).notes)).toContain('Acessórios: Carregador');
    // OS 12: devolvida sem reparo, sem pagamento → Recusada, quitada por desconto, sem garantia
    expect(os(12)).toMatchObject({
      status: 'recusada',
      quote_status: 'recusado',
      general_discount_value: 50000,
      delivery_opinion: null,
      cancel_reason: 'Orçamento recusado no SHOficina (equipamento devolvido sem reparo).',
    });
    expect(sql.prepare('select count(*) n from warranties where order_id = ?').get(os(12).id)).toEqual({ n: 0 });
    // OS 10: garantia por item, até a data do SHOficina
    const w = sql.prepare('select * from warranties where order_id = ? order by description').all(os(10).id) as Record<string, unknown>[];
    expect(w.map((x) => [x.description, x.start_date, x.end_date, x.terms])).toEqual([
      ['Conector DC', '2025-03-06', '2025-06-04', 'Garantia de 90 dias.'],
      ['Reparo de placa', '2025-03-06', '2025-06-04', 'Garantia de 90 dias.'],
    ]);
    // Peça avulsa guarda o custo no item
    expect(sql.prepare("select unit_cost_cents from service_order_items where name = 'Conector DC'").get()).toEqual({
      unit_cost_cents: 3000,
    });
    // Pagamentos: forma "Não informada", fora do caixa; a conta em aberto da OS 13 entra como recebida
    const pays = sql.prepare('select amount_cents, method_name, cash_session_id from payments order by amount_cents').all();
    expect(pays).toEqual([
      { amount_cents: 12000, method_name: 'Não informada (SHOficina)', cash_session_id: null },
      { amount_cents: 38000, method_name: 'Não informada (SHOficina)', cash_session_id: null },
    ]);
    expect(sql.prepare('select count(*) n from cash_movements').get()).toEqual({ n: 0 });
    // Financeiro: despesa do caixa (sem conta) e conta a pagar em aberto; o lançamento R1 não duplica o pagamento
    const bills = sql.prepare('select kind, category, status, amount_cents from finance_bills order by amount_cents').all();
    expect(bills).toEqual([
      { kind: 'pagar', category: 'despesa', status: 'pago', amount_cents: 4550 },
      { kind: 'pagar', category: 'compra', status: 'aberto', amount_cents: 20000 },
    ]);
    // Previsão de entrada: só a OS 11
    const f = await env.uow.run((repos) => cashForecast(repos));
    expect(f.items.map((i) => [i.orderNumber, i.balanceCents])).toEqual([[11, 15000]]);
    // Histórico e agenda
    expect(sql.prepare("select count(*) n from service_order_events where kind in ('historico','nota','importacao')").get()).toEqual({
      n: 4 + 1 + 1,
    });
    // Próxima OS continua do maior número
    expect(sql.prepare("select last_value from sequences where name = 'os'").get()).toEqual({ last_value: 13 });

    // Abrir o caixa depois da importação não puxa os recebimentos antigos (caixa começa zerado)
    await env.cash.open(ctx, { openingCashCents: 0, note: null });
    expect(sql.prepare('select count(*) n from cash_movements').get()).toEqual({ n: 0 });
    expect(sql.prepare('select count(*) n from payments where cash_session_id is not null').get()).toEqual({ n: 0 });

    const again = importShOficina(env.opened, snap, ictx);
    expect(again.created).toEqual([]);
    expect(sql.prepare('select count(*) n from service_orders').get()).toEqual({ n: 4 });
  });

  it('apaga os dados de teste mantendo usuários e as travas do banco', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    importShOficina(env.opened, snapshot(), { userId: ctx.userId, userName: ctx.userName, deviceId: env.deviceId, now: new Date() });
    const triggersBefore = env.opened.sqlite.prepare("select count(*) n from sqlite_master where type='trigger'").get();
    wipeBusinessData(env.opened);
    const sql = env.opened.sqlite;
    for (const t of ['customers', 'service_orders', 'payments', 'finance_bills', 'warranties', 'service_order_events'])
      expect(sql.prepare(`select count(*) n from ${t}`).get()).toEqual({ n: 0 });
    expect((sql.prepare('select count(*) n from users').get() as { n: number }).n).toBe(1);
    expect(sql.prepare("select count(*) n from sqlite_master where type='trigger'").get()).toEqual(triggersBefore);
    expect(() =>
      sql.prepare("insert into service_order_events (id, order_id, at, kind, summary, device_id) values ('a','b','c','d','e','f')").run(),
    ).toThrow();
  });
});

describe('correção do caixa em bancos já importados', () => {
  it('a migration 0013 tira os recebimentos do SHOficina de um caixa aberto', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    importShOficina(env.opened, snapshot(), { userId: ctx.userId, userName: ctx.userName, deviceId: env.deviceId, now: new Date() });
    const sql = env.opened.sqlite;
    // Simula o que a versão 0.3.0 fazia: a abertura puxava os recebimentos importados.
    sql.exec("UPDATE payments SET legacy_id = NULL WHERE legacy_id LIKE 'sh:%'");
    await env.cash.open(ctx, { openingCashCents: 0, note: null });
    expect((sql.prepare('select count(*) n from cash_movements').get() as { n: number }).n).toBe(2);
    sql.exec("UPDATE payments SET legacy_id = 'sh:conta:' || receipt_number");
    const migration = readFileSync(join(MIGRATIONS, '0013_caixa_sem_historico.sql'), 'utf8');
    for (const stmt of migration.split('--> statement-breakpoint')) sql.exec(stmt);
    expect(sql.prepare('select count(*) n from cash_movements').get()).toEqual({ n: 0 });
    expect(sql.prepare('select count(*) n from payments where cash_session_id is not null').get()).toEqual({ n: 0 });
    expect(() => sql.prepare('delete from cash_sessions').run()).toThrow();
  });
});

describe('OS recusadas do SHOficina', () => {
  it('a migration 0014 passa as devolvidas sem pagamento de Entregue para Recusada', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    importShOficina(env.opened, snapshot(), { userId: ctx.userId, userName: ctx.userName, deviceId: env.deviceId, now: new Date() });
    const sql = env.opened.sqlite;
    // Como a 0.3.x gravava: entregue com parecer "Devolvido sem reparo."
    sql.exec(
      "UPDATE service_orders SET status = 'entregue', delivered_at = cancelled_at, delivery_opinion = 'Devolvido sem reparo.', cancelled_at = NULL, cancel_reason = NULL WHERE status = 'recusada'",
    );
    const migration = readFileSync(join(MIGRATIONS, '0014_os_recusadas_canceladas.sql'), 'utf8');
    for (const stmt of migration.split('--> statement-breakpoint')) sql.exec(stmt);
    expect(sql.prepare('select status, cancel_reason, delivered_at from service_orders where number = 12').get()).toEqual({
      status: 'recusada',
      cancel_reason: 'Orçamento recusado no SHOficina (devolvido sem reparo).',
      delivered_at: null,
    });
    // OS paga continua Entregue
    expect(sql.prepare('select status from service_orders where number = 10').get()).toEqual({ status: 'entregue' });
  });
});
