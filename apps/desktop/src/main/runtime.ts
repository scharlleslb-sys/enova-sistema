import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  AuditService,
  AuthService,
  CompanyService,
  CustomerService,
  DashboardService,
  EquipmentService,
  OrderService,
  CatalogService,
  PaymentService,
  CashService,
  StockService,
  FinanceService,
  AftersalesService,
  ReportsService,
  DocumentService,
  SettingsService,
  TextsService,
  UserService,
  newId,
  systemClock,
} from '@enova/core';
import {
  appliedMigrationCount,
  ensureDeviceId,
  expectedSchemaVersion,
  lastVerifiedBackupAt,
  openDatabase,
  pendingMigrations,
  recordBackup,
  runMigrations,
  SqliteUnitOfWork,
  type OpenedDatabase,
} from '@enova/data';
import { createBackup } from '@enova/backup';
import { databasePath, ensureDataFolders, migrationsFolder } from './config';
import { log } from './log';
import { DataFolderStorage, ElectronPdfRenderer, ViaCepLookup } from './adapters';

export interface Runtime {
  dataDir: string;
  opened: OpenedDatabase;
  uow: SqliteUnitOfWork;
  deviceId: string;
  schemaVersion: string;
  appVersion: string;
  auth: AuthService;
  users: UserService;
  settings: SettingsService;
  texts: TextsService;
  audit: AuditService;
  company: CompanyService;
  documents: DocumentService;
  dashboard: DashboardService;
  customers: CustomerService;
  equipment: EquipmentService;
  orders: OrderService;
  catalog: CatalogService;
  payments: PaymentService;
  cash: CashService;
  stock: StockService;
  finance: FinanceService;
  aftersales: AftersalesService;
  reports: ReportsService;
  files: DataFolderStorage;
  cep: ViaCepLookup;
  close(): void;
}

/**
 * Abre a pasta de dados e o banco. Antes de aplicar uma atualização do banco
 * (migration) em uma base existente, faz um backup automático.
 */
export async function startRuntime(dataDir: string): Promise<Runtime> {
  ensureDataFolders(dataDir);
  const file = databasePath(dataDir);
  const isNew = !existsSync(file);
  const opened = openDatabase(file);
  const migrations = migrationsFolder();
  const appVersion = app.getVersion();

  const pending = pendingMigrations(opened.sqlite, migrations);
  if (pending > 0 && !isNew && appliedMigrationCount(opened.sqlite) > 0) {
    log.info(`Aplicando ${pending} atualização(ões) do banco; fazendo backup antes.`);
    const deviceId = ensureDeviceId(opened.sqlite, newId);
    const b = await createBackup({
      sqlite: opened.sqlite,
      dataDir,
      destinationDir: join(dataDir, 'Backups'),
      kind: 'pre_migracao',
      appVersion,
      schemaVersion: 'anterior',
      deviceId,
      createdBy: null,
      note: `Backup automático antes de atualizar o banco (${pending} alteração(ões)).`,
    });
    runMigrations(opened, migrations);
    recordBackup(opened.db, {
      id: newId(),
      filePath: b.filePath,
      createdAt: new Date(),
      createdBy: null,
      kind: 'pre_migracao',
      sizeBytes: b.sizeBytes,
      verified: b.inspect.valid,
      note: b.manifest.note,
      manifest: b.manifest,
    });
  } else {
    runMigrations(opened, migrations);
  }

  const deviceId = ensureDeviceId(opened.sqlite, newId);
  const uow = new SqliteUnitOfWork(opened);
  const clock = systemClock;
  const files = new DataFolderStorage(dataDir);
  const company = new CompanyService(uow, clock, files);
  const documents = new DocumentService(uow, clock, files, new ElectronPdfRenderer(), company);
  const equipment = new EquipmentService(uow, clock, files, documents);
  return {
    files,
    cep: new ViaCepLookup(),
    company,
    documents,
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
    dashboard: new DashboardService(uow, clock, { lastVerifiedBackupAt: async () => lastVerifiedBackupAt(opened.db) }),
    dataDir,
    opened,
    uow,
    deviceId,
    schemaVersion: expectedSchemaVersion(migrations),
    appVersion,
    auth: new AuthService(uow, clock, deviceId),
    users: new UserService(uow, clock),
    settings: new SettingsService(uow, clock),
    texts: new TextsService(uow, clock),
    audit: new AuditService(uow),
    close: () => opened.close(),
  };
}
