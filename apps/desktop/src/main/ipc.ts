import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { AsyncLocalStorage } from 'node:async_hooks';
import { cp, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { schemas, type ErrorPayload, type OperationName, type OperationOutput, type ParsedInput, type Result } from '@enova/contracts';
import { AppError, errors, newId, recordAudit, requirePermission, type ActorContext } from '@enova/core';
import { listBackups, recordBackup } from '@enova/data';
import { applyRestore, createBackup, inspectBackup } from '@enova/backup';
import type { Runtime } from './runtime';
import type { SessionStore } from './session-store';
import { writeConfig } from './config';
import { previewImage } from './adapters';
import { log } from './log';
import { checkForUpdates, downloadUpdate, installUpdate, updateStatus } from './updater';
import { previewShImport, runShImport } from './shoficina';
import { mobileStatus, saveMobileSettings } from './mobile-server';

/**
 * Arquivos que uma operação quer mostrar (PDF gerado, anexo). No computador abrem no Windows;
 * quando a operação veio do celular, vão para a lista e o celular baixa cada um.
 */
export interface FileSink {
  files: string[];
}
export const fileSink = new AsyncLocalStorage<FileSink>();

async function openFile(filePath: string): Promise<string> {
  const sink = fileSink.getStore();
  if (sink) {
    sink.files.push(filePath);
    return '';
  }
  return shell.openPath(filePath);
}

function revealFile(filePath: string): void {
  const sink = fileSink.getStore();
  if (sink) sink.files.push(filePath);
  else shell.showItemInFolder(filePath);
}

type Access = 'public' | 'session';

/** Onde fica o token da sessão: a janela do Windows (SessionStore) ou uma requisição do celular. */
export interface TokenStore {
  get(): string | null;
  set(token: string, persist: boolean): void;
  clear(): void;
}

interface HandlerEnv {
  rt: Runtime;
  store: TokenStore;
  ctx: ActorContext;
}

type Handler<N extends OperationName> = (input: ParsedInput<N>, env: HandlerEnv) => Promise<OperationOutput<N>>;

interface Def<N extends OperationName> {
  access: Access;
  /** Permitido mesmo com a tela bloqueada ou com troca de senha pendente. */
  always?: boolean;
  handle: Handler<N>;
}

type Registry = { [N in OperationName]: Def<N> };

/** Executa algo depois que a resposta voltou para a tela (fechar banco, reiniciar). */
const afterReply = (fn: () => Promise<void>) => setTimeout(() => void fn(), 300);

function buildRegistry(): Registry {
  return {
    'updates.status': { access: 'session', handle: async () => updateStatus() },
    'mobile.status': {
      access: 'session',
      handle: async (_i, { rt, ctx }) => {
        requirePermission(ctx, 'configuracoes.visualizar');
        return mobileStatus(rt);
      },
    },
    'mobile.configure': {
      access: 'session',
      handle: async (i, { rt, ctx }) => {
        if (ctx.role !== 'admin') throw errors.forbidden('Só o administrador liga ou desliga o acesso pelo celular.');
        const st = await saveMobileSettings(rt, { actorId: ctx.userId, deviceId: ctx.deviceId }, i.enabled, i.port);
        await rt.uow.run((repos) =>
          recordAudit(repos, ctx, new Date(), {
            action: 'configuracoes.celular',
            entity: 'settings',
            entityId: 'mobile',
            summary: i.enabled ? `Ligou o acesso pelo celular (porta ${i.port}).` : 'Desligou o acesso pelo celular.',
          }),
        );
        return st;
      },
    },
    'updates.check': { access: 'session', handle: () => checkForUpdates() },
    'updates.download': {
      access: 'session',
      handle: (_i, { ctx }) => {
        requirePermission(ctx, 'configuracoes.editar');
        return downloadUpdate();
      },
    },
    'importer.preview': {
      access: 'session',
      handle: async (i, { rt, ctx }) => {
        if (ctx.role !== 'admin') throw errors.forbidden();
        return previewShImport(rt, i.path);
      },
    },
    'importer.run': {
      access: 'session',
      handle: async (i, { rt, ctx }) => {
        if (ctx.role !== 'admin') throw errors.forbidden();
        return runShImport(rt, ctx, i.path, i.wipeTestData, () =>
          runBackup(rt, ctx, 'manual', join(rt.dataDir, 'Backups'), 'Automático antes de importar do SHOficina'),
        );
      },
    },
    'importer.openReport': {
      access: 'session',
      handle: async (i, { rt }) => {
        if (!i.path.startsWith(rt.dataDir)) throw errors.forbidden();
        await openFile(i.path);
        return { ok: true as const };
      },
    },
    'updates.install': {
      access: 'session',
      handle: async (_i, { rt, ctx }) => {
        requirePermission(ctx, 'configuracoes.editar');
        const st = updateStatus();
        if (st.state !== 'downloaded') throw errors.invalidState('A atualização ainda não foi baixada.');
        // Backup automático antes de trocar a versão do programa.
        const b = await runBackup(
          rt,
          ctx,
          'manual',
          join(rt.dataDir, 'Backups'),
          `Automático antes de atualizar para a versão ${st.availableVersion}`,
        );
        await rt.uow.run((repos) =>
          recordAudit(repos, ctx, new Date(), {
            action: 'sistema.atualizar',
            summary: `Atualizou o ENOVA da versão ${st.currentVersion} para ${st.availableVersion}.`,
          }),
        );
        return { ok: installUpdate(), backupPath: b.filePath };
      },
    },
    'system.status': {
      access: 'public',
      handle: async (_i, { rt }) =>
        rt.auth.status({
          appVersion: rt.appVersion,
          schemaVersion: rt.schemaVersion,
          dataDir: rt.dataDir,
          branding: await rt.company.branding(),
        }),
    },
    'system.setupAdmin': {
      access: 'public',
      handle: async (input, { rt, store }) => {
        const issued = await rt.auth.setupAdmin(input);
        store.set(issued.token, false);
        return issued.session;
      },
    },
    'auth.login': {
      access: 'public',
      handle: async (input, { rt, store }) => {
        const issued = await rt.auth.login(input);
        store.set(issued.token, input.keepConnected);
        return issued.session;
      },
    },
    'auth.me': { access: 'public', handle: async (_i, { rt, store }) => rt.auth.me(store.get()) },
    'auth.logout': {
      access: 'public',
      handle: async (_i, { rt, store }) => {
        await rt.auth.logout(store.get());
        store.clear();
        return { ok: true };
      },
    },
    'auth.lock': {
      access: 'session',
      always: true,
      handle: async (_i, { rt, store }) => {
        const t = store.get();
        if (t) await rt.auth.lock(t);
        return { ok: true };
      },
    },
    'auth.unlock': {
      access: 'public',
      handle: async (input, { rt, store }) => {
        const t = store.get();
        if (!t) throw errors.unauthenticated();
        try {
          return await rt.auth.unlock(t, input.password);
        } catch (e) {
          if (e instanceof AppError && e.code === 'UNAUTHENTICATED') store.clear();
          throw e;
        }
      },
    },
    'auth.changePassword': {
      access: 'session',
      always: true,
      handle: async (input, { rt, ctx }) => {
        await rt.auth.changePassword(ctx, input);
        return { ok: true };
      },
    },
    'users.list': { access: 'session', handle: (input, { rt, ctx }) => rt.users.list(ctx, input) },
    'users.get': { access: 'session', handle: (input, { rt, ctx }) => rt.users.get(ctx, input.id) },
    'users.create': { access: 'session', handle: (input, { rt, ctx }) => rt.users.create(ctx, input) },
    'users.update': { access: 'session', handle: (input, { rt, ctx }) => rt.users.update(ctx, input) },
    'users.setPermissions': {
      access: 'session',
      handle: (input, { rt, ctx }) => rt.users.setPermissions(ctx, input.id, input.permissions),
    },
    'users.setBlocked': { access: 'session', handle: (input, { rt, ctx }) => rt.users.setBlocked(ctx, input) },
    'users.resetPassword': { access: 'session', handle: (input, { rt, ctx }) => rt.users.resetPassword(ctx, input.id, input.newPassword) },
    'audit.list': {
      access: 'session',
      handle: (input, { rt, ctx }) =>
        rt.audit.list(ctx, { limit: input?.limit ?? 100, offset: input?.offset ?? 0, userId: input?.userId, action: input?.action }),
    },
    'settings.getSecurity': { access: 'session', handle: (_i, { rt, ctx }) => rt.settings.getSecurity(ctx) },
    'texts.get': { access: 'session', handle: (_i, { rt, ctx }) => rt.texts.get(ctx) },
    'texts.set': { access: 'session', handle: (input, { rt, ctx }) => rt.texts.set(ctx, input) },
    'settings.updateSecurity': { access: 'session', handle: (input, { rt, ctx }) => rt.settings.updateSecurity(ctx, input) },
    'company.get': { access: 'session', handle: (_i, { rt, ctx }) => rt.company.get(ctx) },
    'company.update': { access: 'session', handle: (input, { rt, ctx }) => rt.company.update(ctx, input) },
    'company.setAsset': { access: 'session', handle: (input, { rt, ctx }) => rt.company.setAsset(ctx, input.kind, input.filePath) },
    'company.removeAsset': { access: 'session', handle: (input, { rt, ctx }) => rt.company.removeAsset(ctx, input.kind) },
    'cep.lookup': {
      access: 'session',
      handle: async (input, { rt }) => {
        const r = await rt.cep.lookup(input.cep);
        if (!r) throw errors.notFound('CEP');
        return r;
      },
    },
    'documents.preview': {
      access: 'session',
      handle: async (_i, { rt, ctx }) => {
        const bytes = await rt.documents.preview(ctx);
        const filePath = join(tmpdir(), `ENOVA-modelo-${Date.now()}.pdf`);
        await writeFile(filePath, bytes);
        await openFile(filePath);
        return { filePath };
      },
    },
    'dashboard.summary': { access: 'session', handle: (_i, { rt, ctx }) => rt.dashboard.summary(ctx) },
    // ---- Etapa 3: clientes, equipamentos, avaliação visual e fotografias ----
    'customers.list': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.list(ctx, input) },
    'customers.get': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.get(ctx, input.id) },
    'customers.findDuplicates': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.findDuplicates(ctx, input) },
    'customers.create': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.create(ctx, input) },
    'customers.update': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.update(ctx, input) },
    'customers.remove': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.remove(ctx, input.id) },
    'customers.history': { access: 'session', handle: (input, { rt, ctx }) => rt.customers.history(ctx, input.id) },
    'equipment.list': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.list(ctx, input) },
    'equipment.get': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.get(ctx, input.id) },
    'equipment.create': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.create(ctx, input) },
    'equipment.update': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.update(ctx, input) },
    'equipment.remove': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.remove(ctx, input.id) },
    'equipment.history': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.history(ctx, input.id) },
    'inspections.create': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.addInspection(ctx, input) },
    'photos.add': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.addPhotos(ctx, input) },
    'photos.update': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.updatePhoto(ctx, input) },
    'photos.replace': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.replacePhoto(ctx, input) },
    'photos.remove': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.removePhoto(ctx, input.id) },
    'photos.image': { access: 'session', handle: (input, { rt, ctx }) => rt.equipment.photoImage(ctx, input.id) },
    // ---- Etapa 4: Ordens de Serviço ----
    'orders.list': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.list(ctx, input) },
    'orders.get': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.get(ctx, input.id) },
    'orders.open': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.open(ctx, input) },
    'orders.updateTexts': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.updateTexts(ctx, input) },
    'orders.updateInternalNotes': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.updateInternalNotes(ctx, input) },
    'orders.setNfse': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.setNfse(ctx, input) },
    'orders.changeStatus': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.changeStatus(ctx, input) },
    'orders.addPhotos': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.addPhotos(ctx, input) },
    'orders.addAttachments': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.addAttachments(ctx, input) },
    'orders.removeAttachment': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.removeAttachment(ctx, input.id) },
    'orders.openAttachment': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const filePath = rt.files.absolute(await rt.orders.attachmentPath(ctx, input.id));
        const err = await openFile(filePath);
        if (err) throw errors.invalidState(`O Windows não conseguiu abrir o arquivo: ${err}`);
        return { filePath };
      },
    },
    'orders.addItem': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.addItem(ctx, input) },
    'orders.updateItem': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.updateItem(ctx, input) },
    'orders.removeItem': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.removeItem(ctx, input.id) },
    'services.list': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.listServices(ctx, input) },
    'services.get': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.getService(ctx, input.id) },
    'services.create': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.createService(ctx, input) },
    'services.update': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.updateService(ctx, input) },
    'services.remove': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.removeService(ctx, input.id) },
    'services.categories': { access: 'session', handle: (_i, { rt, ctx }) => rt.catalog.serviceCategories(ctx) },
    'products.list': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.listProducts(ctx, input) },
    'products.get': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.getProduct(ctx, input.id) },
    'products.create': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.createProduct(ctx, input) },
    'products.update': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.updateProduct(ctx, input) },
    'products.remove': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.removeProduct(ctx, input.id) },
    'products.categories': { access: 'session', handle: (_i, { rt, ctx }) => rt.catalog.productCategories(ctx) },
    'products.setPhoto': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.setProductPhoto(ctx, input) },
    'products.removePhoto': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.removeProductPhoto(ctx, input.id) },
    'products.photo': { access: 'session', handle: (input, { rt, ctx }) => rt.catalog.productPhoto(ctx, input.id) },
    'quotes.setDiscounts': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.setDiscounts(ctx, input) },
    'quotes.setPaymentTerms': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.setPaymentTerms(ctx, input) },
    'quotes.decide': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.decide(ctx, input) },
    'quotes.print': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.payments.printQuote(ctx, input.orderId);
        const filePath = rt.files.absolute(issued.relativePath);
        if (input.reveal) revealFile(filePath);
        else await openFile(filePath);
        return { filePath };
      },
    },
    'paymentMethods.list': {
      access: 'session',
      handle: (input, { rt, ctx }) => rt.payments.listMethods(ctx, input?.includeInactive ?? false),
    },
    'paymentMethods.create': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.createMethod(ctx, input.name) },
    'paymentMethods.setActive': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.setMethodActive(ctx, input) },
    'paymentMethods.setFees': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.setMethodFees(ctx, input) },
    'payments.register': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.register(ctx, input) },
    'payments.reverse': { access: 'session', handle: (input, { rt, ctx }) => rt.payments.reverse(ctx, input) },
    'payments.receipt': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.payments.receipt(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'stock.overview': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.overview(ctx, input) },
    'stock.movements': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.movements(ctx, input) },
    'stock.move': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.move(ctx, input) },
    'stock.releaseOrder': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.releaseOrder(ctx, input.orderId) },
    'stock.setConsumeOn': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.setConsumeOn(ctx, input.event) },
    'suppliers.list': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.listSuppliers(ctx, input) },
    'suppliers.create': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.createSupplier(ctx, input) },
    'suppliers.update': { access: 'session', handle: (input, { rt, ctx }) => rt.stock.updateSupplier(ctx, input) },
    'finance.overview': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.overview(ctx, input) },
    'finance.ledger': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.ledger(ctx, input) },
    'finance.reportPdf': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.finance.reportPdf(ctx, input);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'bills.list': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.listBills(ctx, input) },
    'bills.create': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.createBill(ctx, input) },
    'bills.update': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.updateBill(ctx, input) },
    'bills.pay': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.payBill(ctx, input) },
    'bills.cancel': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.cancelBill(ctx, input) },
    'purchases.list': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.listPurchases(ctx, input) },
    'purchases.get': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.getPurchase(ctx, input.id) },
    'purchases.create': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.createPurchase(ctx, input) },
    'purchases.cancel': { access: 'session', handle: (input, { rt, ctx }) => rt.finance.cancelPurchase(ctx, input) },
    'techReports.list': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.listReports(ctx, input) },
    'techReports.get': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.getReport(ctx, input.id) },
    'techReports.fromOrder': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.reportFromOrder(ctx, input.orderId) },
    'techReports.create': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.createReport(ctx, input) },
    'techReports.update': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.updateReport(ctx, input) },
    'techReports.issue': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.issueReport(ctx, input) },
    'techReports.cancel': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.cancelReport(ctx, input) },
    'techReports.photos': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.reportPhotos(ctx, input) },
    'techReports.pdf': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.aftersales.reportPdf(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        if (input.reveal) revealFile(filePath);
        else await openFile(filePath);
        return { filePath };
      },
    },
    'warranties.list': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.listWarranties(ctx, input) },
    'warranties.get': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.getWarranty(ctx, input.id) },
    'warranties.create': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.createWarranty(ctx, input) },
    'warranties.update': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.updateWarranty(ctx, input) },
    'warranties.close': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.closeWarranty(ctx, input) },
    'warranties.openClaim': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.openClaim(ctx, input) },
    'warranties.updateClaim': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.updateClaim(ctx, input) },
    'warranties.concludeClaim': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.concludeClaim(ctx, input) },
    'warranties.terms': { access: 'session', handle: (_input, { rt, ctx }) => rt.aftersales.terms(ctx) },
    'warranties.setTerms': { access: 'session', handle: (input, { rt, ctx }) => rt.aftersales.setTerms(ctx, input.terms) },
    'warranties.pdf': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.aftersales.warrantyPdf(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'reports.options': { access: 'session', handle: (_i, { rt, ctx }) => rt.reports.options(ctx) },
    'reports.run': { access: 'session', handle: (input, { rt, ctx }) => rt.reports.run(ctx, input) },
    'reports.pdf': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.reports.pdf(ctx, input);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'reports.csv': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const saved = await rt.reports.csv(ctx, input);
        const filePath = rt.files.absolute(saved.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'cash.current': { access: 'session', handle: (_i, { rt, ctx }) => rt.cash.current(ctx) },
    'cash.status': { access: 'session', handle: (_i, { rt, ctx }) => rt.cash.status(ctx) },
    'cash.list': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.list(ctx, input) },
    'cash.get': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.get(ctx, input.id) },
    'cash.open': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.open(ctx, input) },
    'cash.addMovement': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.addMovement(ctx, input) },
    'cash.cancelMovement': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.cancelMovement(ctx, input) },
    'cash.close': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.close(ctx, input) },
    'cash.reopen': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.reopen(ctx, input) },
    'cash.setRule': { access: 'session', handle: (input, { rt, ctx }) => rt.cash.setRule(ctx, input.rule) },
    'cash.report': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.cash.report(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'orders.reopen': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.reopen(ctx, input) },
    'orders.counts': { access: 'session', handle: (_i, { rt, ctx }) => rt.orders.counts(ctx) },
    'orders.openForEquipment': { access: 'session', handle: (input, { rt, ctx }) => rt.orders.openForEquipment(ctx, input.equipmentId) },
    'orders.print': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.orders.print(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'orders.deliveryTerm': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.orders.deliveryTerm(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'orders.printReport': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.orders.printReport(ctx, input.id);
        const filePath = rt.files.absolute(issued.relativePath);
        if (input.reveal) revealFile(filePath);
        else await openFile(filePath);
        return { filePath };
      },
    },
    'photos.report': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        const issued = await rt.equipment.photoReport(ctx, input.equipmentId);
        const filePath = rt.files.absolute(issued.relativePath);
        await openFile(filePath);
        return { filePath };
      },
    },
    'backup.list': {
      access: 'session',
      handle: async (_i, { rt, ctx }) => {
        requirePermission(ctx, 'backup.executar');
        return listBackups(rt.opened.db);
      },
    },
    'backup.create': {
      access: 'session',
      handle: async (input, { rt, ctx }) => {
        requirePermission(ctx, 'backup.executar');
        const destinationDir = input?.destinationDir ?? join(rt.dataDir, 'Backups');
        return runBackup(rt, ctx, 'manual', destinationDir, input?.note ?? null);
      },
    },
    'backup.inspect': {
      access: 'session',
      handle: async (input, { ctx }) => {
        requirePermission(ctx, 'backup.restaurar');
        return inspectBackup(input.filePath);
      },
    },
    'backup.restore': {
      access: 'session',
      handle: async (input, { rt, ctx, store }) => {
        requirePermission(ctx, 'backup.restaurar');
        const check = await inspectBackup(input.filePath);
        if (!check.valid || !check.manifest) {
          throw errors.validation(`Este backup não pode ser restaurado: ${check.problems.join('; ')}`);
        }
        if (check.manifest.schemaVersion > rt.schemaVersion && check.manifest.schemaVersion !== 'anterior') {
          throw errors.invalidState('Este backup foi feito por uma versão mais nova do ENOVA. Atualize o programa antes de restaurar.');
        }
        // Proteção dos dados atuais: backup completo antes de substituir.
        await runBackup(rt, ctx, 'pre_restauracao', join(rt.dataDir, 'Backups'), `Antes de restaurar ${input.filePath}`);
        await rt.uow.run((repos) =>
          recordAudit(repos, ctx, new Date(), {
            action: 'backup.restaurar',
            summary: `Restaurou o backup de ${new Date(check.manifest!.createdAt).toLocaleString('pt-BR')}.`,
            details: { arquivo: input.filePath },
          }),
        );
        afterReply(async () => {
          rt.close();
          try {
            await applyRestore(input.filePath, rt.dataDir);
            store.clear();
          } catch (e) {
            log.error('Falha ao restaurar backup', e);
            dialog.showErrorBox('ENOVA', `A restauração falhou e os dados anteriores foram mantidos.\n\n${(e as Error).message}`);
          }
          app.relaunch();
          app.exit(0);
        });
        return { ok: true, restartRequired: true };
      },
    },
  };
}

