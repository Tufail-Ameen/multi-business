import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { MOVEMENT_TYPES, StockService } from '../catalog/stock.service.js';
import { AppError } from '../common/errors/app-error.js';
import { codedError, throwCoded } from '../common/errors/coded-error.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import { actorDisplayName, writeAuditLog } from '../common/utils/audit.js';
import {
  escapeRegex,
  hasOwn,
  toMoney,
  toOptionalNumber,
  toOptionalString,
} from '../common/utils/coerce.js';
import {
  paginateFind,
  parseListPagination,
} from '../common/utils/pagination.js';
import { parseContact } from '../common/utils/validation.js';
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import { ENTRY_TYPES, LedgerService } from './ledger.service.js';
import { PriceService } from './price.service.js';
import type {
  CreatePurchaseDto,
  CreateSupplierDto,
  CreateSupplierPaymentDto,
  UpdatePurchaseDto,
  UpdateSupplierDto,
} from './purchases.dto.js';
import {
  normalizeSupplierStatus,
  publicLedgerEntry,
  publicPayment,
  publicPurchase,
  publicSupplier,
  PURCHASE_STATUSES,
  SUPPLIER_STATUSES,
} from './purchases.mapper.js';

@Injectable()
export class PurchasesService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly stock: StockService,
    private readonly ledger: LedgerService,
    private readonly prices: PriceService,
  ) {}

  private db(): Db {
    return getDb(this.connection);
  }

  calculatePurchaseTotals(
    rawItems: unknown,
    headerDiscount: unknown = 0,
    headerTax: unknown = 0,
  ) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw codedError(
        400,
        'VALIDATION_ERROR',
        'Purchase requires at least one line item',
      );
    }

    const items = [];
    let linesSubtotal = 0;
    let linesDiscount = 0;
    let linesTax = 0;

    for (const raw of rawItems as Record<string, unknown>[]) {
      const productId = toOptionalNumber(raw.productId);
      const variantId = toOptionalNumber(raw.variantId);
      const quantity = toOptionalNumber(raw.quantity);
      const unitCost = toOptionalNumber(raw.unitCost ?? raw.unitPrice);
      const discount = toMoney(raw.discount || 0);
      const tax = toMoney(raw.tax || 0);

      if (productId == null) {
        throw codedError(400, 'VALIDATION_ERROR', 'Each line requires productId');
      }
      if (quantity == null || quantity <= 0) {
        throw codedError(
          400,
          'VALIDATION_ERROR',
          'Line quantity must be greater than 0',
        );
      }
      if (unitCost == null || unitCost < 0) {
        throw codedError(400, 'VALIDATION_ERROR', 'Line unitCost must be >= 0');
      }
      if (discount < 0 || tax < 0) {
        throw codedError(
          400,
          'VALIDATION_ERROR',
          'Line discount/tax cannot be negative',
        );
      }

      const gross = toMoney(quantity * unitCost);
      const lineTotal = toMoney(gross - discount + tax);
      if (lineTotal < 0) {
        throw codedError(400, 'VALIDATION_ERROR', 'Line total cannot be negative');
      }

      linesSubtotal = toMoney(linesSubtotal + gross);
      linesDiscount = toMoney(linesDiscount + discount);
      linesTax = toMoney(linesTax + tax);

      items.push({
        productId,
        variantId,
        productNameSnapshot: toOptionalString(raw.productNameSnapshot) || null,
        skuSnapshot: toOptionalString(raw.skuSnapshot) || null,
        quantity,
        unitCost: toMoney(unitCost),
        discount,
        tax,
        lineTotal,
      });
    }

    const docDiscount = toMoney(headerDiscount || 0);
    const docTax = toMoney(headerTax || 0);
    if (docDiscount < 0 || docTax < 0) {
      throw codedError(
        400,
        'VALIDATION_ERROR',
        'Document discount/tax cannot be negative',
      );
    }

    const discount = toMoney(linesDiscount + docDiscount);
    const tax = toMoney(linesTax + docTax);
    const subtotal = linesSubtotal;
    const grandTotal = toMoney(subtotal - discount + tax);
    if (grandTotal < 0) {
      throw codedError(400, 'VALIDATION_ERROR', 'Grand total cannot be negative');
    }

    return { items, subtotal, discount, tax, grandTotal };
  }

  private async hydratePurchaseItems(
    db: Db,
    businessId: string,
    items: Record<string, any>[],
    { session }: { session?: ClientSession } = {},
  ) {
    const hydrated: Record<string, any>[] = [];
    for (const item of items) {
      const product = await db.collection('products').findOne(
        { businessId, id: Number(item.productId) },
        { session },
      );
      if (!product) {
        throw codedError(
          400,
          'INVALID_PRODUCT',
          `Product ${item.productId} not found in this business`,
        );
      }
      if (product.status === 'archived') {
        throw codedError(
          400,
          'INVALID_PRODUCT',
          `Product ${product.name} is archived`,
        );
      }

      let variant = null;
      if (item.variantId != null) {
        variant = await db.collection('product_variants').findOne(
          {
            businessId,
            productId: product.id,
            id: Number(item.variantId),
          },
          { session },
        );
        if (!variant) {
          throw codedError(
            400,
            'INVALID_VARIANT',
            `Variant ${item.variantId} not found for product ${product.id}`,
          );
        }
      }

      hydrated.push({
        ...item,
        productNameSnapshot: product.name,
        skuSnapshot: (variant && variant.sku) || product.sku || null,
      });
    }
    return hydrated;
  }

  private async assertActiveSupplier(
    db: Db,
    businessId: string,
    supplierId: unknown,
    { session }: { session?: ClientSession } = {},
  ) {
    const supplier = await db.collection('suppliers').findOne(
      { businessId, id: Number(supplierId) },
      { session },
    );
    if (!supplier) {
      throw codedError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }
    if (supplier.status === SUPPLIER_STATUSES.ARCHIVED) {
      throw codedError(409, 'SUPPLIER_ARCHIVED', 'Vendor is archived');
    }
    return supplier;
  }

  async listSuppliers(tenant: TenantContext, query: Record<string, unknown>) {
    const db = this.db();
    const filter: Record<string, any> = { businessId: tenant.businessId };
    const status = toOptionalString(query.status);
    if (status) filter.status = normalizeSupplierStatus(status);
    const q = toOptionalString(query.q);
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [
        { name: rx },
        { companyName: rx },
        { phone: rx },
        { email: rx },
      ];
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      db.collection('suppliers').countDocuments(filter),
      db
        .collection('suppliers')
        .find(filter)
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    return {
      suppliers: rows.map((s) => publicSupplier(s)),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }

  async getSupplier(tenant: TenantContext, id: string) {
    const db = this.db();
    const supplier = await db.collection('suppliers').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!supplier) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }
    const summary = await this.ledger.getSupplierFinancialSummary(db, {
      businessId: tenant.businessId,
      supplierId: supplier.id,
    });
    return publicSupplier(supplier, {
      totalPurchases: summary.totalPurchases,
      totalPaid: summary.totalPaid,
      outstandingPayable: summary.outstandingPayable,
    });
  }

  async createSupplier(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateSupplierDto,
  ) {
    const db = this.db();
    const name = toOptionalString(body.name);
    if (!name) {
      throw new AppError(400, 'VALIDATION_ERROR', 'name is required');
    }

    const phoneParsed = parseContact(body.phone);
    if (!phoneParsed.ok) {
      throw new AppError(400, 'VALIDATION_ERROR', phoneParsed.error);
    }

    const supplier = {
      id: await nextTenantId(db, 'suppliers', tenant.businessId),
      businessId: tenant.businessId,
      name,
      companyName: toOptionalString(body.companyName),
      phone: phoneParsed.value,
      email: toOptionalString(body.email),
      address: toOptionalString(body.address),
      city: toOptionalString(body.city),
      taxNumber: toOptionalString(body.taxNumber),
      notes: toOptionalString(body.notes),
      status: normalizeSupplierStatus(body.status),
      openingBalance: 0,
      currentBalance: 0,
      createdBy: auth.user.id,
      updatedBy: auth.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await db.collection('suppliers').insertOne(supplier);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'SUPPLIER_CREATED',
      entity: 'supplier',
      entityId: supplier.id,
      newValues: { name: supplier.name, status: supplier.status },
    });

    return publicSupplier(supplier);
  }

  async updateSupplier(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateSupplierDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('suppliers').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }

    const updates: Record<string, unknown> = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };
    const raw = body as Record<string, unknown>;
    for (const key of [
      'name',
      'companyName',
      'phone',
      'email',
      'address',
      'city',
      'taxNumber',
      'notes',
    ]) {
      if (!hasOwn(raw, key)) continue;
      if (key === 'phone') {
        const phoneParsed = parseContact(raw.phone);
        if (!phoneParsed.ok) {
          throw new AppError(400, 'VALIDATION_ERROR', phoneParsed.error);
        }
        updates.phone = phoneParsed.value;
        continue;
      }
      updates[key] =
        key === 'name'
          ? toOptionalString(raw[key]) || existing.name
          : toOptionalString(raw[key]);
    }
    if (hasOwn(raw, 'status')) {
      updates.status = normalizeSupplierStatus(raw.status);
    }

    await db.collection('suppliers').updateOne(filter, { $set: updates });
    const updated = await db.collection('suppliers').findOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'SUPPLIER_UPDATED',
      entity: 'supplier',
      entityId: updated!.id,
      oldValues: { name: existing.name, status: existing.status },
      newValues: { name: updated!.name, status: updated!.status },
    });

    return publicSupplier(updated);
  }

  async deleteSupplier(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('suppliers').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }

    const purchaseCount = await db.collection('purchases').countDocuments({
      businessId: tenant.businessId,
      supplierId: existing.id,
    });
    const ledgerCount = await db
      .collection('supplier_ledger_entries')
      .countDocuments({
        businessId: tenant.businessId,
        supplierId: existing.id,
      });

    await db.collection('supplier_payments').deleteMany({
      businessId: tenant.businessId,
      supplierId: existing.id,
    });
    await db.collection('supplier_ledger_entries').deleteMany({
      businessId: tenant.businessId,
      supplierId: existing.id,
    });
    await db.collection('suppliers').deleteOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'SUPPLIER_DELETED',
      entity: 'supplier',
      entityId: existing.id,
      oldValues: { status: existing.status, name: existing.name },
      newValues: { deleted: true },
      meta: { hardDelete: true, purchaseCount, ledgerCount },
    });

    return { message: 'Vendor deleted', id: existing.id };
  }

  async getLedger(
    tenant: TenantContext,
    id: string,
    query: Record<string, unknown>,
  ) {
    const db = this.db();
    const supplier = await db.collection('suppliers').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!supplier) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }

    const paging = parseListPagination(query);
    const { rows, pagination } = await paginateFind(
      db.collection('supplier_ledger_entries'),
      { businessId: tenant.businessId, supplierId: supplier.id },
      { ...paging, sort: { createdAt: -1, id: -1 } },
    );

    const summary = await this.ledger.getSupplierFinancialSummary(db, {
      businessId: tenant.businessId,
      supplierId: supplier.id,
    });

    return {
      supplier: publicSupplier(supplier, summary),
      entries: rows.map(publicLedgerEntry),
      summary,
      pagination,
    };
  }

  async listPayments(
    tenant: TenantContext,
    id: string,
    query: Record<string, unknown>,
  ) {
    const db = this.db();
    const supplier = await db.collection('suppliers').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!supplier) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }

    const paging = parseListPagination(query);
    const { rows, pagination } = await paginateFind(
      db.collection('supplier_payments'),
      { businessId: tenant.businessId, supplierId: supplier.id },
      { ...paging, sort: { paymentDate: -1, id: -1 } },
    );

    return { payments: rows.map(publicPayment), pagination };
  }

  async createPayment(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: CreateSupplierPaymentDto,
  ) {
    const db = this.db();
    const supplierId = Number(id);
    const amount = toOptionalNumber(body.amount);
    if (amount == null || amount <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'amount must be greater than 0');
    }

    const supplier = await db.collection('suppliers').findOne({
      id: supplierId,
      businessId: tenant.businessId,
    });
    if (!supplier) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }

    const session = await this.connection.startSession();
    let payment: Record<string, any> | undefined;
    let ledgerEntry: Record<string, any> | undefined;
    try {
      await session.withTransaction(async () => {
        const mongoSession = session as unknown as ClientSession;
        const { entry } = await this.ledger.appendLedgerEntry(
          db,
          {
            businessId: tenant.businessId,
            supplierId,
            entryType: ENTRY_TYPES.PAYMENT,
            referenceType: 'supplier_payment',
            referenceId: null,
            debit: amount,
            credit: 0,
            description:
              toOptionalString(body.notes) ||
              `Vendor payment ${toMoney(amount)}`,
            createdBy: auth.user.id,
          },
          { session: mongoSession },
        );
        ledgerEntry = entry;

        payment = {
          id: await nextTenantId(db, 'supplier_payments', tenant.businessId, {
            session: mongoSession,
          }),
          businessId: tenant.businessId,
          supplierId,
          amount: toMoney(amount),
          paymentDate: body.paymentDate ? new Date(String(body.paymentDate)) : new Date(),
          paymentMethod: toOptionalString(body.paymentMethod) || 'cash',
          reference: toOptionalString(body.reference),
          notes: toOptionalString(body.notes),
          ledgerEntryId: entry.id,
          createdBy: auth.user.id,
          createdAt: new Date(),
        };

        await db
          .collection('supplier_payments')
          .insertOne(payment, { session: mongoSession });

        await db.collection('supplier_ledger_entries').updateOne(
          { businessId: tenant.businessId, id: entry.id },
          { $set: { referenceId: String(payment.id) } },
          { session: mongoSession },
        );
        ledgerEntry = { ...entry, referenceId: String(payment.id) };
      });
    } catch (error) {
      throwCoded(error);
    } finally {
      await session.endSession();
    }

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'SUPPLIER_PAYMENT_CREATED',
      entity: 'supplier_payment',
      entityId: payment!.id,
      newValues: {
        supplierId,
        amount: payment!.amount,
        ledgerEntryId: ledgerEntry!.id,
      },
    });

    return {
      payment: publicPayment(payment!),
      ledgerEntry: publicLedgerEntry(ledgerEntry!),
    };
  }

  async listPurchases(tenant: TenantContext, query: Record<string, unknown>) {
    const db = this.db();
    const filter: Record<string, any> = { businessId: tenant.businessId };
    const status = toOptionalString(query.status);
    if (status) filter.status = String(status).toUpperCase();
    const supplierId = toOptionalNumber(query.supplierId);
    if (supplierId != null) filter.supplierId = supplierId;
    const q = toOptionalString(query.q);
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [{ purchaseNumber: rx }, { supplierName: rx }, { notes: rx }];
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      db.collection('purchases').countDocuments(filter),
      db
        .collection('purchases')
        .find(filter)
        .sort({ purchaseDate: -1, id: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    return {
      purchases: rows.map(publicPurchase),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }

  async getPurchase(tenant: TenantContext, id: string) {
    const purchase = await this.db().collection('purchases').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!purchase) {
      throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
    }
    return publicPurchase(purchase);
  }

  async createPurchase(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreatePurchaseDto,
  ) {
    const db = this.db();
    const supplierId = toOptionalNumber(body.supplierId);
    if (supplierId == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'supplierId is required');
    }

    let supplier;
    try {
      supplier = await this.assertActiveSupplier(
        db,
        tenant.businessId,
        supplierId,
      );
    } catch (error) {
      throwCoded(error);
    }

    let calculated;
    let hydrated;
    try {
      calculated = this.calculatePurchaseTotals(
        body.items,
        body.discount,
        body.tax,
      );
      hydrated = await this.hydratePurchaseItems(
        db,
        tenant.businessId,
        calculated.items,
      );
      calculated = this.calculatePurchaseTotals(
        hydrated,
        body.discount,
        body.tax,
      );
    } catch (error) {
      throwCoded(error);
    }

    const paidAmount = toMoney(body.paidAmount || 0);
    if (paidAmount < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'paidAmount cannot be negative');
    }

    const id = await nextTenantId(db, 'purchases', tenant.businessId);
    const purchaseNumber =
      toOptionalString(body.purchaseNumber) ||
      `PO-${String(id).padStart(5, '0')}`;

    const purchase = {
      id,
      businessId: tenant.businessId,
      supplierId: supplier!.id,
      supplierName: supplier!.name,
      purchaseNumber,
      purchaseDate: body.purchaseDate
        ? new Date(String(body.purchaseDate))
        : new Date(),
      items: calculated!.items,
      subtotal: calculated!.subtotal,
      discount: calculated!.discount,
      tax: calculated!.tax,
      grandTotal: calculated!.grandTotal,
      paidAmount,
      remainingAmount: toMoney(calculated!.grandTotal - paidAmount),
      status: PURCHASE_STATUSES.DRAFT,
      notes: toOptionalString(body.notes),
      stockApplied: false,
      createdBy: auth.user.id,
      updatedBy: auth.user.id,
      confirmedBy: null,
      confirmedAt: null,
      cancelledBy: null,
      cancelledAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await db.collection('purchases').insertOne(purchase);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'PURCHASE_CREATED',
      entity: 'purchase',
      entityId: purchase.id,
      newValues: {
        purchaseNumber: purchase.purchaseNumber,
        supplierId: purchase.supplierId,
        grandTotal: purchase.grandTotal,
        status: purchase.status,
      },
    });

    return publicPurchase(purchase);
  }

  async updatePurchase(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdatePurchaseDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('purchases').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
    }
    if (existing.status !== PURCHASE_STATUSES.DRAFT) {
      throw new AppError(
        409,
        'PURCHASE_NOT_EDITABLE',
        'Only DRAFT purchases can be edited',
      );
    }

    const raw = body as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };

    if (hasOwn(raw, 'supplierId')) {
      const supplierId = toOptionalNumber(raw.supplierId);
      try {
        const supplier = await this.assertActiveSupplier(
          db,
          tenant.businessId,
          supplierId,
        );
        updates.supplierId = supplier.id;
        updates.supplierName = supplier.name;
      } catch (error) {
        throwCoded(error);
      }
    }

    if (hasOwn(raw, 'purchaseDate')) {
      updates.purchaseDate = new Date(String(raw.purchaseDate));
    }
    if (hasOwn(raw, 'notes')) {
      updates.notes = toOptionalString(raw.notes);
    }

    if (hasOwn(raw, 'items')) {
      try {
        let calculated = this.calculatePurchaseTotals(
          raw.items,
          raw.discount != null ? raw.discount : existing.discount,
          raw.tax != null ? raw.tax : existing.tax,
        );
        const hydrated = await this.hydratePurchaseItems(
          db,
          tenant.businessId,
          calculated.items,
        );
        calculated = this.calculatePurchaseTotals(
          hydrated,
          raw.discount != null ? raw.discount : 0,
          raw.tax != null ? raw.tax : 0,
        );
        updates.items = calculated.items;
        updates.subtotal = calculated.subtotal;
        updates.discount = calculated.discount;
        updates.tax = calculated.tax;
        updates.grandTotal = calculated.grandTotal;
        const paid = toMoney(
          raw.paidAmount != null ? raw.paidAmount : existing.paidAmount || 0,
        );
        updates.paidAmount = paid;
        updates.remainingAmount = toMoney(calculated.grandTotal - paid);
      } catch (error) {
        throwCoded(error);
      }
    } else if (
      hasOwn(raw, 'discount') ||
      hasOwn(raw, 'tax') ||
      hasOwn(raw, 'paidAmount')
    ) {
      try {
        const calculated = this.calculatePurchaseTotals(
          existing.items,
          raw.discount != null ? raw.discount : 0,
          raw.tax != null ? raw.tax : 0,
        );
        updates.subtotal = calculated.subtotal;
        updates.discount = calculated.discount;
        updates.tax = calculated.tax;
        updates.grandTotal = calculated.grandTotal;
        const paid = toMoney(
          raw.paidAmount != null ? raw.paidAmount : existing.paidAmount || 0,
        );
        updates.paidAmount = paid;
        updates.remainingAmount = toMoney(calculated.grandTotal - paid);
      } catch (error) {
        throwCoded(error);
      }
    }

    await db.collection('purchases').updateOne(filter, { $set: updates });
    const updated = await db.collection('purchases').findOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'PURCHASE_UPDATED',
      entity: 'purchase',
      entityId: updated!.id,
      newValues: {
        grandTotal: updated!.grandTotal,
        supplierId: updated!.supplierId,
      },
    });

    return publicPurchase(updated);
  }

  private async confirmPurchaseInSession(
    db: Db,
    {
      businessId,
      purchaseId,
      userId,
    }: { businessId: string; purchaseId: unknown; userId: string },
    { session }: { session: ClientSession },
  ) {
    const purchase = await db.collection('purchases').findOne(
      { businessId, id: Number(purchaseId) },
      { session },
    );
    if (!purchase) {
      throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
    }
    if (purchase.status !== PURCHASE_STATUSES.DRAFT) {
      throw new AppError(
        409,
        'INVALID_STATE',
        `Only DRAFT purchases can be confirmed (current: ${purchase.status})`,
      );
    }
    if (purchase.stockApplied === true) {
      throw new AppError(
        409,
        'ALREADY_CONFIRMED',
        'Purchase stock/payable already applied',
      );
    }

    const supplier = await this.assertActiveSupplier(
      db,
      businessId,
      purchase.supplierId,
      { session },
    );

    const hydratedItems = await this.hydratePurchaseItems(
      db,
      businessId,
      purchase.items,
      { session },
    );

    const lineDiscountSum = hydratedItems.reduce(
      (sum, item) => sum + toMoney(item.discount || 0),
      0,
    );
    const lineTaxSum = hydratedItems.reduce(
      (sum, item) => sum + toMoney(item.tax || 0),
      0,
    );
    const headerDiscount = Math.max(
      0,
      toMoney(purchase.discount || 0) - toMoney(lineDiscountSum),
    );
    const headerTax = Math.max(
      0,
      toMoney(purchase.tax || 0) - toMoney(lineTaxSum),
    );

    const recalculated = this.calculatePurchaseTotals(
      hydratedItems,
      headerDiscount,
      headerTax,
    );

    const finalItems = recalculated.items;
    const grandTotal = recalculated.grandTotal;

    const movements = [];
    for (const item of finalItems) {
      const result = await this.stock.applyMovement(
        db,
        {
          businessId,
          productId: item.productId,
          variantId: item.variantId,
          movementType: MOVEMENT_TYPES.PURCHASE,
          quantity: item.quantity,
          referenceType: 'purchase',
          referenceId: purchase.id,
          reason: `Purchase ${purchase.purchaseNumber}`,
          unitCost: item.unitCost,
          createdBy: userId,
          productName: item.productNameSnapshot,
        },
        { session },
      );
      movements.push(result.movement);

      await db.collection('supplier_price_history').insertOne(
        {
          id: await nextTenantId(db, 'supplier_price_history', businessId, {
            session,
          }),
          businessId,
          supplierId: supplier.id,
          productId: item.productId,
          variantId: item.variantId,
          unitPrice: item.unitCost,
          purchasedAt: purchase.purchaseDate || new Date(),
          purchaseId: purchase.id,
          createdAt: new Date(),
        },
        { session },
      );
    }

    const { entry: ledgerEntry } = await this.ledger.appendLedgerEntry(
      db,
      {
        businessId,
        supplierId: supplier.id,
        entryType: ENTRY_TYPES.PURCHASE,
        referenceType: 'purchase',
        referenceId: purchase.id,
        debit: 0,
        credit: grandTotal,
        description: `Purchase ${purchase.purchaseNumber}`,
        createdBy: userId,
      },
      { session },
    );

    const confirmedAt = new Date();
    await db.collection('purchases').updateOne(
      { businessId, id: purchase.id },
      {
        $set: {
          items: finalItems,
          subtotal: recalculated.subtotal,
          discount: recalculated.discount,
          tax: recalculated.tax,
          grandTotal,
          paidAmount: toMoney(purchase.paidAmount || 0),
          remainingAmount: toMoney(
            grandTotal - toMoney(purchase.paidAmount || 0),
          ),
          status: PURCHASE_STATUSES.CONFIRMED,
          stockApplied: true,
          confirmedBy: userId,
          confirmedAt,
          supplierName: supplier.name,
          updatedBy: userId,
          updatedAt: confirmedAt,
        },
      },
      { session },
    );

    const updated = await db.collection('purchases').findOne(
      { businessId, id: purchase.id },
      { session },
    );

    return { purchase: updated, movements, ledgerEntry, supplier };
  }

  async confirmPurchase(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = this.db();
    const session = await this.connection.startSession();
    let result: Awaited<ReturnType<PurchasesService['confirmPurchaseInSession']>>;
    try {
      await session.withTransaction(async () => {
        result = await this.confirmPurchaseInSession(
          db,
          {
            businessId: tenant.businessId,
            purchaseId: id,
            userId: auth.user.id,
          },
          { session: session as unknown as ClientSession },
        );
      });
    } catch (error) {
      throwCoded(error);
    } finally {
      await session.endSession();
    }

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'PURCHASE_CONFIRMED',
      entity: 'purchase',
      entityId: result!.purchase!.id,
      newValues: {
        purchaseNumber: result!.purchase!.purchaseNumber,
        supplierId: result!.purchase!.supplierId,
        supplierName: result!.supplier.name,
        grandTotal: result!.purchase!.grandTotal,
        movementCount: result!.movements.length,
        ledgerEntryId: result!.ledgerEntry.id,
      },
      meta: {
        businessId: tenant.businessId,
        confirmedBy: auth.user.id,
        confirmedAt: result!.purchase!.confirmedAt,
      },
    });

    return {
      purchase: publicPurchase(result!.purchase),
      movements: result!.movements.map((m) => ({
        id: m.id,
        productId: m.productId,
        quantity: m.quantity,
        balanceAfter: m.balanceAfter,
        movementType: m.movementType,
      })),
      ledgerEntry: publicLedgerEntry(result!.ledgerEntry),
    };
  }

  async cancelPurchase(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('purchases').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
    }

    if (existing.status === PURCHASE_STATUSES.CANCELLED) {
      throw new AppError(409, 'INVALID_STATE', 'Purchase already cancelled');
    }

    if (existing.status === PURCHASE_STATUSES.CONFIRMED) {
      throw new AppError(
        409,
        'CONFIRMED_CANCEL_DEFERRED',
        'Confirmed purchase cancellation is deferred to a later phase (requires stock + payable reversal). Cancel drafts only in Phase 3.',
      );
    }

    if (existing.status !== PURCHASE_STATUSES.DRAFT) {
      throw new AppError(409, 'INVALID_STATE', 'Invalid purchase status');
    }

    const cancelledAt = new Date();
    await db.collection('purchases').updateOne(filter, {
      $set: {
        status: PURCHASE_STATUSES.CANCELLED,
        cancelledBy: auth.user.id,
        cancelledAt,
        updatedBy: auth.user.id,
        updatedAt: cancelledAt,
      },
    });
    const updated = await db.collection('purchases').findOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'PURCHASE_CANCELLED',
      entity: 'purchase',
      entityId: updated!.id,
      oldValues: { status: existing.status },
      newValues: { status: PURCHASE_STATUSES.CANCELLED },
    });

    return publicPurchase(updated);
  }

  async deletePurchase(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('purchases').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'PURCHASE_NOT_FOUND', 'Purchase not found');
    }
    if (existing.status === PURCHASE_STATUSES.CONFIRMED) {
      throw new AppError(
        409,
        'PURCHASE_NOT_DELETABLE',
        'Confirmed purchases cannot be deleted',
      );
    }

    await db.collection('purchases').deleteOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'PURCHASE_CANCELLED',
      entity: 'purchase',
      entityId: existing.id,
      oldValues: { status: existing.status },
      newValues: { deleted: true },
    });

    return { message: 'Purchase deleted', id: existing.id };
  }

  async purchasePriceReport(
    tenant: TenantContext,
    query: Record<string, unknown>,
  ) {
    return this.prices.getPurchasePriceReport(this.db(), {
      businessId: tenant.businessId,
      q: toOptionalString(query.q),
    });
  }

  async purchasePriceDetail(tenant: TenantContext, productId: string) {
    const detail = await this.prices.getPurchasePriceDetail(this.db(), {
      businessId: tenant.businessId,
      productId,
    });
    if (!detail) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }
    return detail;
  }

  async purchasePriceHints(
    tenant: TenantContext,
    query: Record<string, unknown>,
  ) {
    const productId = toOptionalNumber(query.productId);
    if (productId == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'productId is required');
    }
    const hints = await this.prices.getPurchasePriceHints(this.db(), {
      businessId: tenant.businessId,
      productId,
      supplierId: toOptionalNumber(query.supplierId),
    });
    if (!hints) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }
    return hints;
  }
}
