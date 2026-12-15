import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/*
 * Esquema do banco local (SQLite).
 * Regras: ids UUID em texto, datas ISO 8601 em UTC, valores em centavos (inteiro),
 * exclusão lógica (deleted_at) e versão por registro — tudo compatível com PostgreSQL.
 */

/** Colunas comuns a toda tabela de negócio (preparação para sincronização). */
const common = () => ({
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
  version: integer('version').notNull().default(1),
  deletedAt: text('deleted_at'),
  deletedBy: text('deleted_by'),
  originDeviceId: text('origin_device_id').notNull(),
  legacyId: text('legacy_id'),
});

export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const users = sqliteTable(
  'users',
  {
    ...common(),
    name: text('name').notNull(),
    username: text('username').notNull(),
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ['admin', 'funcionario'] }).notNull(),
    blocked: integer('blocked', { mode: 'boolean' }).notNull().default(false),
    blockedReason: text('blocked_reason'),
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedUntil: text('locked_until'),
    lastLoginAt: text('last_login_at'),
  },
  (t) => [
    uniqueIndex('users_username_uq').on(t.username),
    uniqueIndex('users_email_uq')
      .on(t.email)
      .where(sql`${t.email} is not null`),
  ],
);

export const userPermissions = sqliteTable(
  'user_permissions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    permission: text('permission').notNull(),
    grantedAt: text('granted_at').notNull(),
    grantedBy: text('granted_by'),
  },
  (t) => [uniqueIndex('user_permissions_uq').on(t.userId, t.permission)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    lastActivityAt: text('last_activity_at').notNull(),
    keepConnected: integer('keep_connected', { mode: 'boolean' }).notNull().default(false),
    locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
    revokedAt: text('revoked_at'),
    deviceId: text('device_id').notNull(),
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

/** Histórico de atividades (somente inserção). */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    at: text('at').notNull(),
    userId: text('user_id'),
    userName: text('user_name'),
    action: text('action').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    summary: text('summary').notNull(),
    detailsJson: text('details_json'),
    deviceId: text('device_id').notNull(),
  },
  (t) => [index('audit_at_idx').on(t.at), index('audit_user_idx').on(t.userId), index('audit_entity_idx').on(t.entity, t.entityId)],
);

/**
 * Registro de alterações por registro. Será a fila de envio da sincronização futura.
 * Nesta versão nada é enviado: synced_at fica sempre vazio.
 */
export const changeLog = sqliteTable(
  'change_log',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    op: text('op', { enum: ['insert', 'update', 'delete'] }).notNull(),
    version: integer('version').notNull(),
    changedAt: text('changed_at').notNull(),
    changedBy: text('changed_by'),
    deviceId: text('device_id').notNull(),
    payloadJson: text('payload_json').notNull(),
    syncedAt: text('synced_at'),
  },
  (t) => [
    uniqueIndex('change_log_id_uq').on(t.id),
    index('change_log_entity_idx').on(t.entity, t.entityId),
    index('change_log_pending_idx').on(t.syncedAt),
  ],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
  updatedBy: text('updated_by'),
  version: integer('version').notNull().default(1),
});