async function runBackup(rt: Runtime, ctx: ActorContext, kind: 'manual' | 'pre_restauracao', destinationDir: string, note: string | null) {
  const b = await createBackup({
    sqlite: rt.opened.sqlite,
    dataDir: rt.dataDir,
    destinationDir,
    kind,
    appVersion: rt.appVersion,
    schemaVersion: rt.schemaVersion,
    deviceId: rt.deviceId,
    createdBy: ctx.userId,
    note,
  });
  const id = newId();
  const createdAt = new Date(b.manifest.createdAt);
  await rt.uow.run(async (repos) => {
    recordBackup(rt.opened.db, {
      id,
      filePath: b.filePath,
      createdAt,
      createdBy: ctx.userId,
      kind,
      sizeBytes: b.sizeBytes,
      verified: b.inspect.valid,
      note,
      manifest: b.manifest,
    });
    await recordAudit(repos, ctx, createdAt, {
      action: 'backup.criar',
      entity: 'backups_history',
      entityId: id,
      summary: `Gerou backup ${kind === 'manual' ? 'manual' : 'de segurança'} (${(b.sizeBytes / 1024 / 1024).toFixed(1)} MB).`,
      details: { arquivo: b.filePath },
    });
  });
  return { id, filePath: b.filePath, createdAt: createdAt.toISOString(), sizeBytes: b.sizeBytes, kind, verified: b.inspect.valid, note };
}

