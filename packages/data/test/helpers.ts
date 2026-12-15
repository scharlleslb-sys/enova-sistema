import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ATTACHMENT_TYPES } from '@enova/contracts';
import {
  errors,
  AuditService,
  AuthService,
  CompanyService,
  CustomerService,
  EquipmentService,
  OrderService,
  CatalogService,
  PaymentService,
  CashService,
  StockService,
  FinanceService,
  AftersalesService,
  ReportsService,
  DashboardService,
  DocumentService,
  SettingsService,
  TextsService,
  UserService,
  newId,
  type Clock,
  type FileStorage,
  type PdfRenderer,
} from '@enova/core';
import { ensureDeviceId, lastVerifiedBackupAt, openDatabase, runMigrations, SqliteUnitOfWork } from '../src';

/** Armazenamento em memória para testes. */
export class MemoryFiles implements FileStorage {
  files = new Map<string, Uint8Array>();
  async importImage(sourcePath: string, folder: string, baseName: string) {
    const bytes = new TextEncoder().encode(`imagem:${sourcePath}`);
    const relativePath = `${folder}/${baseName}.png`;
    this.files.set(relativePath, bytes);
    return {
      relativePath,
      mimeType: 'image/png',
      width: 400,
      height: 120,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
  async importPhoto(sourcePath: string, folder: string, baseName: string) {
    if (sourcePath.endsWith('.txt')) throw new Error('não é imagem');
    const bytes = new TextEncoder().encode(`foto:${sourcePath}`);
    const relativePath = `${folder}/${baseName}.jpg`;
    const thumbPath = `${folder}/${baseName}_mini.jpg`;
    this.files.set(relativePath, bytes);
    this.files.set(thumbPath, new TextEncoder().encode(`mini:${sourcePath}`));
    return {
      relativePath,
      thumbPath,
      mimeType: 'image/jpeg',
      width: 1600,
      height: 1200,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
  async readDataUrl(relativePath: string, mimeType: string) {
    const b = this.files.get(relativePath);
    return b ? `data:${mimeType};base64,${Buffer.from(b).toString('base64')}` : null;
  }
  async writeFile(relativePath: string, content: Uint8Array) {
    this.files.set(relativePath, content);
    return { sha256: createHash('sha256').update(content).digest('hex') };
  }
  async exists(relativePath: string) {
    return this.files.has(relativePath);
  }
  async importFile(sourcePath: string, folder: string, baseName: string) {
    const ext = sourcePath.slice(sourcePath.lastIndexOf('.')).toLowerCase();
    const mimeType = ATTACHMENT_TYPES[ext];
    if (!mimeType) throw errors.validation('Anexe arquivos PDF, Word (DOC/DOCX), Excel (XLS/XLSX), ODT ou TXT.');
    const bytes = new TextEncoder().encode(`arquivo:${sourcePath}`);
    const relativePath = `${folder}/${baseName}${ext}`;
    this.files.set(relativePath, bytes);
    const fileName = sourcePath.split(/[\\/]/).pop()!;
    return { relativePath, fileName, mimeType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
}

export class HtmlAsPdf implements PdfRenderer {
  last = '';
  async render(html: string) {
    this.last = html;
    return new TextEncoder().encode(html);
  }
}

export const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

export class FakeClock implements Clock {
  constructor(public current = new Date('2026-12-14T12:00:00.000Z')) {}
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export function setup(file = ':memory:') {
  const opened = openDatabase(file);
  runMigrations(opened, MIGRATIONS);
  const deviceId = ensureDeviceId(opened.sqlite, newId);
  const uow = new SqliteUnitOfWork(opened);
  const clock = new FakeClock();
  const files = new MemoryFiles();
  const pdf = new HtmlAsPdf();
  const company = new CompanyService(uow, clock, files);
  const documents = new DocumentService(uow, clock, files, pdf, company);
  const equipment = new EquipmentService(uow, clock, files, documents);
  return {
    customers: new CustomerService(uow, clock),
    equipment,
    orders: new OrderService(uow, clock, equipment, documents, files),
    catalog: new CatalogService(uow, clock, files),
    payments: new PaymentService(uow, clock, documents),
    cash: new CashService(uow, clock, documents),
    stock: new StockService(uow, clock),
    finance: new FinanceService(uow, clock, documents),
    aftersales: new AftersalesService(uow, clock, files, equipment, documents),
    reports: new ReportsService(uow, clock, files, documents),
    files,
    pdf,
    company,
    documents,
    dashboard: new DashboardService(uow, clock, {
      lastVerifiedBackupAt: async () => lastVerifiedBackupAt(opened.db),
    }),
    opened,
    uow,
    clock,
    deviceId,
    auth: new AuthService(uow, clock, deviceId),
    users: new UserService(uow, clock),
    texts: new TextsService(uow, clock),
    settings: new SettingsService(uow, clock),
    audit: new AuditService(uow),
  };
}

export type Env = ReturnType<typeof setup>;

export async function withAdmin(env: Env) {
  const issued = await env.auth.setupAdmin({
    name: 'Administrador',
    username: 'admin',
    email: 'admin@enova.com.br',
    password: 'Senha1234',
  });
  const { ctx } = await env.auth.resolve(issued.token);
  return { token: issued.token, ctx };
}
