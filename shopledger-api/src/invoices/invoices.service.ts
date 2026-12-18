import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { MOVEMENT_TYPES, StockService } from '../catalog/stock.service.js';
import { AppError } from '../common/errors/app-error.js';
import { throwCoded } from '../common/errors/coded-error.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import { actorDisplayName, writeAuditLog } from '../common/utils/audit.js';
import {
  hasOwn,
  toMoney,
  toOptionalNumber,
  toOptionalString,
} from '../common/utils/coerce.js';
import {
  isTransientMongoError,
  withOptionalTransaction,
} from '../common/utils/mongo-session.js';
import { ensureBusinessSettings } from '../database/business-seed.js';
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import type {
  CreateInvoiceDto,
  InvoiceStatusDto,
  UpdateInvoiceDto,
} from './invoices.dto.js';

export const INVOICE_STATUSES = Object.freeze({
  DRAFT: 'draft',
  PENDING: 'pending',
  PAID: 'paid',
  CANCELLED: 'cancelled',
});

const STATUS_SET = new Set(Object.values(INVOICE_STATUSES));

function calcLineTotal(quantity: unknown, unitPrice: unknown, tax: unknown) {
  const total = (Number(quantity) || 0) * (Number(unitPrice) || 0);
  const taxRate = (Number(tax) || 0) / 100;
  return toMoney(total + total * taxRate);
}

function productUnitPrice(product: Record<string, any>) {
  if (product.salePrice != null) return toMoney(product.salePrice);
  if (product.printRate != null) return toMoney(product.printRate);
  if (product.price != null) return toMoney(product.price);
  return 0;
}

export function publicInvoice(invoice: Record<string, any> | null | undefined) {
  if (!invoice) return invoice;
  return {
    id: invoice.id,
    businessId: invoice.businessId,
    number: invoice.number,
    clientId: invoice.clientId,
    clientName: invoice.clientName || invoice.clientSnapshot?.name || '',
    clientArea: invoice.clientArea || invoice.clientSnapshot?.area || '',
    clientPhone: invoice.clientPhone || invoice.clientSnapshot?.phone || '',
    clientEmail: invoice.clientEmail || invoice.clientSnapshot?.email || '',
    clientSnapshot: invoice.clientSnapshot || {},
    billFrom: invoice.billFrom || {},
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    description: invoice.description || '',
    currency: invoice.currency || 'Rs',
    status: invoice.status,
    items: Array.isArray(invoice.items) ? invoice.items : [],
    subtotal: toMoney(invoice.subtotal),
    taxTotal: toMoney(invoice.taxTotal),
    total: toMoney(invoice.total),
    stockApplied: invoice.stockApplied === true,
    sourceOrderId: invoice.sourceOrderId ?? null,
    sourceRateListId: invoice.sourceRateListId ?? null,
    createdBy: invoice.createdBy || null,
    updatedBy: invoice.updatedBy || null,
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
  };
}

function normalizeRouteError(error: unknown): never {
  if (error instanceof AppError) throw error;
  if (
    error &&
    typeof error === 'object' &&
    'status' in error &&
    'code' in error
  ) {
    throwCoded(error);
  }
  if (isTransientMongoError(error)) {
    throw new AppError(
      409,
      'SAVE_CONFLICT',
      'Invoice save conflict ho gaya. Dobara Save dabain.',
    );
  }
  throw error;
}