export const backupsHistory = sqliteTable(
  'backups_history',
  {
    id: text('id').primaryKey(),
    filePath: text('file_path').notNull(),
    createdAt: text('created_at').notNull(),
    createdBy: text('created_by'),
    kind: text('kind', {
      enum: ['manual', 'automatico', 'pre_migracao', 'pre_restauracao'],
    }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    verified: integer('verified', { mode: 'boolean' }).notNull().default(false),
    note: text('note'),
    manifestJson: text('manifest_json').notNull(),
  },
  (t) => [index('backups_created_idx').on(t.createdAt)],
);

/** Dados da Empresa (uma linha ativa). Alterações não mudam documentos já emitidos. */
export const companyProfile = sqliteTable('company_profile', {
  ...common(),
  legalName: text('legal_name').notNull(),
  tradeName: text('trade_name'),
  document: text('document'),
  stateRegistration: text('state_registration'),
  municipalRegistration: text('municipal_registration'),
  phone: text('phone'),
  whatsapp: text('whatsapp'),
  email: text('email'),
  website: text('website'),
  cep: text('cep'),
  street: text('street'),
  number: text('number'),
  complement: text('complement'),
  district: text('district'),
  city: text('city'),
  state: text('state'),
  country: text('country').notNull().default('Brasil'),
  businessHours: text('business_hours'),
  serviceDays: text('service_days'),
  defaultWarrantyDays: integer('default_warranty_days'),
  commercialNotes: text('commercial_notes'),
  documentMessage: text('document_message'),
  additionalInfo: text('additional_info'),
  brandColor: text('brand_color'),
  documentPreferencesJson: text('document_preferences_json').notNull(),
});

/** Imagens da empresa. Substituir cria um registro novo; o anterior fica inativo (histórico). */
export const companyAssets = sqliteTable(
  'company_assets',
  {
    ...common(),
    kind: text('kind', { enum: ['logo', 'assinatura', 'carimbo'] }).notNull(),
    relativePath: text('relative_path').notNull(),
    mimeType: text('mime_type').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [index('company_assets_kind_idx').on(t.kind, t.active)],
);

/**
 * Cada documento emitido (PDF), com cópia congelada dos dados da empresa no momento da emissão.
 * Somente inserção.
 */
export const documentIssues = sqliteTable(
  'document_issues',
  {
    id: text('id').primaryKey(),
    docType: text('doc_type').notNull(),
    title: text('title').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    issuedAt: text('issued_at').notNull(),
    issuedBy: text('issued_by'),
    companySnapshotJson: text('company_snapshot_json').notNull(),
    relativePath: text('relative_path').notNull(),
    sha256: text('sha256').notNull(),
    deviceId: text('device_id').notNull(),
  },
  (t) => [index('document_issues_entity_idx').on(t.entity, t.entityId), index('document_issues_type_idx').on(t.docType, t.issuedAt)],
);

// ---------------- Etapa 3: clientes, equipamentos, avaliação visual e fotografias ----------------

export const customers = sqliteTable(
  'customers',
  {
    ...common(),
    kind: text('kind', { enum: ['pf', 'pj'] }).notNull(),
    name: text('name').notNull(),
    document: text('document'),
    phone: text('phone'),
    whatsapp: text('whatsapp'),
    email: text('email'),
    cep: text('cep'),
    street: text('street'),
    number: text('number'),
    complement: text('complement'),
    district: text('district'),
    city: text('city'),
    state: text('state'),
    notes: text('notes'),
    /** Nome normalizado (minúsculas, sem acentos) para pesquisa e verificação de duplicidade. */
    nameSearch: text('name_search').notNull(),
  },
  (t) => [
    index('customers_name_idx').on(t.nameSearch),
    index('customers_document_idx').on(t.document),
    index('customers_phone_idx').on(t.phone),
    index('customers_whatsapp_idx').on(t.whatsapp),
  ],
);

export const equipment = sqliteTable(
  'equipment',
  {
    ...common(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    type: text('type', {
      enum: ['notebook', 'notebook_gamer', 'pc_office', 'pc_gamer', 'console', 'outro'],
    }).notNull(),
    brand: text('brand'),
    model: text('model'),
    serialNumber: text('serial_number'),
    tag: text('tag'),
    cpu: text('cpu'),
    ram: text('ram'),
    gpu: text('gpu'),
    storage: text('storage'),
    os: text('os'),
    /** Senha de acesso do equipamento (Windows, PIN), para o técnico. Não sai em documentos. */
    password: text('password'),
    notes: text('notes'),
    /** Marca, modelo, série e TAG normalizados para pesquisa. */
    searchText: text('search_text').notNull(),
  },
  (t) => [index('equipment_customer_idx').on(t.customerId), index('equipment_serial_idx').on(t.serialNumber)],
);

/**
 * Avaliação visual e estado físico. Somente o que foi observado é gravado.
 * service_order_id será preenchido quando a avaliação fizer parte da abertura de uma OS (Etapa 4).
 */
export const visualInspections = sqliteTable(
  'visual_inspections',
  {
    ...common(),
    equipmentId: text('equipment_id')
      .notNull()
      .references(() => equipment.id),
    serviceOrderId: text('service_order_id'),
    generalCondition: text('general_condition', {
      enum: ['excelente', 'bom', 'regular', 'ruim', 'danificado'],
    }).notNull(),
    itemsJson: text('items_json').notNull(),
    accessoriesJson: text('accessories_json').notNull(),
    notes: text('notes'),
  },
  (t) => [index('inspections_equipment_idx').on(t.equipmentId)],
);

/** Fotografias: arquivo na pasta Fotografias, aqui só caminho e metadados. */
export const photos = sqliteTable(
  'photos',
  {
    ...common(),
    equipmentId: text('equipment_id').references(() => equipment.id),
    serviceOrderId: text('service_order_id'),
    category: text('category', {
      enum: ['completo', 'tampa_carcaca', 'tela', 'teclado', 'base', 'conectores', 'avarias', 'outros'],
    }).notNull(),
    description: text('description'),
    relativePath: text('relative_path').notNull(),
    thumbPath: text('thumb_path').notNull(),
    mimeType: text('mime_type').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    /** Foto que esta substituiu (a anterior fica excluída logicamente, com o arquivo preservado). */
    replacesId: text('replaces_id'),
  },
  (t) => [index('photos_equipment_idx').on(t.equipmentId), index('photos_order_idx').on(t.serviceOrderId)],
);

/** Anexos da OS (PDF, Word, Excel, texto). O arquivo fica na pasta de dados; aqui só o caminho e os metadados. */
export const orderAttachments = sqliteTable(
  'order_attachments',
  {
    ...common(),
    serviceOrderId: text('service_order_id').notNull(),
    fileName: text('file_name').notNull(),
    relativePath: text('relative_path').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    description: text('description'),
    createdByName: text('created_by_name'),
  },
  (t) => [index('order_attachments_order_idx').on(t.serviceOrderId)],
);

// ---------------- Etapa 4: Ordens de Serviço ----------------

/**
 * Sequências numéricas (ex.: número da OS). Incrementadas dentro da mesma transação que grava o registro,
 * então nunca há número repetido nem pulado por erro. Com vários dispositivos, o servidor passará a emitir o número.
 */
export const sequences = sqliteTable('sequences', {
  name: text('name').primaryKey(),
  lastValue: integer('last_value').notNull(),
});

export const serviceOrders = sqliteTable(
  'service_orders',
  {
    ...common(),
    number: integer('number').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    equipmentId: text('equipment_id')
      .notNull()
      .references(() => equipment.id),
    status: text('status', {
      enum: [
        'aguardando_avaliacao',
        'em_avaliacao',
        'aguardando_aprovacao',
        'servico_em_andamento',
        'aguardando_peca',
        'em_testes',
        'servico_concluido',
        'cliente_avisado',
        'pronta_para_retirada',
        'entregue',
        'recusada',
        'cancelada',
      ],
    }).notNull(),
    enteredAt: text('entered_at').notNull(),
    statusChangedAt: text('status_changed_at').notNull(),
    reportedDefect: text('reported_defect').notNull(),
    diagnosis: text('diagnosis'),
    notes: text('notes'),
    /** Observações internas: só para técnicos, nunca saem em PDF, relatório ou WhatsApp. */
    internalNotes: text('internal_notes'),
    /** NFS-e emitida fora do sistema (Emissor Nacional): número e data informados à mão. */
    nfseNumber: text('nfse_number'),
    nfseIssuedOn: text('nfse_issued_on'),
    concludedAt: text('concluded_at'),
    deliveredAt: text('delivered_at'),
    deliveredTo: text('delivered_to'),
    /** Parecer técnico de entrega (Etapa 9). */
    deliveryOpinion: text('delivery_opinion'),
    cancelledAt: text('cancelled_at'),
    cancelReason: text('cancel_reason'),
    /** Taxa de avaliação cobrada quando o orçamento é recusado (OS Recusada). */
    evaluationFeeCents: integer('evaluation_fee_cents'),
    // Etapa 6: orçamento (descontos por grupo e geral, aprovação)
    servicesDiscountType: text('services_discount_type', {
      enum: ['valor', 'percentual'],
    })
      .notNull()
      .default('valor'),
    servicesDiscountValue: integer('services_discount_value').notNull().default(0),
    productsDiscountType: text('products_discount_type', {
      enum: ['valor', 'percentual'],
    })
      .notNull()
      .default('valor'),
    productsDiscountValue: integer('products_discount_value').notNull().default(0),
    generalDiscountType: text('general_discount_type', {
      enum: ['valor', 'percentual'],
    })
      .notNull()
      .default('valor'),
    generalDiscountValue: integer('general_discount_value').notNull().default(0),
    quoteStatus: text('quote_status', {
      enum: ['em_elaboracao', 'aprovado', 'recusado', 'alterado'],
    })
      .notNull()
      .default('em_elaboracao'),
    quoteDecidedAt: text('quote_decided_at'),
    quoteDecidedBy: text('quote_decided_by'),
    quoteDecidedByName: text('quote_decided_by_name'),
    quoteCustomerName: text('quote_customer_name'),
    quoteChannel: text('quote_channel', {
      enum: ['presencial', 'telefone', 'whatsapp', 'email', 'outro'],
    }),
    quoteNote: text('quote_note'),
    /** Formas/condições de pagamento combinadas no orçamento (texto livre; sai no PDF e no WhatsApp). */
    paymentTerms: text('payment_terms'),
    quoteDecidedTotalCents: integer('quote_decided_total_cents'),
    /** Quando as peças da OS saíram do estoque (Etapa 8). Depois disso, mudanças nas peças movimentam o estoque na hora. */
    stockConsumedAt: text('stock_consumed_at'),
  },
  (t) => [
    uniqueIndex('service_orders_number_uq').on(t.number),
    index('service_orders_status_idx').on(t.status),
    index('service_orders_customer_idx').on(t.customerId),
    index('service_orders_equipment_idx').on(t.equipmentId),
    index('service_orders_entered_idx').on(t.enteredAt),
  ],
);

/** Histórico da OS. Somente inserção: nunca é alterado nem apagado. */
export const serviceOrderEvents = sqliteTable(
  'service_order_events',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => serviceOrders.id),
    at: text('at').notNull(),
    userId: text('user_id'),
    userName: text('user_name'),
    kind: text('kind').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    summary: text('summary').notNull(),
    beforeText: text('before_text'),
    afterText: text('after_text'),
    deviceId: text('device_id').notNull(),
  },
  (t) => [index('os_events_order_idx').on(t.orderId, t.at)],
);

// ---------------- Etapa 5: Serviços, produtos e itens da OS ----------------

/** Serviços cadastrados pela assistência. Nunca são apagados se já usados em OS (inativar). */
export const services = sqliteTable(
  'services',
  {
    ...common(),
    name: text('name').notNull(),
    category: text('category'),
    description: text('description'),
    priceCents: integer('price_cents').notNull(),
    estimatedMinutes: integer('estimated_minutes'),
    warrantyDays: integer('warranty_days'),
    notes: text('notes'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** Nome, categoria e descrição sem acento e em minúsculas, para pesquisa. */
    searchText: text('search_text').notNull(),
  },
  (t) => [index('services_search_idx').on(t.searchText), index('services_category_idx').on(t.category)],
);

/** Produtos e componentes. O estoque atual passa a ser movimentado pelo módulo de estoque (Etapa 8). */
export const products = sqliteTable(
  'products',
  {
    ...common(),
    name: text('name').notNull(),
    category: text('category'),
    brand: text('brand'),
    model: text('model'),
    specs: text('specs'),
    internalCode: text('internal_code'),
    barcode: text('barcode'),
    costCents: integer('cost_cents'),
    priceCents: integer('price_cents').notNull(),
    stockQty: integer('stock_qty').notNull().default(0),
    minStock: integer('min_stock').notNull().default(0),
    supplier: text('supplier'),
    supplierId: text('supplier_id'),
    warrantyDays: integer('warranty_days'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    photoPath: text('photo_path'),
    photoThumbPath: text('photo_thumb_path'),
    photoMime: text('photo_mime'),
    searchText: text('search_text').notNull(),
  },
  (t) => [
    uniqueIndex('products_internal_code_uq')
      .on(t.internalCode)
      .where(sql`${t.internalCode} is not null and ${t.deletedAt} is null`),
    uniqueIndex('products_barcode_uq')
      .on(t.barcode)
      .where(sql`${t.barcode} is not null and ${t.deletedAt} is null`),
    index('products_search_idx').on(t.searchText),
    index('products_category_idx').on(t.category),
  ],
);

/**
 * Serviços e produtos lançados na OS. Nome, preço do cadastro e garantia são copiados na inclusão:
 * mudar ou inativar o cadastro não altera OS existentes. Remover = exclusão lógica com evento no histórico.
 */
export const serviceOrderItems = sqliteTable(
  'service_order_items',
  {
    ...common(),
    orderId: text('order_id')
      .notNull()
      .references(() => serviceOrders.id),
    kind: text('kind', { enum: ['servico', 'produto'] }).notNull(),
    serviceId: text('service_id').references(() => services.id),
    productId: text('product_id').references(() => products.id),
    name: text('name').notNull(),
    category: text('category'),
    detail: text('detail'),
    warrantyDays: integer('warranty_days'),
    catalogPriceCents: integer('catalog_price_cents').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    discountType: text('discount_type', {
      enum: ['valor', 'percentual'],
    }).notNull(),
    discountValue: integer('discount_value').notNull(),
    grossCents: integer('gross_cents').notNull(),
    discountCents: integer('discount_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    notes: text('notes'),
    usage: text('usage', { enum: ['instalacao', 'substituicao', 'adicao'] }),
    serialNumber: text('serial_number'),
    /** Custo unitário da peça quando não há movimentação de estoque (ex.: OS importada do SHOficina). */
    unitCostCents: integer('unit_cost_cents'),
  },
  (t) => [
    index('os_items_order_idx').on(t.orderId),
    index('os_items_service_idx').on(t.serviceId),
    index('os_items_product_idx').on(t.productId),
  ],
);

// ---------------- Etapa 6: formas de pagamento e pagamentos ----------------

export const paymentMethods = sqliteTable(
  'payment_methods',
  {
    ...common(),
    name: text('name').notNull(),
    kind: text('kind', {
      enum: ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro'],
    }).notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    builtIn: integer('built_in', { mode: 'boolean' }).notNull().default(false),
    /** Etapa 8: taxa da maquininha em centésimos de por cento (2,99% = 299) e dias até o dinheiro cair na conta. */
    feeBp: integer('fee_bp').notNull().default(0),
    settleDays: integer('settle_days').notNull().default(0),
  },
  (t) => [
    uniqueIndex('payment_methods_name_uq')
      .on(t.name)
      .where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * Pagamentos recebidos nas OS. Nunca são alterados nem apagados: o estorno muda só o status, com justificativa.
 * `request_id` (gerado pela tela) impede gravar duas vezes o mesmo pagamento.
 * `cash_session_id` será preenchido pelo caixa (Etapa 7).
 */
export const payments = sqliteTable(
  'payments',
  {
    ...common(),
    orderId: text('order_id')
      .notNull()
      .references(() => serviceOrders.id),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    receiptNumber: integer('receipt_number').notNull(),
    requestId: text('request_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    excessCents: integer('excess_cents').notNull().default(0),
    paidAt: text('paid_at').notNull(),
    methodId: text('method_id')
      .notNull()
      .references(() => paymentMethods.id),
    methodName: text('method_name').notNull(),
    methodKind: text('method_kind', {
      enum: ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro'],
    }).notNull(),
    notes: text('notes'),
    /** Etapa 8: taxa da forma de pagamento no momento do recebimento e dia em que o valor fica disponível na conta. */
    feeCents: integer('fee_cents').notNull().default(0),
    availableOn: text('available_on'),
    receivedByName: text('received_by_name'),
    status: text('status', { enum: ['valido', 'estornado'] })
      .notNull()
      .default('valido'),
    reversedAt: text('reversed_at'),
    reversedBy: text('reversed_by'),
    reversedByName: text('reversed_by_name'),
    reverseReason: text('reverse_reason'),
    cashSessionId: text('cash_session_id'),
  },
  (t) => [
    uniqueIndex('payments_request_uq').on(t.requestId),
    uniqueIndex('payments_receipt_uq').on(t.receiptNumber),
    index('payments_order_idx').on(t.orderId),
    index('payments_paid_idx').on(t.paidAt),
  ],
);

// ---------------- Etapa 7: caixa ----------------

/** Caixas abertos e fechados. Só pode haver um caixa aberto por vez. */
export const cashSessions = sqliteTable(
  'cash_sessions',
  {
    ...common(),
    number: integer('number').notNull(),
    status: text('status', { enum: ['aberto', 'fechado'] })
      .notNull()
      .default('aberto'),
    openedAt: text('opened_at').notNull(),
    openedByName: text('opened_by_name'),
    openingCashCents: integer('opening_cash_cents').notNull(),
    openingNote: text('opening_note'),
    closedAt: text('closed_at'),
    closedBy: text('closed_by'),
    closedByName: text('closed_by_name'),
    expectedCashCents: integer('expected_cash_cents'),
    countedCashCents: integer('counted_cash_cents'),
    differenceCents: integer('difference_cents'),
    closingNote: text('closing_note'),
    reopenCount: integer('reopen_count').notNull().default(0),
    lastReopenedAt: text('last_reopened_at'),
    lastReopenedByName: text('last_reopened_by_name'),
    lastReopenReason: text('last_reopen_reason'),
  },
  (t) => [
    uniqueIndex('cash_sessions_number_uq').on(t.number),
    uniqueIndex('cash_sessions_one_open_uq')
      .on(t.status)
      .where(sql`${t.status} = 'aberto'`),
    index('cash_sessions_opened_idx').on(t.openedAt),
  ],
);

/**
 * Movimentações do caixa. Nunca são apagadas nem têm o valor alterado (gatilhos no banco);
 * lançamento manual errado é cancelado com justificativa.
 * Um pagamento de OS gera no máximo uma entrada e um estorno (índice único).
 */
export const cashMovements = sqliteTable(
  'cash_movements',
  {
    ...common(),
    sessionId: text('session_id')
      .notNull()
      .references(() => cashSessions.id),
    requestId: text('request_id'),
    kind: text('kind', { enum: ['entrada_os', 'estorno_os', 'entrada_manual', 'saida', 'sangria', 'suprimento'] }).notNull(),
    direction: text('direction', { enum: ['entrada', 'saida'] }).notNull(),
    category: text('category', { enum: ['despesa', 'compra', 'fornecedor', 'retirada', 'outro'] }),
    amountCents: integer('amount_cents').notNull(),
    methodId: text('method_id').references(() => paymentMethods.id),
    methodKind: text('method_kind', {
      enum: ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro'],
    }).notNull(),
    methodName: text('method_name').notNull(),
    paymentId: text('payment_id').references(() => payments.id),
    receiptNumber: integer('receipt_number'),
    orderId: text('order_id').references(() => serviceOrders.id),
    orderNumber: integer('order_number'),
    customerName: text('customer_name'),
    description: text('description'),
    occurredAt: text('occurred_at').notNull(),
    userName: text('user_name'),
    carriedOver: integer('carried_over', { mode: 'boolean' }).notNull().default(false),
    /** Etapa 8: conta a pagar/receber quitada por este lançamento. */
    billId: text('bill_id'),
    status: text('status', { enum: ['valido', 'cancelado'] })
      .notNull()
      .default('valido'),
    cancelledAt: text('cancelled_at'),
    cancelledBy: text('cancelled_by'),
    cancelledByName: text('cancelled_by_name'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    index('cash_movements_session_idx').on(t.sessionId),
    uniqueIndex('cash_movements_request_uq')
      .on(t.requestId)
      .where(sql`${t.requestId} is not null`),
    uniqueIndex('cash_movements_payment_uq')
      .on(t.paymentId, t.kind)
      .where(sql`${t.paymentId} is not null`),
  ],
);

// ---------------- Etapa 8: estoque, fornecedores ----------------

export const suppliers = sqliteTable(
  'suppliers',
  {
    ...common(),
    name: text('name').notNull(),
    document: text('document'),
    contactName: text('contact_name'),
    phone: text('phone'),
    whatsapp: text('whatsapp'),
    email: text('email'),
    notes: text('notes'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    uniqueIndex('suppliers_document_uq')
      .on(t.document)
      .where(sql`${t.document} is not null and ${t.deletedAt} is null`),
    index('suppliers_name_idx').on(t.name),
  ],
);

/**
 * Movimentações de estoque. Única forma de mudar o estoque do produto. Nunca apagadas nem alteradas (gatilhos).
 * `quantity` é a variação (positiva entra, negativa sai) e `balance_after` o estoque logo depois.
 */
export const stockMovements = sqliteTable(
  'stock_movements',
  {
    ...common(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    productName: text('product_name').notNull(),
    kind: text('kind', {
      enum: ['inicial', 'entrada', 'saida', 'ajuste', 'uso_os', 'devolucao_os', 'compra', 'compra_cancelada'],
    }).notNull(),
    quantity: integer('quantity').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    unitCostCents: integer('unit_cost_cents'),
    reason: text('reason'),
    requestId: text('request_id'),
    supplierId: text('supplier_id').references(() => suppliers.id),
    orderId: text('order_id').references(() => serviceOrders.id),
    orderItemId: text('order_item_id'),
    purchaseId: text('purchase_id'),
    occurredAt: text('occurred_at').notNull(),
    userName: text('user_name'),
  },
  (t) => [
    index('stock_movements_product_idx').on(t.productId, t.occurredAt),
    index('stock_movements_order_idx').on(t.orderId),
    uniqueIndex('stock_movements_request_uq')
      .on(t.requestId)
      .where(sql`${t.requestId} is not null`),
  ],
);

// ---------------- Etapa 8: financeiro (contas e compras) ----------------

/**
 * Contas a pagar e a receber. Nunca apagadas: cancelamento com justificativa.
 * Quitada pelo caixa, o lançamento do caixa (cash_movements.bill_id) é o registro do dinheiro; quitada fora do caixa
 * (conta bancária), a própria conta é o registro. Assim nada é contado duas vezes.
 */
export const financeBills = sqliteTable(
  'finance_bills',
  {
    ...common(),
    number: integer('number').notNull(),
    kind: text('kind', { enum: ['pagar', 'receber'] }).notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    supplierId: text('supplier_id').references(() => suppliers.id),
    customerId: text('customer_id').references(() => customers.id),
    purchaseId: text('purchase_id'),
    amountCents: integer('amount_cents').notNull(),
    dueDate: text('due_date').notNull(),
    status: text('status', { enum: ['aberto', 'pago', 'cancelado'] })
      .notNull()
      .default('aberto'),
    paidAt: text('paid_at'),
    paidVia: text('paid_via', { enum: ['caixa', 'conta'] }),
    paidMethodId: text('paid_method_id').references(() => paymentMethods.id),
    paidMethodKind: text('paid_method_kind', {
      enum: ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro'],
    }),
    paidMethodName: text('paid_method_name'),
    paidByName: text('paid_by_name'),
    cashMovementId: text('cash_movement_id'),
    cancelledAt: text('cancelled_at'),
    cancelledByName: text('cancelled_by_name'),
    cancelReason: text('cancel_reason'),
    notes: text('notes'),
    requestId: text('request_id'),
  },
  (t) => [
    uniqueIndex('finance_bills_number_uq').on(t.number),
    index('finance_bills_status_idx').on(t.status, t.dueDate),
    uniqueIndex('finance_bills_request_uq')
      .on(t.requestId)
      .where(sql`${t.requestId} is not null`),
  ],
);

/** Compras de mercadoria/peças: dão entrada no estoque e geram a conta a pagar. */
export const purchases = sqliteTable(
  'purchases',
  {
    ...common(),
    number: integer('number').notNull(),
    supplierId: text('supplier_id').references(() => suppliers.id),
    supplierName: text('supplier_name'),
    invoiceNumber: text('invoice_number'),
    purchasedOn: text('purchased_on').notNull(),
    totalCents: integer('total_cents').notNull(),
    billId: text('bill_id'),
    status: text('status', { enum: ['registrada', 'cancelada'] })
      .notNull()
      .default('registrada'),
    notes: text('notes'),
    userName: text('user_name'),
    cancelledAt: text('cancelled_at'),
    cancelledByName: text('cancelled_by_name'),
    cancelReason: text('cancel_reason'),
    requestId: text('request_id'),
  },
  (t) => [
    uniqueIndex('purchases_number_uq').on(t.number),
    uniqueIndex('purchases_request_uq')
      .on(t.requestId)
      .where(sql`${t.requestId} is not null`),
  ],
);

export const purchaseItems = sqliteTable(
  'purchase_items',
  {
    ...common(),
    purchaseId: text('purchase_id')
      .notNull()
      .references(() => purchases.id),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    productName: text('product_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitCostCents: integer('unit_cost_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
  },
  (t) => [index('purchase_items_purchase_idx').on(t.purchaseId)],
);

// ---------------- Etapa 9: laudos técnicos e garantias ----------------

/** Laudos técnicos. Emitido não muda (gatilho); cancelado guarda o motivo. Fotos: ids de `photos` (JSON). */
export const technicalReports = sqliteTable(
  'technical_reports',
  {
    ...common(),
    number: integer('number').notNull(),
    status: text('status', { enum: ['rascunho', 'emitido', 'cancelado'] })
      .notNull()
      .default('rascunho'),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    equipmentId: text('equipment_id')
      .notNull()
      .references(() => equipment.id),
    orderId: text('order_id').references(() => serviceOrders.id),
    configuration: text('configuration'),
    reportedDefect: text('reported_defect'),
    diagnosis: text('diagnosis'),
    testsPerformed: text('tests_performed'),
    results: text('results'),
    defectiveComponents: text('defective_components'),
    recommendations: text('recommendations'),
    opinion: text('opinion'),
    photoIds: text('photo_ids').notNull().default('[]'),
    technicianName: text('technician_name').notNull(),
    createdByName: text('created_by_name'),
    issuedAt: text('issued_at'),
    issuedByName: text('issued_by_name'),
    cancelledAt: text('cancelled_at'),
    cancelledByName: text('cancelled_by_name'),
    cancelReason: text('cancel_reason'),
    requestId: text('request_id'),
  },
  (t) => [
    uniqueIndex('technical_reports_number_uq').on(t.number),
    index('technical_reports_customer_idx').on(t.customerId),
    index('technical_reports_equipment_idx').on(t.equipmentId),
    index('technical_reports_order_idx').on(t.orderId),
    uniqueIndex('technical_reports_request_uq')
      .on(t.requestId)
      .where(sql`${t.requestId} is not null`),
  ],
);

/**
 * Garantias. Situação guardada: ativa, em_analise ou encerrada; "vigente" e "vencida" saem da data de vencimento.
 * Geradas sozinhas na entrega da OS (uma por item com prazo), sem repetir (`order_item_id` único).
 */
export const warranties = sqliteTable(
  'warranties',
  {
    ...common(),
    number: integer('number').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    equipmentId: text('equipment_id').references(() => equipment.id),
    orderId: text('order_id').references(() => serviceOrders.id),
    orderItemId: text('order_item_id'),
    itemKind: text('item_kind', { enum: ['servico', 'produto', 'outro'] }).notNull(),
    description: text('description').notNull(),
    startDate: text('start_date').notNull(),
    days: integer('days').notNull(),
    endDate: text('end_date').notNull(),
    terms: text('terms'),
    notes: text('notes'),
    state: text('state', { enum: ['ativa', 'em_analise', 'encerrada'] })
      .notNull()
      .default('ativa'),
    closedAt: text('closed_at'),
    closedByName: text('closed_by_name'),
    closeReason: text('close_reason'),
    requestId: text('request_id'),
  },
  (t) => [
    uniqueIndex('warranties_number_uq').on(t.number),
    uniqueIndex('warranties_item_uq')
      .on(t.orderItemId)
      .where(sql`${t.orderItemId} is not null`),
    index('warranties_customer_idx').on(t.customerId),
    index('warranties_equipment_idx').on(t.equipmentId),
    index('warranties_order_idx').on(t.orderId),
    index('warranties_end_idx').on(t.state, t.endDate),
    uniqueIndex('warranties_request_uq')
      .on(t.requestId)
      .where(sql`${t.requestId} is not null`),
  ],
);

/** Solicitações de garantia: problema relatado, análise e parecer. */
export const warrantyClaims = sqliteTable(
  'warranty_claims',
  {
    ...common(),
    warrantyId: text('warranty_id')
      .notNull()
      .references(() => warranties.id),
    openedAt: text('opened_at').notNull(),
    openedByName: text('opened_by_name'),
    complaint: text('complaint').notNull(),
    analysis: text('analysis'),
    verdict: text('verdict', { enum: ['procedente', 'improcedente'] }),
    resolution: text('resolution'),
    status: text('status', { enum: ['aberta', 'concluida'] })
      .notNull()
      .default('aberta'),
    concludedAt: text('concluded_at'),
    concludedByName: text('concluded_by_name'),
  },
  (t) => [index('warranty_claims_warranty_idx').on(t.warrantyId)],
);
