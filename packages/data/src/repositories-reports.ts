import { sql, type SQL } from 'drizzle-orm';
import type { ReportQueries, ReportRange, ReportRow } from '@enova/core';
import type { Db } from './database';

/*
 * Consultas dos relatórios (Etapa 10). Só leitura, agregadas no SQLite.
 * Período: [from, to) em instantes ISO (UTC); datas de garantia usam os dias locais fromDay/toDay.
 */
export class SqliteReportQueries implements ReportQueries {
  constructor(private readonly db: Db) {}

  private all(q: SQL): ReportRow[] {
    return this.db.all<ReportRow>(q);
  }

  private opt(cond: unknown, part: SQL): SQL {
    return cond ? part : sql``;
  }

  async users() {
    return this.all(sql`SELECT id, name FROM users WHERE deleted_at IS NULL ORDER BY name`) as { id: string; name: string }[];
  }

  async serviceCategories() {
    return this.all(
      sql`SELECT DISTINCT category FROM services WHERE deleted_at IS NULL AND category IS NOT NULL AND category <> '' ORDER BY category`,
    ).map((r) => String(r.category));
  }

  async productCategories() {
    return this.all(
      sql`SELECT DISTINCT category FROM products WHERE deleted_at IS NULL AND category IS NOT NULL AND category <> '' ORDER BY category`,
    ).map((r) => String(r.category));
  }

  async orders(r: ReportRange) {
    return this.all(sql`
      SELECT o.id, o.number, o.entered_at AS enteredAt, COALESCE(o.delivered_at, o.cancelled_at) AS leftAt, o.status, c.name AS customer,
             e.type AS eqType, e.brand, e.model, u.name AS userName,
             (SELECT COALESCE(SUM(p.amount_cents), 0) FROM payments p WHERE p.order_id = o.id AND p.status = 'valido') AS paid
      FROM service_orders o
      JOIN customers c ON c.id = o.customer_id
      JOIN equipment e ON e.id = o.equipment_id
      LEFT JOIN users u ON u.id = o.created_by
      WHERE o.deleted_at IS NULL
      ${
        r.dateBy === 'saida'
          ? sql`AND COALESCE(o.delivered_at, o.cancelled_at) >= ${r.from} AND COALESCE(o.delivered_at, o.cancelled_at) < ${r.to}`
          : sql`AND o.entered_at >= ${r.from} AND o.entered_at < ${r.to}`
      }
      ${this.opt(r.customerId, sql`AND o.customer_id = ${r.customerId}`)}
      ${this.opt(r.userId, sql`AND o.created_by = ${r.userId}`)}
      ${this.opt(r.status, sql`AND o.status = ${r.status}`)}
      ORDER BY o.number`);
  }

  async customers(r: ReportRange) {
    return this.all(sql`
      SELECT * FROM (
        SELECT c.id, c.name, c.document, COALESCE(c.whatsapp, c.phone) AS phone, c.city, c.state, c.created_at AS createdAt,
          (SELECT COUNT(*) FROM service_orders o WHERE o.customer_id = c.id AND o.deleted_at IS NULL
             AND o.entered_at >= ${r.from} AND o.entered_at < ${r.to}) AS orders,
          (SELECT COALESCE(SUM(p.amount_cents), 0) FROM payments p WHERE p.customer_id = c.id AND p.status = 'valido'
             AND p.paid_at >= ${r.from} AND p.paid_at < ${r.to}) AS paid
        FROM customers c
        WHERE c.deleted_at IS NULL ${this.opt(r.customerId, sql`AND c.id = ${r.customerId}`)}
      ) x
      WHERE x.orders > 0 OR x.paid > 0 OR (x.createdAt >= ${r.from} AND x.createdAt < ${r.to})
      ORDER BY x.paid DESC, x.orders DESC, x.name`);
  }

