import type {
  AssetKind,
  CompanyInput,
  CustomerInput,
  EquipmentInput,
  EquipmentType,
  InspectionInput,
  ItemKind,
  OsEventKind,
  OsItemValues,
  OsStatusKey,
  Permission,
  PhotoCategory,
  ProductInput,
  Role,
  ServiceInput,
  DiscountType,
  QuoteStatus,
  ApprovalChannel,
  PaymentKind,
  CashMovementKind,
  CashOutCategory,
  StockMovementKind,
  BillKind,
  BillStatus,
  BillPaidVia,
  TechReportInput,
  TechReportStatus,
  WarrantyItemKind,
  ClaimVerdict,
  SupplierInput,
} from '@enova/contracts';

/*
 * Interfaces de acesso a dados. As regras de negócio dependem só delas;
 * hoje são implementadas com SQLite (packages/data) e no futuro com PostgreSQL.
 * Todas são assíncronas para servir aos dois bancos.
 */

export interface AuditMeta {
  /** Usuário responsável pela alteração (null = sistema). */
  actorId: string | null;
  deviceId: string;
  at: Date;
}

export interface UserRecord {
  id: string;
  name: string;
  username: string;
  email: string | null;
  passwordHash: string;
  role: Role;
  permissions: Permission[];
  blocked: boolean;
  blockedReason: string | null;
  mustChangePassword: boolean;
  failedAttempts: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export type NewUser = Pick<
  UserRecord,
  'id' | 'name' | 'username' | 'email' | 'passwordHash' | 'role' | 'permissions' | 'mustChangePassword'
>;

export type UserPatch = Partial<
  Pick<
    UserRecord,
    | 'name'
    | 'username'
    | 'email'
    | 'passwordHash'
    | 'role'
    | 'permissions'
    | 'blocked'
    | 'blockedReason'
    | 'mustChangePassword'
    | 'failedAttempts'
    | 'lockedUntil'
    | 'lastLoginAt'
  >
>;

export interface UserRepository {
  count(): Promise<number>;
  findById(id: string): Promise<UserRecord | null>;
  findByLogin(login: string): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  list(options: { includeBlocked: boolean }): Promise<UserRecord[]>;
  countActiveAdmins(): Promise<number>;
  insert(user: NewUser, meta: AuditMeta): Promise<UserRecord>;
  /** Atualiza e incrementa a versão. `track=false` para campos técnicos (tentativas de login). */
  update(id: string, patch: UserPatch, meta: AuditMeta, track?: boolean): Promise<UserRecord>;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
  lastActivityAt: Date;
  keepConnected: boolean;
  locked: boolean;
  revokedAt: Date | null;
  deviceId: string;
}

export interface SessionRepository {
  insert(session: SessionRecord): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  update(id: string, patch: Partial<Pick<SessionRecord, 'lastActivityAt' | 'locked' | 'revokedAt' | 'expiresAt'>>): Promise<void>;
  revokeAllForUser(userId: string, at: Date): Promise<void>;
}

export interface AuditEntry {
  id: string;
  at: Date;
  userId: string | null;
  userName: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  summary: string;
  details: unknown;
  deviceId: string;
}

export interface AuditRepository {
  insert(entry: AuditEntry): Promise<void>;
  /** Histórico de um conjunto de registros (ex.: cliente e seus equipamentos), mais recentes primeiro. */
  listForEntities(refs: { entity: string; entityId: string }[], limit: number): Promise<AuditEntry[]>;
  list(filter: { limit: number; offset: number; userId?: string; action?: string }): Promise<{ items: AuditEntry[]; total: number }>;
}

export interface SettingsRepository {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, meta: AuditMeta): Promise<void>;
}

export interface CompanyRecord extends CompanyInput {
  id: string;
  updatedAt: Date;
  version: number;
}

export interface AssetRecord {
  id: string;
  kind: AssetKind;
  relativePath: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
  active: boolean;
  updatedAt: Date;
}

export interface CompanyRepository {
  getCurrent(): Promise<CompanyRecord | null>;
  insert(id: string, data: CompanyInput, meta: AuditMeta): Promise<CompanyRecord>;
  update(id: string, data: CompanyInput, meta: AuditMeta): Promise<CompanyRecord>;
  activeAssets(): Promise<AssetRecord[]>;
  insertAsset(asset: Omit<AssetRecord, 'updatedAt' | 'active'>, meta: AuditMeta): Promise<AssetRecord>;
  deactivateAssets(kind: AssetKind, meta: AuditMeta): Promise<void>;
}

export interface DocumentIssueRecord {
  id: string;
  docType: string;
  title: string;
  entity: string | null;
  entityId: string | null;
  issuedAt: Date;
  issuedBy: string | null;
  companySnapshot: unknown;
  relativePath: string;
  sha256: string;
  deviceId: string;
}

export interface DocumentIssueRepository {
  insert(record: DocumentIssueRecord): Promise<void>;
  findById(id: string): Promise<DocumentIssueRecord | null>;
}