function toError(e: unknown): ErrorPayload {
  if (e instanceof AppError) return e.toPayload();
  if (e instanceof z.ZodError) {
    return {
      code: 'VALIDATION',
      message: e.issues[0]?.message ?? 'Dados inválidos.',
      details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  log.error('Erro inesperado', e);
  return { code: 'INTERNAL', message: 'Ocorreu um erro inesperado. Os detalhes foram registrados no log.' };
}

let sharedRegistry: Registry | null = null;

/**
 * Executa uma operação com as mesmas regras para a janela do Windows e para o celular:
 * valida a entrada, confere a sessão (bloqueio, troca de senha) e chama o serviço.
 */
export async function dispatch(rt: Runtime, store: TokenStore, name: string, rawInput: unknown): Promise<Result<unknown>> {
  const registry = (sharedRegistry ??= buildRegistry());
  try {
    if (!Object.hasOwn(registry, name)) throw errors.validation(`Operação desconhecida: ${name}`);
    const op = name as OperationName;
    const def = registry[op] as Def<OperationName>;
    const input = schemas[op].parse(rawInput) as ParsedInput<OperationName>;
    let ctx = null as unknown as ActorContext;
    if (def.access === 'session') {
      const resolved = await rt.auth.resolve(store.get());
      if (resolved.locked && !def.always) throw errors.locked('Tela bloqueada por inatividade. Digite sua senha para continuar.');
      if (resolved.session.user.mustChangePassword && !def.always) throw errors.forbidden('Troque sua senha antes de continuar.');
      ctx = resolved.ctx;
    }
    const data = await def.handle(input, { rt, store, ctx });
    return { ok: true, data };
  } catch (e) {
    if (e instanceof AppError && e.code === 'UNAUTHENTICATED') store.clear();
    return { ok: false, error: toError(e) };
  }
}

/** Sessão já resolvida (para rotas do celular que não são operações, como envio de fotos). */
export async function resolveSession(rt: Runtime, token: string | null): Promise<ActorContext> {
  const resolved = await rt.auth.resolve(token);
  if (resolved.locked) throw errors.locked('Sessão bloqueada por inatividade. Entre de novo.');
  if (resolved.session.user.mustChangePassword) throw errors.forbidden('Troque sua senha no computador antes de usar o celular.');
  return resolved.ctx;
}

export { toError };

export function registerIpc(getRuntime: () => Runtime, store: SessionStore, getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('enova:call', async (event, name: string, rawInput: unknown): Promise<Result<unknown>> => {
    if (event.senderFrame?.url && !isTrustedUrl(event.senderFrame.url))
      return { ok: false, error: toError(errors.forbidden('Origem não autorizada.')) };
    return dispatch(getRuntime(), store, name, rawInput);
  });

  // Operações que só existem no aplicativo Windows (janelas do sistema).
  ipcMain.handle('enova:desktop', async (event, name: string, arg?: unknown): Promise<Result<unknown>> => {
    try {
      if (event.senderFrame?.url && !isTrustedUrl(event.senderFrame.url)) throw errors.forbidden('Origem não autorizada.');
      const win = getWindow();
      const rt = getRuntime();
      switch (name) {
        case 'chooseFolder': {
          const r = await dialog.showOpenDialog(win!, {
            properties: ['openDirectory', 'createDirectory'],
            title: String(arg ?? 'Escolher pasta'),
          });
          return { ok: true, data: r.canceled ? null : (r.filePaths[0] ?? null) };
        }
        case 'chooseBackupFile': {
          const r = await dialog.showOpenDialog(win!, {
            properties: ['openFile'],
            title: 'Escolher backup do ENOVA',
            defaultPath: join(rt.dataDir, 'Backups'),
            filters: [{ name: 'Backup do ENOVA', extensions: ['enova'] }],
          });
          return { ok: true, data: r.canceled ? null : (r.filePaths[0] ?? null) };
        }
        case 'chooseImage': {
          const r = await dialog.showOpenDialog(win!, {
            properties: ['openFile'],
            title: String(arg ?? 'Escolher imagem'),
            filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg'] }],
          });
          if (r.canceled || !r.filePaths[0]) return { ok: true, data: null };
          return { ok: true, data: await previewImage(r.filePaths[0]) };
        }
        case 'choosePhotos': {
          const r = await dialog.showOpenDialog(win!, {
            properties: ['openFile', 'multiSelections'],
            title: 'Escolher fotos',
            filters: [{ name: 'Fotos', extensions: ['jpg', 'jpeg', 'png'] }],
          });
          if (r.canceled || !r.filePaths.length) return { ok: true, data: [] };
          if (r.filePaths.length > 30) throw errors.validation('Escolha no máximo 30 fotos por vez.');
          const previews = [];
          for (const p of r.filePaths) previews.push(await previewImage(p, 320));
          return { ok: true, data: previews };
        }
        case 'chooseShBackup': {
          const r = await dialog.showOpenDialog(win!, {
            properties: ['openFile'],
            title: 'Escolher o backup do SHOficina',
            filters: [{ name: 'Backup do SHOficina (.zip) ou Dados.MDB', extensions: ['zip', 'mdb'] }],
          });
          return { ok: true, data: r.canceled || !r.filePaths.length ? null : r.filePaths[0] };
        }
        case 'chooseDocuments': {
          const r = await dialog.showOpenDialog(win!, {
            properties: ['openFile', 'multiSelections'],
            title: 'Anexar documentos',
            filters: [{ name: 'PDF, XML, Word, Excel ou texto', extensions: ['pdf', 'xml', 'doc', 'docx', 'xls', 'xlsx', 'odt', 'txt'] }],
          });
          if (r.canceled || !r.filePaths.length) return { ok: true, data: [] };
          if (r.filePaths.length > 20) throw errors.validation('Escolha no máximo 20 arquivos por vez.');
          const files = [];
          for (const p of r.filePaths) files.push({ path: p, name: basename(p), sizeBytes: (await stat(p)).size });
          return { ok: true, data: files };
        }
        case 'openPath': {
          const target = typeof arg === 'string' && arg ? arg : rt.dataDir;
          if (!target.startsWith(rt.dataDir) && !target.toLowerCase().endsWith('.enova')) throw errors.forbidden();
          await shell.openPath(target);
          return { ok: true, data: true };
        }
        case 'changeDataDir': {
          const resolved = await rt.auth.resolve(store.get());
          requirePermission(resolved.ctx, 'configuracoes.editar');
          const target = z.string().min(3).parse(arg);
          const finalDir = target.toLowerCase().endsWith('enova') ? target : join(target, 'ENOVA');
          const existing = await readdir(finalDir).catch(() => [] as string[]);
          if (existing.length > 0) throw errors.conflict('A pasta escolhida não está vazia. Escolha uma pasta vazia.');
          await rt.uow.run((repos) =>
            recordAudit(repos, resolved.ctx, new Date(), {
              action: 'configuracoes.pasta_dados',
              summary: `Moveu a pasta de dados para ${finalDir}.`,
              details: { de: rt.dataDir, para: finalDir },
            }),
          );
          afterReply(async () => {
            rt.close();
            try {
              await cp(rt.dataDir, finalDir, { recursive: true, errorOnExist: true, force: false });
              await stat(join(finalDir, 'Database', 'enova.db'));
              writeConfig({ dataDir: finalDir });
            } catch (e) {
              log.error('Falha ao copiar a pasta de dados', e);
              dialog.showErrorBox(
                'ENOVA',
                `Não foi possível copiar os dados para a nova pasta. Nada foi alterado.\n\n${(e as Error).message}`,
              );
            }
            app.relaunch();
            app.exit(0);
          });
          return { ok: true, data: { newDataDir: finalDir, restartRequired: true } };
        }
        default:
          throw errors.validation(`Operação desconhecida: ${name}`);
      }
    } catch (e) {
      return { ok: false, error: toError(e) };
    }
  });
}

let devServerUrl: string | null = null;
export function setDevServerUrl(url: string | null) {
  devServerUrl = url;
}
function isTrustedUrl(url: string): boolean {
  if (url.startsWith('file://')) return true;
  return !!devServerUrl && url.startsWith(devServerUrl);
}