  async equipment(r: ReportRange) {
    return this.all(sql`
      SELECT e.id, e.type, e.brand, e.model, e.serial_number AS serial, e.tag, c.name AS customer,
             COUNT(o.id) AS orders, MAX(o.entered_at) AS lastAt
      FROM equipment e
      JOIN customers c ON c.id = e.customer_id
      JOIN service_orders o ON o.equipment_id = e.id AND o.deleted_at IS NULL AND o.entered_at >= ${r.from} AND o.entered_at < ${r.to}
      WHERE e.deleted_at IS NULL ${this.opt(r.customerId, sql`AND e.customer_id = ${r.customerId}`)}
      GROUP BY e.id
      ORDER BY orders DESC, lastAt DESC`);
  }

  /** Itens das OS concluídas no período (sem canceladas), agrupados por serviço/produto. */
  async items(r: ReportRange, kind: 'servico' | 'produto') {
    return this.all(sql`
      SELECT i.name, COALESCE(NULLIF(i.category, ''), p.category, s.category) AS category,
             SUM(i.quantity) AS quantity, COUNT(DISTINCT i.order_id) AS orders, SUM(i.total_cents) AS total,
             SUM(COALESCE(
               (SELECT SUM(-m.quantity * COALESCE(m.unit_cost_cents, p.cost_cents, 0)) FROM stock_movements m
                 WHERE m.order_item_id = i.id AND m.kind IN ('uso_os', 'devolucao_os')),
               i.quantity * COALESCE(p.cost_cents, 0)
             )) AS cost
      FROM service_order_items i
      JOIN service_orders o ON o.id = i.order_id
      LEFT JOIN products p ON p.id = i.product_id
      LEFT JOIN services s ON s.id = i.service_id
      WHERE i.deleted_at IS NULL AND o.deleted_at IS NULL AND i.kind = ${kind}
        AND o.status <> 'cancelada' AND o.concluded_at IS NOT NULL
        AND o.concluded_at >= ${r.from} AND o.concluded_at < ${r.to}
        ${this.opt(r.userId, sql`AND o.created_by = ${r.userId}`)}
      GROUP BY COALESCE(i.service_id, i.product_id, i.name)
      ${this.opt(r.category, sql`HAVING category = ${r.category}`)}
      ORDER BY total DESC`);
  }

  async stock(r: ReportRange) {
    return this.all(sql`
      SELECT p.id, p.name, p.category, p.stock_qty AS stock, p.min_stock AS min, p.cost_cents AS cost,
        (SELECT COALESCE(SUM(m.quantity), 0) FROM stock_movements m WHERE m.product_id = p.id AND m.quantity > 0
           AND m.occurred_at >= ${r.from} AND m.occurred_at < ${r.to}) AS qin,
        (SELECT COALESCE(SUM(-m.quantity), 0) FROM stock_movements m WHERE m.product_id = p.id AND m.quantity < 0
           AND m.occurred_at >= ${r.from} AND m.occurred_at < ${r.to}) AS qout
      FROM products p
      WHERE p.deleted_at IS NULL AND p.active = 1 ${this.opt(r.category, sql`AND p.category = ${r.category}`)}
      ORDER BY p.name`);
  }

  async warranties(r: ReportRange) {
    return this.all(sql`
      SELECT w.id, w.number, w.description, w.start_date AS start, w.end_date AS end, w.state, c.name AS customer, o.number AS orderNumber,
        (SELECT COUNT(*) FROM warranty_claims k WHERE k.warranty_id = w.id) AS claims,
        (SELECT COUNT(*) FROM warranty_claims k WHERE k.warranty_id = w.id AND k.concluded_at IS NULL) AS openClaims
      FROM warranties w
      JOIN customers c ON c.id = w.customer_id
      LEFT JOIN service_orders o ON o.id = w.order_id
      WHERE w.deleted_at IS NULL AND w.start_date >= ${r.fromDay} AND w.start_date <= ${r.toDay}
      ${this.opt(r.customerId, sql`AND w.customer_id = ${r.customerId}`)}
      ORDER BY w.number`);
  }