// ---------- Etapa 3 ----------

export interface CustomerRecord extends CustomerInput {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CustomerRepository {
  findById(id: string): Promise<CustomerRecord | null>;
  search(q: { query?: string; limit: number; offset: number }): Promise<{
    items: (CustomerRecord & { equipmentCount: number })[];
    total: number;
  }>;
  /** Clientes ativos com o mesmo documento, telefone/WhatsApp, e-mail ou nome. */
  findSimilar(q: {
    excludeId?: string;
    nameSearch?: string;
    document?: string | null;
    phones: string[];
    email?: string | null;
  }): Promise<CustomerRecord[]>;
  insert(id: string, data: CustomerInput, meta: AuditMeta): Promise<CustomerRecord>;
  /** Atualiza só se a versão conferir. Devolve null se outro usuário alterou antes. */
  update(id: string, expectedVersion: number, data: CustomerInput, meta: AuditMeta): Promise<CustomerRecord | null>;
  softDelete(id: string, meta: AuditMeta): Promise<void>;
  countEquipment(id: string): Promise<number>;
}

export interface EquipmentRecord extends EquipmentInput {
  id: string;
  customerName: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  photoCount: number;
}

export interface EquipmentRepository {
  findById(id: string): Promise<EquipmentRecord | null>;
  search(q: {
    query?: string;
    customerId?: string;
    type?: EquipmentType;
    limit: number;
    offset: number;
  }): Promise<{ items: EquipmentRecord[]; total: number }>;
  insert(id: string, data: EquipmentInput, meta: AuditMeta): Promise<EquipmentRecord>;
  update(id: string, expectedVersion: number, data: EquipmentInput, meta: AuditMeta): Promise<EquipmentRecord | null>;
  softDelete(id: string, meta: AuditMeta): Promise<void>;
  /** Todos os equipamentos que já foram do cliente, inclusive excluídos (para o histórico). */
  idsByCustomer(customerId: string): Promise<string[]>;
}

export interface InspectionRecord extends InspectionInput {
  id: string;
  serviceOrderId: string | null;
  inspectedAt: Date;
  inspectedBy: string | null;
  inspectedByName: string | null;
}

export interface InspectionRepository {
  insert(r: Omit<InspectionRecord, 'inspectedByName'>, meta: AuditMeta): Promise<void>;
  listByEquipment(equipmentId: string): Promise<InspectionRecord[]>;
  findByOrder(orderId: string): Promise<InspectionRecord | null>;
}

export interface PhotoRecord {
  id: string;
  equipmentId: string | null;
  serviceOrderId: string | null;
  category: PhotoCategory;
  description: string | null;
  relativePath: string;
  thumbPath: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
  replacesId: string | null;
  createdAt: Date;
  createdBy: string | null;
  createdByName: string | null;
  version: number;
}

export interface PhotoRepository {
  findById(id: string): Promise<PhotoRecord | null>;
  listByEquipment(equipmentId: string): Promise<PhotoRecord[]>;
  listByOrder(orderId: string): Promise<PhotoRecord[]>;
  insert(r: Omit<PhotoRecord, 'createdAt' | 'createdBy' | 'createdByName' | 'version'>, meta: AuditMeta): Promise<PhotoRecord>;
  update(id: string, patch: { category: PhotoCategory; description: string | null }, meta: AuditMeta): Promise<PhotoRecord>;
  softDelete(id: string, meta: AuditMeta): Promise<void>;
  softDeleteByEquipment(equipmentId: string, meta: AuditMeta): Promise<number>;
}

// ---------- Etapa 4: Ordens de Serviço ----------

export interface OrderRecord extends Partial<OrderQuoteFields> {
  id: string;
  number: number;
  customerId: string;
  equipmentId: string;
  status: OsStatusKey;
  enteredAt: Date;
  statusChangedAt: Date;
  reportedDefect: string;
  diagnosis: string | null;
  notes: string | null;
  /** Só para técnicos: nunca sai em PDF, relatório ou WhatsApp. */
  internalNotes?: string | null;
  nfseNumber?: string | null;
  nfseIssuedOn?: string | null;
  concludedAt: Date | null;
  deliveredAt: Date | null;
  deliveredTo: string | null;
  deliveryOpinion: string | null;
  evaluationFeeCents?: number | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

/** Orçamento guardado na OS (Etapa 6). */
export interface OrderQuoteFields {
  servicesDiscountType: DiscountType;
  servicesDiscountValue: number;
  productsDiscountType: DiscountType;
  productsDiscountValue: number;
  generalDiscountType: DiscountType;
  generalDiscountValue: number;
  quoteStatus: QuoteStatus;
  quoteDecidedAt: Date | null;
  quoteDecidedBy: string | null;
  quoteDecidedByName: string | null;
  quoteCustomerName: string | null;
  quoteChannel: ApprovalChannel | null;
  quoteNote: string | null;
  /** Formas/condições de pagamento do orçamento. */
  paymentTerms?: string | null;
  quoteDecidedTotalCents: number | null;
  /** Etapa 8: quando as peças saíram do estoque. */
  stockConsumedAt: Date | null;
}

export interface OrderRow extends OrderRecord {
  customerName: string;
  customerPhone: string | null;
  equipmentType: EquipmentType;
  equipmentBrand: string | null;
  equipmentModel: string | null;
  openedByName: string | null;
}

export type OrderPatch = Partial<
  Pick<
    OrderRecord,
    | 'status'
    | 'statusChangedAt'
    | 'reportedDefect'
    | 'diagnosis'
    | 'notes'
    | 'internalNotes'
    | 'nfseNumber'
    | 'nfseIssuedOn'
    | 'concludedAt'
    | 'deliveredAt'
    | 'deliveredTo'
    | 'deliveryOpinion'
    | 'evaluationFeeCents'
    | 'cancelledAt'
    | 'cancelReason'
    | 'paymentTerms'
  > &
    OrderQuoteFields
>;

export interface OrderEventRecord {
  id: string;
  orderId: string;
  at: Date;
  userId: string | null;
  userName: string | null;
  kind: OsEventKind;
  fromStatus: OsStatusKey | null;
  toStatus: OsStatusKey | null;
  summary: string;
  before: string | null;
  after: string | null;
  deviceId: string;
}

export interface OrderRepository {
  /** Próximo número de OS. Só pode ser chamado dentro de uma transação. */
  nextNumber(): Promise<number>;
  insert(r: Omit<OrderRecord, 'createdAt' | 'updatedAt' | 'version' | 'createdBy'>, meta: AuditMeta): Promise<OrderRecord>;
  findById(id: string): Promise<OrderRow | null>;
  search(q: {
    query?: string;
    statuses?: OsStatusKey[];
    customerId?: string;
    equipmentId?: string;
    staleBefore?: Date;
    periodFrom?: Date;
    periodBefore?: Date;
    periodBy?: 'entrada' | 'saida';
    limit: number;
    offset: number;
  }): Promise<{ items: OrderRow[]; total: number }>;
  update(id: string, expectedVersion: number, patch: OrderPatch, meta: AuditMeta): Promise<OrderRecord | null>;
  countByStatus(): Promise<Partial<Record<OsStatusKey, number>>>;
  /** OS com orçamento aprovado e não canceladas (para a previsão de entrada). */
  listQuoteApproved(): Promise<OrderRow[]>;
  /** OS concluídas (data de conclusão) no intervalo [from, to), exceto canceladas. */
  listConcludedBetween(from: Date, to: Date): Promise<OrderRow[]>;
  /** Marca quando as peças saíram do estoque (controle interno; não muda a versão da OS). */
  setStockConsumedAt(id: string, at: Date | null, meta: AuditMeta): Promise<void>;
  insertEvent(e: OrderEventRecord): Promise<void>;
  listEvents(orderId: string): Promise<OrderEventRecord[]>;
  /** Indicadores do painel (intervalos em UTC). */
  stats(q: { dayStart: Date; monthStart: Date; staleBefore: Date }): Promise<{
    enteredToday: number;
    concludedMonth: number;
    deliveredMonth: number;
    avgConclusionHours: number | null;
    staleOpen: number;
  }>;
}

/** Conjunto de repositórios disponível dentro de uma transação. */
export interface Repositories {
  users: UserRepository;
  sessions: SessionRepository;
  audit: AuditRepository;
  settings: SettingsRepository;
  company: CompanyRepository;
  documents: DocumentIssueRepository;
  customers: CustomerRepository;
  equipment: EquipmentRepository;
  inspections: InspectionRepository;
  photos: PhotoRepository;
  orders: OrderRepository;
  services: ServiceRepository;
  products: ProductRepository;
  orderItems: OrderItemRepository;
  paymentMethods: PaymentMethodRepository;
  payments: PaymentRepository;
  cashSessions: CashSessionRepository;
  cashMovements: CashMovementRepository;
  suppliers: SupplierRepository;
  stockMovements: StockMovementRepository;
  bills: BillRepository;
  purchases: PurchaseRepository;
  techReports: TechReportRepository;
  warranties: WarrantyRepository;
  reports: ReportQueries;
  attachments: AttachmentRepository;
}

export interface AttachmentRecord {
  id: string;
  serviceOrderId: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  description: string | null;
  createdByName: string | null;
  createdAt: Date;
}

export interface AttachmentRepository {
  insert(r: Omit<AttachmentRecord, 'createdAt'>, meta: AuditMeta): Promise<AttachmentRecord>;
  findById(id: string): Promise<AttachmentRecord | null>;
  listByOrder(orderId: string): Promise<AttachmentRecord[]>;
  softDelete(id: string, meta: AuditMeta): Promise<boolean>;
}

// ---------- Etapa 10: consultas dos relatórios ----------

export type ReportRow = Record<string, string | number | null>;

export interface ReportRange {
  /** Instantes ISO: [from, to). */
  from: string;
  to: string;
  /** Dias locais (inclusive), para datas sem hora. */
  fromDay: string;
  toDay: string;
  customerId?: string | null;
  userId?: string | null;
  status?: string | null;
  methodKind?: string | null;
  category?: string | null;
  dateBy?: 'entrada' | 'saida' | null;
}

export interface ReportQueries {
  users(): Promise<{ id: string; name: string }[]>;
  serviceCategories(): Promise<string[]>;
  productCategories(): Promise<string[]>;
  orders(r: ReportRange): Promise<ReportRow[]>;
  customers(r: ReportRange): Promise<ReportRow[]>;
  equipment(r: ReportRange): Promise<ReportRow[]>;
  items(r: ReportRange, kind: 'servico' | 'produto'): Promise<ReportRow[]>;
  stock(r: ReportRange): Promise<ReportRow[]>;
  warranties(r: ReportRange): Promise<ReportRow[]>;
  techReports(r: ReportRange): Promise<ReportRow[]>;
  cashSessions(r: ReportRange): Promise<ReportRow[]>;
  payments(r: ReportRange): Promise<ReportRow[]>;
  productivity(r: ReportRange): Promise<ReportRow[]>;
}

// ---------- Etapa 6: formas de pagamento e pagamentos ----------

export interface PaymentMethodRecord {
  id: string;
  name: string;
  kind: PaymentKind;
  active: boolean;
  builtIn: boolean;
  feeBp: number;
  settleDays: number;
  version: number;
}

export interface PaymentMethodRepository {
  list(includeInactive: boolean): Promise<PaymentMethodRecord[]>;
  findById(id: string): Promise<PaymentMethodRecord | null>;
  findByName(name: string): Promise<PaymentMethodRecord | null>;
  insert(r: Omit<PaymentMethodRecord, 'version' | 'feeBp' | 'settleDays'>, meta: AuditMeta): Promise<PaymentMethodRecord>;
  setFees(id: string, expectedVersion: number, feeBp: number, settleDays: number, meta: AuditMeta): Promise<PaymentMethodRecord | null>;
  setActive(id: string, expectedVersion: number, active: boolean, meta: AuditMeta): Promise<PaymentMethodRecord | null>;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  customerId: string;
  receiptNumber: number;
  requestId: string;
  amountCents: number;
  excessCents: number;
  paidAt: Date;
  methodId: string;
  methodName: string;
  methodKind: PaymentKind;
  notes: string | null;
  receivedBy: string | null;
  receivedByName: string | null;
  status: 'valido' | 'estornado';
  reversedAt: Date | null;
  reversedByName: string | null;
  reverseReason: string | null;
  cashSessionId: string | null;
  feeCents: number;
  availableOn: string | null;
  createdAt: Date;
  version: number;
}

export interface PaymentRepository {
  /** Próximo número de comprovante (dentro da transação). */
  nextReceiptNumber(): Promise<number>;
  insert(
    r: Omit<
      PaymentRecord,
      'status' | 'reversedAt' | 'reversedByName' | 'reverseReason' | 'createdAt' | 'version' | 'receivedBy' | 'cashSessionId'
    >,
    meta: AuditMeta,
  ): Promise<PaymentRecord>;
  findById(id: string): Promise<PaymentRecord | null>;
  findByRequestId(requestId: string): Promise<PaymentRecord | null>;
  listByOrder(orderId: string): Promise<PaymentRecord[]>;
  reverse(id: string, reason: string, byName: string | null, meta: AuditMeta): Promise<PaymentRecord | null>;
  /** Liga o pagamento ao caixa em que entrou (só uma vez). */
  attachToCash(id: string, sessionId: string, meta: AuditMeta): Promise<void>;
  /** Pagamentos válidos recebidos com o caixa fechado (ainda sem caixa). */
  listWithoutCash(): Promise<PaymentRecord[]>;
  /** Pagamentos (válidos e estornados) com data de pagamento em [from, to). */
  listPaidBetween(from: Date, to: Date): Promise<PaymentRecord[]>;
  /** Pagos antes de `to` que foram pagos a partir de `from` ou caem na conta a partir do dia `fromDay`. */
  listPaidOrSettlingBetween(from: Date, to: Date, fromDay: string): Promise<PaymentRecord[]>;
  /** Pagamentos válidos que ficam disponíveis na conta depois do dia informado (AAAA-MM-DD). */
  listAvailableAfter(day: string): Promise<PaymentRecord[]>;
}

// ---------- Etapa 7: caixa ----------

export interface CashSessionRecord {
  id: string;
  number: number;
  status: 'aberto' | 'fechado';
  openedAt: Date;
  openedBy: string | null;
  openedByName: string | null;
  openingCashCents: number;
  openingNote: string | null;
  closedAt: Date | null;
  closedByName: string | null;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  differenceCents: number | null;
  closingNote: string | null;
  reopenCount: number;
  lastReopenedAt: Date | null;
  lastReopenedByName: string | null;
  lastReopenReason: string | null;
  version: number;
}

export type CashSessionPatch = Partial<
  Pick<
    CashSessionRecord,
    | 'status'
    | 'closedAt'
    | 'closedByName'
    | 'expectedCashCents'
    | 'countedCashCents'
    | 'differenceCents'
    | 'closingNote'
    | 'reopenCount'
    | 'lastReopenedAt'
    | 'lastReopenedByName'
    | 'lastReopenReason'
  >
>;

export interface CashSessionRepository {
  nextNumber(): Promise<number>;
  insert(
    r: Omit<
      CashSessionRecord,
      | 'version'
      | 'status'
      | 'closedAt'
      | 'closedByName'
      | 'expectedCashCents'
      | 'countedCashCents'
      | 'differenceCents'
      | 'closingNote'
      | 'reopenCount'
      | 'lastReopenedAt'
      | 'lastReopenedByName'
      | 'lastReopenReason'
    >,
    meta: AuditMeta,
  ): Promise<CashSessionRecord>;
  findById(id: string): Promise<CashSessionRecord | null>;
  findOpen(): Promise<CashSessionRecord | null>;
  list(limit: number, offset: number): Promise<{ items: (CashSessionRecord & { inCents: number; outCents: number })[]; total: number }>;
  update(id: string, expectedVersion: number, patch: CashSessionPatch, meta: AuditMeta): Promise<CashSessionRecord | null>;
}

export interface CashMovementRecord {
  id: string;
  sessionId: string;
  requestId: string | null;
  kind: CashMovementKind;
  direction: 'entrada' | 'saida';
  category: CashOutCategory | null;
  amountCents: number;
  methodId: string | null;
  methodKind: PaymentKind;
  methodName: string;
  paymentId: string | null;
  receiptNumber: number | null;
  orderId: string | null;
  orderNumber: number | null;
  customerName: string | null;
  description: string | null;
  occurredAt: Date;
  userName: string | null;
  carriedOver: boolean;
  status: 'valido' | 'cancelado';
  cancelledAt: Date | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  billId: string | null;
}

export interface CashMovementRepository {
  insert(
    r: Omit<CashMovementRecord, 'status' | 'cancelledAt' | 'cancelledByName' | 'cancelReason' | 'billId'> & { billId?: string | null },
    meta: AuditMeta,
  ): Promise<CashMovementRecord>;
  findById(id: string): Promise<CashMovementRecord | null>;
  findByRequestId(requestId: string): Promise<CashMovementRecord | null>;
  findByPayment(paymentId: string, kind: 'entrada_os' | 'estorno_os'): Promise<CashMovementRecord | null>;
  listBySession(sessionId: string): Promise<CashMovementRecord[]>;
  /** Pagamentos estornados cuja entrada está em algum caixa, mas cujo estorno ainda não saiu de nenhum caixa. */
  listPendingReversalIds(): Promise<string[]>;
  /** Movimentações (válidas e canceladas) com data em [from, to). */
  listBetween(from: Date, to: Date): Promise<CashMovementRecord[]>;
  cancel(id: string, reason: string, byName: string | null, meta: AuditMeta): Promise<CashMovementRecord | null>;
}

// ---------- Etapa 5: serviços, produtos e itens da OS ----------

export interface CatalogQuery {
  query?: string;
  category?: string;
  status: 'ativos' | 'inativos' | 'todos';
  lowStockOnly?: boolean;
  negativeOnly?: boolean;
  limit: number;
  offset: number;
}

export interface ServiceRecord extends ServiceInput {
  id: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ServiceRepository {
  insert(r: Omit<ServiceRecord, 'version' | 'createdAt' | 'updatedAt'>, meta: AuditMeta): Promise<ServiceRecord>;
  findById(id: string): Promise<ServiceRecord | null>;
  search(q: CatalogQuery): Promise<{ items: ServiceRecord[]; total: number }>;
  update(id: string, expectedVersion: number, data: ServiceInput, meta: AuditMeta): Promise<ServiceRecord | null>;
  softDelete(id: string, meta: AuditMeta): Promise<void>;
  categories(): Promise<string[]>;
}

export interface ProductPhoto {
  photoPath: string | null;
  photoThumbPath: string | null;
  photoMime: string | null;
}

export interface ProductRecord extends ProductInput, ProductPhoto {
  id: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductRepository {
  insert(r: Omit<ProductRecord, 'version' | 'createdAt' | 'updatedAt'>, meta: AuditMeta): Promise<ProductRecord>;
  findById(id: string): Promise<ProductRecord | null>;
  /** Outro produto (não excluído) com o mesmo código interno ou código de barras. */
  findByCode(field: 'internalCode' | 'barcode', value: string, excludeId?: string): Promise<ProductRecord | null>;
  search(q: CatalogQuery): Promise<{ items: ProductRecord[]; total: number }>;
  update(id: string, expectedVersion: number, patch: Partial<ProductInput & ProductPhoto>, meta: AuditMeta): Promise<ProductRecord | null>;
  softDelete(id: string, meta: AuditMeta): Promise<void>;
  categories(): Promise<string[]>;
  countLowStock(): Promise<number>;
  /** Soma `delta` ao estoque (e grava o custo médio, se informado). Devolve o estoque novo. */
  applyStock(id: string, delta: number, newCostCents: number | null | undefined, meta: AuditMeta): Promise<number>;
  countNegativeStock(): Promise<number>;
  stockValueCents(): Promise<number>;
}

// ---------- Etapa 8: estoque e fornecedores ----------

export interface SupplierRecord extends SupplierInput {
  id: string;
  version: number;
  createdAt: Date;
}

export interface SupplierRepository {
  insert(r: Omit<SupplierRecord, 'version' | 'createdAt'>, meta: AuditMeta): Promise<SupplierRecord>;
  findById(id: string): Promise<SupplierRecord | null>;
  findByDocument(document: string, excludeId?: string): Promise<SupplierRecord | null>;
  list(q: { query?: string; includeInactive: boolean }): Promise<SupplierRecord[]>;
  update(id: string, expectedVersion: number, data: SupplierInput, meta: AuditMeta): Promise<SupplierRecord | null>;
}

export interface StockMovementRecord {
  id: string;
  productId: string;
  productName: string;
  kind: StockMovementKind;
  quantity: number;
  balanceAfter: number;
  unitCostCents: number | null;
  reason: string | null;
  requestId: string | null;
  supplierId: string | null;
  supplierName: string | null;
  orderId: string | null;
  orderNumber: number | null;
  orderItemId: string | null;
  purchaseId: string | null;
  occurredAt: Date;
  userName: string | null;
}

export interface StockMovementRepository {
  insert(r: Omit<StockMovementRecord, 'supplierName' | 'orderNumber'>, meta: AuditMeta): Promise<StockMovementRecord>;
  findByRequestId(requestId: string): Promise<StockMovementRecord | null>;
  list(q: { productId?: string; kind?: StockMovementKind; from?: Date; to?: Date; limit: number; offset: number }): Promise<{
    items: StockMovementRecord[];
    total: number;
  }>;
  /** Quanto de cada item da OS já saiu do estoque (soma das saídas menos devoluções), por item. */
  consumedByOrder(orderId: string): Promise<{ orderItemId: string; productId: string; productName: string; qty: number }[]>;
  /** Custo das peças que saíram do estoque para a OS (saídas − devoluções), pelo custo gravado na movimentação. */
  partsCostByOrder(orderId: string): Promise<{ costCents: number; movements: number }>;
  /** Peças lançadas em OS abertas que ainda não saíram do estoque, por produto. */
  reservedByProduct(productIds: string[]): Promise<Record<string, number>>;
}

export interface OrderItemRecord extends OsItemValues {
  id: string;
  orderId: string;
  kind: ItemKind;
  /** null = produto avulso (não vem do cadastro, não mexe no estoque). */
  catalogId: string | null;
  name: string;
  category: string | null;
  detail: string | null;
  warrantyDays: number | null;
  catalogPriceCents: number;
  grossCents: number;
  discountCents: number;
  totalCents: number;
  /** Custo unitário guardado no item (OS importadas); sem ele vale o custo do estoque/cadastro. */
  unitCostCents?: number | null;
  version: number;
  createdAt: Date;
  createdBy: string | null;
  createdByName: string | null;
}

export type OrderItemPatch = OsItemValues &
  Pick<OrderItemRecord, 'grossCents' | 'discountCents' | 'totalCents'> &
  Partial<Pick<OrderItemRecord, 'name' | 'category' | 'detail' | 'warrantyDays' | 'unitCostCents'>>;

export interface OrderItemRepository {
  insert(r: Omit<OrderItemRecord, 'version' | 'createdAt' | 'createdBy' | 'createdByName'>, meta: AuditMeta): Promise<OrderItemRecord>;
  findById(id: string): Promise<OrderItemRecord | null>;
  listByOrder(orderId: string): Promise<OrderItemRecord[]>;
  update(id: string, expectedVersion: number, patch: OrderItemPatch, meta: AuditMeta): Promise<OrderItemRecord | null>;
  softDelete(id: string, meta: AuditMeta): Promise<void>;
  /** Quantos itens (não removidos) usam cada cadastro. */
  usageCounts(kind: ItemKind, catalogIds: string[]): Promise<Record<string, number>>;
}

// ---------- Serviços externos (implementados fora do core) ----------

export interface StoredImage {
  relativePath: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
}

/** Guarda arquivos na pasta de dados. */
export interface FileStorage {
  /** Importa uma imagem (logo, assinatura, carimbo) sem distorcer; devolve os metadados. */
  importImage(sourcePath: string, folder: string, baseName: string): Promise<StoredImage>;
  /** Lê um arquivo da pasta de dados como data URL (para exibir ou embutir em documentos). */
  readDataUrl(relativePath: string, mimeType: string): Promise<string | null>;
  /** Importa uma fotografia (JPEG, reduzida se muito grande) e gera a miniatura. */
  importPhoto(sourcePath: string, folder: string, baseName: string): Promise<StoredImage & { thumbPath: string }>;
  /** Grava um arquivo gerado (ex.: PDF) e devolve o hash. */
  writeFile(relativePath: string, content: Uint8Array): Promise<{ sha256: string }>;
  /** Diz se já existe um arquivo nesse caminho da pasta de dados. */
  exists(relativePath: string): Promise<boolean>;
  /** Copia um documento (PDF, Word...) sem alterar; recusa tipo não aceito ou arquivo grande demais. */
  importFile(
    sourcePath: string,
    folder: string,
    baseName: string,
  ): Promise<{ relativePath: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string }>;
}

export interface CepLookup {
  lookup(cep: string): Promise<import('@enova/contracts').CepDTO | null>;
}

/** Converte HTML em PDF (no desktop, pelo Electron). */
export interface PdfRenderer {
  render(html: string): Promise<Uint8Array>;
}

/**
 * Executa um bloco dentro de uma transação. Se o bloco lançar erro, nada é gravado.
 * Operações financeiras e qualquer escrita com auditoria devem passar por aqui.
 */
export interface UnitOfWork {
  run<T>(fn: (repos: Repositories) => Promise<T>): Promise<T>;
  /** Acesso somente leitura fora de transação. */
  readonly read: Repositories;
}

// ---------- Etapa 8: financeiro ----------

export interface BillRecord {
  id: string;
  number: number;
  kind: BillKind;
  description: string;
  category: string;
  supplierId: string | null;
  supplierName: string | null;
  customerId: string | null;
  customerName: string | null;
  purchaseId: string | null;
  purchaseNumber: number | null;
  amountCents: number;
  dueDate: string;
  status: BillStatus;
  paidAt: Date | null;
  paidVia: BillPaidVia | null;
  paidMethodId: string | null;
  paidMethodKind: PaymentKind | null;
  paidMethodName: string | null;
  paidByName: string | null;
  cashMovementId: string | null;
  cancelledAt: Date | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  notes: string | null;
  requestId: string | null;
  createdAt: Date;
  version: number;
}

export interface BillData {
  kind: BillKind;
  description: string;
  category: string;
  supplierId: string | null;
  customerId: string | null;
  amountCents: number;
  dueDate: string;
  notes: string | null;
}

export interface BillRepository {
  nextNumber(): Promise<number>;
  insert(
    r: BillData & { id: string; number: number; purchaseId: string | null; requestId: string | null },
    meta: AuditMeta,
  ): Promise<BillRecord>;
  findById(id: string): Promise<BillRecord | null>;
  findByRequestId(requestId: string): Promise<BillRecord | null>;
  list(q: {
    kind?: BillKind;
    status: 'aberto' | 'vencido' | 'pago' | 'cancelado' | 'todos';
    today: string;
    query?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: BillRecord[]; total: number; totalCents: number }>;
  update(id: string, expectedVersion: number, data: BillData, meta: AuditMeta): Promise<BillRecord | null>;
  markPaid(
    id: string,
    expectedVersion: number,
    p: {
      paidAt: Date;
      via: BillPaidVia;
      methodId: string;
      methodKind: PaymentKind;
      methodName: string;
      byName: string | null;
      cashMovementId: string | null;
    },
    meta: AuditMeta,
  ): Promise<BillRecord | null>;
  /** Volta a conta para "em aberto" (o lançamento do caixa que a quitou foi cancelado). */
  reopen(id: string, meta: AuditMeta): Promise<void>;
  cancel(id: string, expectedVersion: number, reason: string, byName: string | null, meta: AuditMeta): Promise<BillRecord | null>;
  /** Contas quitadas fora do caixa com data de pagamento em [from, to). */
  listPaidOutsideCashBetween(from: Date, to: Date): Promise<BillRecord[]>;
  findByIds(ids: string[]): Promise<BillRecord[]>;
}

export interface PurchaseItemRecord {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCostCents: number;
  totalCents: number;
}

export interface PurchaseRecord {
  id: string;
  number: number;
  supplierId: string | null;
  supplierName: string | null;
  invoiceNumber: string | null;
  purchasedOn: string;
  totalCents: number;
  billId: string | null;
  status: 'registrada' | 'cancelada';
  notes: string | null;
  userName: string | null;
  cancelledAt: Date | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  requestId: string | null;
  createdAt: Date;
  version: number;
}

export interface PurchaseRepository {
  nextNumber(): Promise<number>;
  insert(
    r: Omit<PurchaseRecord, 'status' | 'cancelledAt' | 'cancelledByName' | 'cancelReason' | 'createdAt' | 'version'>,
    items: PurchaseItemRecord[],
    meta: AuditMeta,
  ): Promise<PurchaseRecord>;
  findById(id: string): Promise<PurchaseRecord | null>;
  findByRequestId(requestId: string): Promise<PurchaseRecord | null>;
  listItems(purchaseId: string): Promise<PurchaseItemRecord[]>;
  list(q: {
    query?: string;
    status: 'registrada' | 'cancelada' | 'todas';
    limit: number;
    offset: number;
  }): Promise<{ items: PurchaseRecord[]; total: number }>;
  setBill(id: string, billId: string, meta: AuditMeta): Promise<void>;
  cancel(id: string, expectedVersion: number, reason: string, byName: string | null, meta: AuditMeta): Promise<PurchaseRecord | null>;
}

// ---------- Etapa 9: laudos técnicos e garantias ----------

export interface TechReportRecord extends TechReportInput {
  id: string;
  number: number;
  status: TechReportStatus;
  customerName: string;
  orderNumber: number | null;
  issuedAt: Date | null;
  issuedByName: string | null;
  cancelledAt: Date | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  createdAt: Date;
  createdByName: string | null;
  updatedAt: Date;
  requestId: string | null;
  version: number;
}

export interface TechReportRepository {
  nextNumber(): Promise<number>;
  insert(
    r: TechReportInput & { id: string; number: number; createdByName: string | null; requestId: string | null },
    meta: AuditMeta,
  ): Promise<TechReportRecord>;
  findById(id: string): Promise<TechReportRecord | null>;
  findByRequestId(requestId: string): Promise<TechReportRecord | null>;
  list(q: {
    query?: string;
    status: TechReportStatus | 'todos';
    customerId?: string;
    equipmentId?: string;
    orderId?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: TechReportRecord[]; total: number }>;
  update(id: string, expectedVersion: number, data: TechReportInput, meta: AuditMeta): Promise<TechReportRecord | null>;
  issue(id: string, expectedVersion: number, byName: string | null, meta: AuditMeta): Promise<TechReportRecord | null>;
  cancel(id: string, expectedVersion: number, reason: string, byName: string | null, meta: AuditMeta): Promise<TechReportRecord | null>;
}

export interface WarrantyRecord {
  id: string;
  number: number;
  customerId: string;
  customerName: string;
  equipmentId: string | null;
  orderId: string | null;
  orderNumber: number | null;
  orderItemId: string | null;
  itemKind: WarrantyItemKind;
  description: string;
  startDate: string;
  days: number;
  endDate: string;
  terms: string | null;
  notes: string | null;
  state: 'ativa' | 'em_analise' | 'encerrada';
  openClaims: number;
  closedAt: Date | null;
  closedByName: string | null;
  closeReason: string | null;
  requestId: string | null;
  createdAt: Date;
  version: number;
}

export interface WarrantyClaimRecord {
  id: string;
  warrantyId: string;
  openedAt: Date;
  openedByName: string | null;
  complaint: string;
  analysis: string | null;
  verdict: ClaimVerdict | null;
  resolution: string | null;
  status: 'aberta' | 'concluida';
  concludedAt: Date | null;
  concludedByName: string | null;
}

export interface WarrantyData {
  itemKind: WarrantyItemKind;
  description: string;
  startDate: string;
  days: number;
  endDate: string;
  terms: string | null;
  notes: string | null;
}

export interface WarrantyRepository {
  nextNumber(): Promise<number>;
  insert(
    r: WarrantyData & {
      id: string;
      number: number;
      customerId: string;
      equipmentId: string | null;
      orderId: string | null;
      orderItemId: string | null;
      requestId: string | null;
    },
    meta: AuditMeta,
  ): Promise<WarrantyRecord>;
  findById(id: string): Promise<WarrantyRecord | null>;
  findByRequestId(requestId: string): Promise<WarrantyRecord | null>;
  existingItemIds(orderItemIds: string[]): Promise<string[]>;
  list(q: {
    query?: string;
    status: 'vigente' | 'vencendo' | 'vencida' | 'em_analise' | 'encerrada' | 'todas';
    today: string;
    alertUntil: string;
    customerId?: string;
    equipmentId?: string;
    orderId?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: WarrantyRecord[]; total: number }>;
  update(id: string, expectedVersion: number, data: WarrantyData, meta: AuditMeta): Promise<WarrantyRecord | null>;
  setState(
    id: string,
    state: WarrantyRecord['state'],
    close: { reason: string; byName: string | null } | null,
    meta: AuditMeta,
  ): Promise<WarrantyRecord>;
  /** Garantias ativas que vencem entre hoje e o dia informado (inclusive). */
  countExpiring(today: string, until: string): Promise<number>;
  countOpenClaims(): Promise<number>;
  insertClaim(
    r: Pick<WarrantyClaimRecord, 'id' | 'warrantyId' | 'openedAt' | 'openedByName' | 'complaint'>,
    meta: AuditMeta,
  ): Promise<WarrantyClaimRecord>;
  findClaim(id: string): Promise<WarrantyClaimRecord | null>;
  listClaims(warrantyId: string): Promise<WarrantyClaimRecord[]>;
  updateClaim(
    id: string,
    patch: Partial<Pick<WarrantyClaimRecord, 'analysis' | 'verdict' | 'resolution' | 'status' | 'concludedAt' | 'concludedByName'>>,
    meta: AuditMeta,
  ): Promise<WarrantyClaimRecord>;
}