@Injectable()
export class InvoicesService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly stock: StockService,
  ) {}

  private db(): Db {
    return getDb(this.connection);
  }

  private async findClient(
    db: Db,
    businessId: string,
    clientId: unknown,
    { session }: { session?: ClientSession } = {},
  ) {
    const numericId = toOptionalNumber(clientId);
    const filter: Record<string, unknown> = { businessId };
    if (numericId != null) {
      filter.$or = [{ id: numericId }, { id: String(clientId) }];
    } else {
      filter.id = String(clientId);
    }
    return db.collection('clients').findOne(filter, { session });
  }

  private clientSnapshot(client: Record<string, any>) {
    return {
      name: client.name || '',
      phone: client.phone || '',
      email: client.email || '',
      address: client.address || '',
      city: client.city || '',
      code: client.code || client.postalCode || '',
      country: client.country || '',
      area: client.area || '',
    };
  }

  private billFromSnapshot(
    business: Record<string, any>,
    settings: Record<string, any>,
  ) {
    return {
      name: business.name || '',
      address: business.address || settings.address || '',
      city: business.city || settings.city || '',
      code: business.postalCode || business.code || settings.postalCode || '',
      country: business.country || settings.country || '',
      phone: business.phone || settings.phone || '',
    };
  }

  private async hydrateItems(
    db: Db,
    businessId: string,
    rawItems: unknown,
    { session }: { session?: ClientSession } = {},
  ) {
    if (!Array.isArray(rawItems) || !rawItems.length) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'At least one invoice item is required',
      );
    }

    const items = [];
    for (const raw of rawItems as Record<string, unknown>[]) {
      const productId = toOptionalNumber(raw.productId);
      const quantity = toOptionalNumber(raw.quantity);
      const tax = toOptionalNumber(raw.tax) ?? 0;
      if (productId == null) {
        throw new AppError(400, 'VALIDATION_ERROR', 'productId is required');
      }
      if (quantity == null || quantity <= 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Each item needs a quantity greater than 0',
        );
      }

      const product = await db.collection('products').findOne(
        { businessId, id: productId },
        { session },
      );
      if (!product) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
      }
      if (product.status === 'archived') {
        throw new AppError(
          400,
          'PRODUCT_ARCHIVED',
          `${product.name} is archived and cannot be invoiced`,
        );
      }

      const unitPrice = productUnitPrice(product);
      const lineTotal = calcLineTotal(quantity, unitPrice, tax);
      items.push({
        productId: product.id,
        name: product.name,
        quantity,
        unitPrice,
        tax,
        lineTotal,
      });
    }
    return items;
  }

  private totalsFromItems(items: Record<string, any>[]) {
    const subtotal = toMoney(
      items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    );
    const taxTotal = toMoney(
      items.reduce(
        (sum, item) => sum + (item.lineTotal - item.quantity * item.unitPrice),
        0,
      ),
    );
    const total = toMoney(items.reduce((sum, item) => sum + item.lineTotal, 0));
    return { subtotal, taxTotal, total };
  }

  private statusAppliesStock(status: string) {
    return (
      status === INVOICE_STATUSES.PENDING || status === INVOICE_STATUSES.PAID
    );
  }

  private quantityByProduct(items: unknown) {
    const map = new Map<number, number>();
    if (!Array.isArray(items)) return map;
    for (const item of items) {
      const productId = Number(item.productId);
      if (!Number.isFinite(productId)) continue;
      const quantity = Math.abs(Number(item.quantity) || 0);
      map.set(productId, (map.get(productId) || 0) + quantity);
    }
    return map;
  }

  private itemNameForProduct(items: unknown, productId: number) {
    const match = (Array.isArray(items) ? items : []).find(
      (item) => Number(item.productId) === Number(productId),
    );
    return match?.name || null;
  }

  private async applyInvoiceStock(
    db: Db,
    invoice: Record<string, any>,
    userId: string,
    { session }: { session?: ClientSession } = {},
  ) {
    const quantities = this.quantityByProduct(invoice.items);
    for (const [productId, quantity] of quantities) {
      if (!quantity) continue;
      await this.stock.applyMovement(
        db,
        {
          businessId: invoice.businessId,
          productId,
          movementType: MOVEMENT_TYPES.SALE,
          quantity: -quantity,
          referenceType: 'invoice',
          referenceId: invoice.id,
          reason: `Invoice ${invoice.number}`,
          createdBy: userId,
          productName: this.itemNameForProduct(invoice.items, productId),
        },
        { session },
      );
    }
  }

  private async reverseInvoiceStock(
    db: Db,
    invoice: Record<string, any>,
    userId: string,
    { session }: { session?: ClientSession } = {},
  ) {
    const quantities = this.quantityByProduct(invoice.items);
    for (const [productId, quantity] of quantities) {
      if (!quantity) continue;
      await this.stock.applyMovement(
        db,
        {
          businessId: invoice.businessId,
          productId,
          movementType: MOVEMENT_TYPES.SALE_RETURN,
          quantity,
          referenceType: 'invoice',
          referenceId: invoice.id,
          reason: `Invoice ${invoice.number} reversed`,
          createdBy: userId,
          productName: this.itemNameForProduct(invoice.items, productId),
          allowNegativeOverride: true,
        },
        { session },
      );
    }
  }

  private async syncInvoiceStock(
    db: Db,
    existing: Record<string, any>,
    nextItems: Record<string, any>[],
    userId: string,
    { session }: { session?: ClientSession } = {},
  ) {
    const before = this.quantityByProduct(existing.items);
    const after = this.quantityByProduct(nextItems);
    const productIds = new Set([...before.keys(), ...after.keys()]);

    for (const productId of productIds) {
      const delta = (after.get(productId) || 0) - (before.get(productId) || 0);
      if (!delta) continue;

      const productName =
        this.itemNameForProduct(nextItems, productId) ||
        this.itemNameForProduct(existing.items, productId);

      if (delta > 0) {
        await this.stock.applyMovement(
          db,
          {
            businessId: existing.businessId,
            productId,
            movementType: MOVEMENT_TYPES.SALE,
            quantity: -delta,
            referenceType: 'invoice',
            referenceId: existing.id,
            reason: `Invoice ${existing.number}`,
            createdBy: userId,
            productName,
          },
          { session },
        );
      } else {
        await this.stock.applyMovement(
          db,
          {
            businessId: existing.businessId,
            productId,
            movementType: MOVEMENT_TYPES.SALE_RETURN,
            quantity: -delta,
            referenceType: 'invoice',
            referenceId: existing.id,
            reason: `Invoice ${existing.number} adjusted`,
            createdBy: userId,
            productName,
            allowNegativeOverride: true,
          },
          { session },
        );
      }
    }
  }

  private allowedStatusTransition(from: string, to: string) {
    if (from === to) return true;
    if (from === INVOICE_STATUSES.DRAFT) {
      return (
        to === INVOICE_STATUSES.PENDING ||
        to === INVOICE_STATUSES.PAID ||
        to === INVOICE_STATUSES.CANCELLED
      );
    }
    if (from === INVOICE_STATUSES.PENDING) {
      return to === INVOICE_STATUSES.PAID || to === INVOICE_STATUSES.CANCELLED;
    }
    return false;
  }

  async insertInvoiceDocument(
    db: Db,
    {
      businessId,
      business,
      userId,
      client,
      items,
      issueDate,
      dueDate,
      description,
      currency,
      status,
      sourceOrderId = null,
      sourceRateListId = null,
    }: {
      businessId: string;
      business: Record<string, any>;
      userId: string;
      client: Record<string, any>;
      items: Record<string, any>[];
      issueDate: string;
      dueDate: string;
      description?: string | null;
      currency?: string | null;
      status: string;
      sourceOrderId?: unknown;
      sourceRateListId?: unknown;
    },
    { session }: { session?: ClientSession } = {},
  ) {
    if (!issueDate || !dueDate) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'issueDate and dueDate are required',
      );
    }
    if (!STATUS_SET.has(status as never) || status === INVOICE_STATUSES.CANCELLED) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
    }
    if (!Array.isArray(items) || !items.length) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'At least one invoice item is required',
      );
    }

    const normalized = items.map((item) => {
      const quantity = Number(item.quantity);
      const unitPrice = toMoney(item.unitPrice);
      const tax = toOptionalNumber(item.tax) ?? 0;
      const lineTotal =
        item.lineTotal != null
          ? toMoney(item.lineTotal)
          : calcLineTotal(quantity, unitPrice, tax);
      return {
        productId: item.productId,
        name: item.name,
        quantity,
        unitPrice,
        tax,
        lineTotal,
      };
    });

    const { subtotal, taxTotal, total } = this.totalsFromItems(normalized);
    const settings = await ensureBusinessSettings(db, businessId, { session });
    const id = await nextTenantId(db, 'invoices', businessId, { session });
    const prefix = settings.invoicePrefix || 'INV-';
    const snap = this.clientSnapshot(client);

    const doc: Record<string, any> = {
      id,
      businessId,
      number: `${prefix}${id}`,
      clientId: client.id,
      clientName: snap.name,
      clientArea: snap.area,
      clientPhone: snap.phone,
      clientEmail: snap.email,
      clientSnapshot: snap,
      billFrom: this.billFromSnapshot(business, settings),
      issueDate,
      dueDate,
      description: description || '',
      currency: currency || settings.currency || 'Rs',
      status,
      items: normalized,
      subtotal,
      taxTotal,
      total,
      stockApplied: false,
      sourceOrderId,
      sourceRateListId,
      createdBy: userId,
      updatedBy: userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (this.statusAppliesStock(status)) {
      await this.applyInvoiceStock(db, doc, userId, { session });
      doc.stockApplied = true;
    }

    await db
      .collection('invoices')
      .insertOne(doc, session ? { session } : undefined);
    return doc;
  }

  async list(tenant: TenantContext, query: Record<string, unknown>) {
    const db = this.db();
    const filter: Record<string, unknown> = { businessId: tenant.businessId };
    const status = toOptionalString(query.status);
    if (status) {
      if (!STATUS_SET.has(status as never)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
      }
      filter.status = status;
    }

    const page = Math.max(1, Number(query.page) || 1);
    const perPage = Math.min(
      100,
      Math.max(1, Number(query.per_page || query.limit) || 50),
    );
    const skip = (page - 1) * perPage;

    const [total, rows] = await Promise.all([
      db.collection('invoices').countDocuments(filter),
      db
        .collection('invoices')
        .find(filter)
        .sort({ id: -1 })
        .skip(skip)
        .limit(perPage)
        .toArray(),
    ]);

    return {
      invoices: rows.map(publicInvoice),
      pagination: {
        page,
        per_page: perPage,
        total,
        pages: Math.ceil(total / perPage) || 1,
      },
    };
  }

  async get(tenant: TenantContext, id: string) {
    const invoice = await this.db().collection('invoices').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!invoice) {
      throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found');
    }
    return { invoice: publicInvoice(invoice) };
  }

  async create(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateInvoiceDto,
  ) {
    const db = this.db();
    const businessId = tenant.businessId;
    const clientId = body.clientId;
    if (clientId == null || clientId === '') {
      throw new AppError(400, 'VALIDATION_ERROR', 'clientId is required');
    }

    const issueDate = toOptionalString(body.issueDate);
    const dueDate = toOptionalString(body.dueDate);
    if (!issueDate || !dueDate) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'issueDate and dueDate are required',
      );
    }

    const status = toOptionalString(body.status) || INVOICE_STATUSES.DRAFT;
    if (!STATUS_SET.has(status as never) || status === INVOICE_STATUSES.CANCELLED) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
    }

    try {
      const invoice = await withOptionalTransaction(
        this.connection,
        async (session) => {
          const client = await this.findClient(db, businessId, clientId, {
            session,
          });
          if (!client) {
            throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
          }

          const items = await this.hydrateItems(db, businessId, body.items, {
            session,
          });
          const { subtotal, taxTotal, total } = this.totalsFromItems(items);
          const settings = await ensureBusinessSettings(db, businessId, {
            session,
          });
          const id = await nextTenantId(db, 'invoices', businessId, { session });
          const prefix = settings.invoicePrefix || 'INV-';
          const snap = this.clientSnapshot(client);

          const doc: Record<string, any> = {
            id,
            businessId,
            number: `${prefix}${id}`,
            clientId: client.id,
            clientName: snap.name,
            clientArea: snap.area,
            clientPhone: snap.phone,
            clientEmail: snap.email,
            clientSnapshot: snap,
            billFrom: this.billFromSnapshot(tenant.business, settings),
            issueDate,
            dueDate,
            description: toOptionalString(body.description) || '',
            currency:
              toOptionalString(body.currency) || settings.currency || 'Rs',
            status,
            items,
            subtotal,
            taxTotal,
            total,
            stockApplied: false,
            createdBy: auth.user.id,
            updatedBy: auth.user.id,
            createdAt: new Date(),
            updatedAt: new Date(),
          };

          if (this.statusAppliesStock(status)) {
            await this.applyInvoiceStock(db, doc, auth.user.id, { session });
            doc.stockApplied = true;
          }

          await db
            .collection('invoices')
            .insertOne(doc, session ? { session } : undefined);
          return doc;
        },
      );

      await writeAuditLog(db, {
        businessId,
        actorId: auth.user.id,
        actorName: actorDisplayName(auth.user),
        action: 'INVOICE_CREATED',
        entity: 'invoice',
        entityId: invoice.id,
        newValues: {
          number: invoice.number,
          status: invoice.status,
          total: invoice.total,
        },
      });

      return { invoice: publicInvoice(invoice) };
    } catch (error) {
      normalizeRouteError(error);
    }
  }

  async changeStatus(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: InvoiceStatusDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const status = toOptionalString(body.status);
    if (!status || !STATUS_SET.has(status as never)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
    }

    try {
      const updated = await withOptionalTransaction(
        this.connection,
        async (session) => {
          const existing = await db
            .collection('invoices')
            .findOne(filter, { session });
          if (!existing) {
            throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found');
          }
          if (!this.allowedStatusTransition(existing.status, status)) {
            throw new AppError(
              409,
              'INVALID_STATE',
              `Cannot change invoice from ${existing.status} to ${status}`,
            );
          }
          if (existing.status === status) {
            return existing;
          }

          const changes: Record<string, unknown> = {
            status,
            updatedBy: auth.user.id,
            updatedAt: new Date(),
          };

          if (
            this.statusAppliesStock(status) &&
            existing.stockApplied !== true
          ) {
            await this.applyInvoiceStock(db, existing, auth.user.id, { session });
            changes.stockApplied = true;
          }

          if (
            status === INVOICE_STATUSES.CANCELLED &&
            existing.stockApplied === true
          ) {
            await this.reverseInvoiceStock(db, existing, auth.user.id, {
              session,
            });
            changes.stockApplied = false;
          }

          await db
            .collection('invoices')
            .updateOne(
              filter,
              { $set: changes },
              session ? { session } : undefined,
            );
          return db.collection('invoices').findOne(filter, { session });
        },
      );

      await writeAuditLog(db, {
        businessId: tenant.businessId,
        actorId: auth.user.id,
        actorName: actorDisplayName(auth.user),
        action: 'INVOICE_STATUS_CHANGED',
        entity: 'invoice',
        entityId: updated!.id,
        newValues: { status: updated!.status },
      });

      return { invoice: publicInvoice(updated) };
    } catch (error) {
      normalizeRouteError(error);
    }
  }

  async update(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateInvoiceDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const raw = body as Record<string, unknown>;

    try {
      const updated = await withOptionalTransaction(
        this.connection,
        async (session) => {
          const existing = await db
            .collection('invoices')
            .findOne(filter, { session });
          if (!existing) {
            throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found');
          }
          if (existing.status === INVOICE_STATUSES.PAID) {
            throw new AppError(
              409,
              'INVOICE_NOT_EDITABLE',
              'Paid invoices cannot be edited',
            );
          }

          const updates: Record<string, unknown> = {
            updatedBy: auth.user.id,
            updatedAt: new Date(),
          };

          if (hasOwn(raw, 'clientId')) {
            const client = await this.findClient(
              db,
              tenant.businessId,
              raw.clientId,
              { session },
            );
            if (!client) {
              throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
            }
            const snap = this.clientSnapshot(client);
            updates.clientId = client.id;
            updates.clientName = snap.name;
            updates.clientArea = snap.area;
            updates.clientPhone = snap.phone;
            updates.clientEmail = snap.email;
            updates.clientSnapshot = snap;
          }

          if (hasOwn(raw, 'issueDate')) {
            const issueDate = toOptionalString(raw.issueDate);
            if (!issueDate) {
              throw new AppError(400, 'VALIDATION_ERROR', 'issueDate is required');
            }
            updates.issueDate = issueDate;
          }

          if (hasOwn(raw, 'dueDate')) {
            const dueDate = toOptionalString(raw.dueDate);
            if (!dueDate) {
              throw new AppError(400, 'VALIDATION_ERROR', 'dueDate is required');
            }
            updates.dueDate = dueDate;
          }

          if (hasOwn(raw, 'description')) {
            updates.description = toOptionalString(raw.description) || '';
          }

          if (hasOwn(raw, 'currency')) {
            updates.currency =
              toOptionalString(raw.currency) || existing.currency;
          }

          if (hasOwn(raw, 'items')) {
            const items = await this.hydrateItems(
              db,
              tenant.businessId,
              raw.items,
              { session },
            );
            const totals = this.totalsFromItems(items);
            updates.items = items;
            updates.subtotal = totals.subtotal;
            updates.taxTotal = totals.taxTotal;
            updates.total = totals.total;

            if (existing.stockApplied === true) {
              await this.syncInvoiceStock(
                db,
                existing,
                items,
                auth.user.id,
                { session },
              );
              updates.stockApplied = true;
            }
          }

          await db
            .collection('invoices')
            .updateOne(
              filter,
              { $set: updates },
              session ? { session } : undefined,
            );
          return db.collection('invoices').findOne(filter, { session });
        },
      );

      await writeAuditLog(db, {
        businessId: tenant.businessId,
        actorId: auth.user.id,
        actorName: actorDisplayName(auth.user),
        action: 'INVOICE_UPDATED',
        entity: 'invoice',
        entityId: updated!.id,
      });

      return { invoice: publicInvoice(updated) };
    } catch (error) {
      normalizeRouteError(error);
    }
  }

  async remove(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };

    try {
      await withOptionalTransaction(this.connection, async (session) => {
        const existing = await db
          .collection('invoices')
          .findOne(filter, { session });
        if (!existing) {
          throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found');
        }
        if (existing.status === INVOICE_STATUSES.PAID) {
          throw new AppError(
            409,
            'INVOICE_NOT_DELETABLE',
            'Paid invoices cannot be deleted',
          );
        }
        if (existing.stockApplied === true) {
          await this.reverseInvoiceStock(db, existing, auth.user.id, { session });
        }
        const result = await db
          .collection('invoices')
          .deleteOne(filter, session ? { session } : undefined);
        if (!result.deletedCount) {
          throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found');
        }
      });

      await writeAuditLog(db, {
        businessId: tenant.businessId,
        actorId: auth.user.id,
        actorName: actorDisplayName(auth.user),
        action: 'INVOICE_DELETED',
        entity: 'invoice',
        entityId: Number(id),
      });

      return { message: 'Invoice deleted', id: Number(id) };
    } catch (error) {
      normalizeRouteError(error);
    }
  }
}