  async techReports(r: ReportRange) {
    return this.all(sql`
      SELECT t.number, t.created_at AS createdAt, t.status, t.technician_name AS technician, c.name AS customer,
             e.type AS eqType, e.brand, e.model, o.number AS orderNumber
      FROM technical_reports t
      JOIN customers c ON c.id = t.customer_id
      JOIN equipment e ON e.id = t.equipment_id
      LEFT JOIN service_orders o ON o.id = t.order_id
      WHERE t.deleted_at IS NULL AND t.created_at >= ${r.from} AND t.created_at < ${r.to}
      ${this.opt(r.customerId, sql`AND t.customer_id = ${r.customerId}`)}
      ${this.opt(r.status, sql`AND t.status = ${r.status}`)}
      ORDER BY t.number`);
  }

  async cashSessions(r: ReportRange) {
    return this.all(sql`
      SELECT s.number, s.opened_at AS openedAt, s.closed_at AS closedAt, s.opened_by_name AS userName,
             s.opening_cash_cents AS opening, s.expected_cash_cents AS expected, s.counted_cash_cents AS counted, s.difference_cents AS difference,
        (SELECT COALESCE(SUM(m.amount_cents), 0) FROM cash_movements m WHERE m.session_id = s.id AND m.status = 'valido' AND m.direction = 'entrada') AS cin,
        (SELECT COALESCE(SUM(m.amount_cents), 0) FROM cash_movements m WHERE m.session_id = s.id AND m.status = 'valido' AND m.direction = 'saida') AS cout
      FROM cash_sessions s
      WHERE s.deleted_at IS NULL AND s.opened_at >= ${r.from} AND s.opened_at < ${r.to}
      ${this.opt(r.userId, sql`AND s.created_by = ${r.userId}`)}
      ORDER BY s.number`);
  }

  async payments(r: ReportRange) {
    return this.all(sql`
      SELECT p.paid_at AS paidAt, p.receipt_number AS receipt, o.number AS orderNumber, c.name AS customer, p.method_name AS method,
             p.amount_cents AS amount, p.fee_cents AS fee, p.received_by_name AS userName, p.status
      FROM payments p
      JOIN customers c ON c.id = p.customer_id
      LEFT JOIN service_orders o ON o.id = p.order_id
      WHERE p.paid_at >= ${r.from} AND p.paid_at < ${r.to}
      ${this.opt(r.customerId, sql`AND p.customer_id = ${r.customerId}`)}
      ${this.opt(r.userId, sql`AND p.created_by = ${r.userId}`)}
      ${this.opt(r.methodKind, sql`AND p.method_kind = ${r.methodKind}`)}
      ORDER BY p.paid_at`);
  }

  async productivity(r: ReportRange) {
    return this.all(sql`
      SELECT u.id, u.name,
        (SELECT COUNT(*) FROM service_orders o WHERE o.created_by = u.id AND o.deleted_at IS NULL
           AND o.entered_at >= ${r.from} AND o.entered_at < ${r.to}) AS opened,
        (SELECT COUNT(DISTINCT ev.order_id) FROM service_order_events ev WHERE ev.user_id = u.id AND ev.to_status = 'servico_concluido'
           AND ev.at >= ${r.from} AND ev.at < ${r.to}) AS concluded,
        (SELECT COUNT(DISTINCT ev.order_id) FROM service_order_events ev WHERE ev.user_id = u.id AND ev.to_status = 'entregue'
           AND ev.at >= ${r.from} AND ev.at < ${r.to}) AS delivered,
        (SELECT COUNT(*) FROM technical_reports t WHERE t.issued_by_name = u.name AND t.status = 'emitido'
           AND t.issued_at >= ${r.from} AND t.issued_at < ${r.to}) AS reports,
        (SELECT COUNT(*) FROM payments p WHERE p.created_by = u.id AND p.status = 'valido'
           AND p.paid_at >= ${r.from} AND p.paid_at < ${r.to}) AS payments,
        (SELECT COALESCE(SUM(p.amount_cents), 0) FROM payments p WHERE p.created_by = u.id AND p.status = 'valido'
           AND p.paid_at >= ${r.from} AND p.paid_at < ${r.to}) AS received
      FROM users u
      WHERE u.deleted_at IS NULL ${this.opt(r.userId, sql`AND u.id = ${r.userId}`)}
      ORDER BY u.name`);
  }
}
