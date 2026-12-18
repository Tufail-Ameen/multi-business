import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { sortCatalogItems } from '../catalog/catalog-sort.js';
import { AppError } from '../common/errors/app-error.js';
import { throwCoded } from '../common/errors/coded-error.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import { actorDisplayName, writeAuditLog } from '../common/utils/audit.js';
import {
  escapeRegex,
  hasOwn,
  toMoney,
  toOptionalNumber,
  toOptionalString,
} from '../common/utils/coerce.js';
import { withOptionalTransaction } from '../common/utils/mongo-session.js';
import {
  paginateArray,
  parseListPagination,
} from '../common/utils/pagination.js';
import { ensureBusinessSettings } from '../database/business-seed.js';
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import {
  INVOICE_STATUSES,
  InvoicesService,
} from '../invoices/invoices.service.js';
import {
  publicStoreFromRateList,
  RATE_LIST_STATUSES,
  RateListsService,
} from '../rate-lists/rate-lists.service.js';
import type {
  ConvertOrderDto,
  CreateOrderDto,
  PublicStoreOrderDto,
  StoreLinkDto,
  UpdateOrderDto,
} from './orders.dto.js';

export const ORDER_STATUSES = Object.freeze({
  PLACED: 'placed',
  CONFIRMED: 'confirmed',
  CONVERTED: 'converted',
  CANCELLED: 'cancelled',
});

const STATUS_SET = new Set(Object.values(ORDER_STATUSES));
const PATCHABLE_STATUSES = new Set([
  ORDER_STATUSES.CONFIRMED,
  ORDER_STATUSES.CANCELLED,
]);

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

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function plusDaysIso(days: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function publicOrder(order: Record<string, any> | null | undefined) {
  if (!order) return order;
  return {
    id: order.id,
    businessId: order.businessId,
    number: order.number,
    status: order.status,
    source: order.source || 'store',
    clientId: order.clientId,
    clientName: order.clientName || order.clientSnapshot?.name || '',
    clientPhone: order.clientPhone || order.clientSnapshot?.phone || '',
    clientArea: order.clientArea || order.clientSnapshot?.area || '',
    clientSnapshot: order.clientSnapshot || {},
    rateListId: order.rateListId ?? null,
    rateListNumber: order.rateListNumber || null,
    items: Array.isArray(order.items) ? order.items : [],
    subtotal: toMoney(order.subtotal),
    taxTotal: toMoney(order.taxTotal),
    total: toMoney(order.total),
    currency: order.currency || 'Rs',
    notes: order.notes || '',
    convertedInvoiceId: order.convertedInvoiceId ?? null,
    convertedAt: order.convertedAt || null,
    placedAt: order.placedAt || order.createdAt || null,
    createdBy: order.createdBy || null,
    updatedBy: order.updatedBy || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function publicStoreOrder(order: Record<string, any>) {
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    clientName: order.clientName || '',
    items: Array.isArray(order.items)
      ? order.items.map((item: Record<string, any>) => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          unitPrice: toMoney(item.unitPrice),
          lineTotal: toMoney(item.lineTotal),
          unit: item.unit || 'pcs',
        }))
      : [],
    subtotal: toMoney(order.subtotal),
    taxTotal: toMoney(order.taxTotal),
    total: toMoney(order.total),
    currency: order.currency || 'Rs',
    notes: order.notes || '',
    placedAt: order.placedAt || order.createdAt || null,
  };
}

function clientSnapshot(client: Record<string, any>) {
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

function rateListItemKey(item: Record<string, any>) {
  return `${item.productId}:${item.variantId ?? ''}`;
}

function rateListLineMap(list: Record<string, any>) {
  const map = new Map<string, Record<string, any>>();
  for (const item of list.items || []) {
    map.set(rateListItemKey(item), item);
    if (item.variantId == null) {
      map.set(String(item.productId), item);
    }
  }
  return map;
}

function totalsFromItems(items: Record<string, any>[]) {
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

function allowedOrderPatch(from: string, to: string) {
  if (from === to) return true;
  if (from === ORDER_STATUSES.PLACED) {
    return to === ORDER_STATUSES.CONFIRMED || to === ORDER_STATUSES.CANCELLED;
  }
  if (from === ORDER_STATUSES.CONFIRMED) {
    return to === ORDER_STATUSES.CANCELLED;
  }
  return false;
}

function newStoreToken() {
  return randomBytes(32).toString('hex');
}

function normalizePhone(value: unknown) {
  return String(value || '').replace(/[^\d+]/g, '');
}

function productCurrentStock(product: Record<string, any>) {
  if (product?.currentStock != null) return Number(product.currentStock);
  if (product?.stock != null) return Number(product.stock);
  return null;
}

function publicStoreFromCatalog(
  products: Record<string, any>[],
  {
    businessName = null,
    currency = 'Rs',
    title = 'Rate list',
  }: {
    businessName?: string | null;
    currency?: string;
    title?: string;
  } = {},
) {
  return {
    kind: 'catalog',
    requiresCustomer: true,
    title,
    notes: null,
    clientName: null,
    businessName: businessName || null,
    currency,
    sentAt: null,
    expiresAt: null,
    items: (products || []).map((product) => ({
      productId: product.id,
      variantId: null,
      name: product.name,
      sku: product.sku || null,
      unit: product.unit || 'pcs',
      variantName: null,
      price: productUnitPrice(product),
      imageUrl: product.imageUrl || null,
      currentStock: productCurrentStock(product),
      description: product.description || null,
      category: product.category || null,
      categoryId: product.categoryId ?? null,
    })),
  };
}

function storeLinkPayload(token: string) {
  return {
    storeToken: token,
    storePath: `/public/store/${token}`,
  };
}

@Injectable()
export class OrdersService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly invoices: InvoicesService,
    private readonly rateLists: RateListsService,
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

  private async hydrateStoreItems(
    db: Db,
    {
      businessId,
      rawItems,
      priceLines,
      session,
    }: {
      businessId: string;
      rawItems: unknown;
      priceLines: Map<string, Record<string, any>>;
      session?: ClientSession;
    },
  ) {
    if (!Array.isArray(rawItems) || !rawItems.length) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'At least one order item is required',
      );
    }
    if (rawItems.length > 50) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Orders can include at most 50 items',
      );
    }

    const merged = new Map<
      string,
      {
        productId: number;
        variantId: number | null;
        quantity: number;
        tax: number;
      }
    >();
    for (const raw of rawItems as Record<string, unknown>[]) {
      const productId = toOptionalNumber(raw.productId);
      const variantId = toOptionalNumber(raw.variantId);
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
      if (quantity > 10000) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Quantity is too large');
      }
      const key = `${productId}:${variantId ?? ''}`;
      const prev = merged.get(key);
      if (prev) {
        prev.quantity = toMoney(prev.quantity + quantity);
        continue;
      }
      merged.set(key, { productId, variantId, quantity, tax });
    }

    const productIds = [
      ...new Set([...merged.values()].map((row) => row.productId)),
    ];
    const products = await db
      .collection('products')
      .find({ businessId, id: { $in: productIds } }, { session })
      .toArray();
    const productById = new Map(products.map((p) => [p.id, p]));

    const items = [];
    for (const row of merged.values()) {
      const line =
        priceLines.get(`${row.productId}:${row.variantId ?? ''}`) ||
        (row.variantId == null ? priceLines.get(String(row.productId)) : null);
      if (!line) {
        throw new AppError(
          400,
          'PRODUCT_NOT_ON_RATE_LIST',
          'One or more products are not on this rate list',
        );
      }

      const product = productById.get(row.productId);
      if (!product) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
      }
      if (product.status === 'archived') {
        throw new AppError(
          400,
          'PRODUCT_ARCHIVED',
          `${product.name} is archived and cannot be ordered`,
        );
      }

      const unitPrice = toMoney(line.customPrice);
      const lineTotal = calcLineTotal(row.quantity, unitPrice, row.tax);
      items.push({
        productId: product.id,
        variantId: line.variantId ?? row.variantId ?? null,
        name: line.productName || product.name,
        sku: line.sku || product.sku || null,
        unit: line.unit || product.unit || 'pcs',
        quantity: row.quantity,
        unitPrice,
        tax: row.tax,
        lineTotal,
        imageUrl: product.imageUrl || null,
      });
    }
    return items;
  }

  private async hydrateCatalogItems(
    db: Db,
    businessId: string,
    rawItems: unknown,
    { session }: { session?: ClientSession } = {},
  ) {
    if (!Array.isArray(rawItems) || !rawItems.length) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'At least one order item is required',
      );
    }
    if (rawItems.length > 50) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Orders can include at most 50 items',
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
      if (product.status === 'archived' || product.status === 'inactive') {
        throw new AppError(
          400,
          'PRODUCT_ARCHIVED',
          `${product.name} is archived and cannot be ordered`,
        );
      }
      const unitPrice = productUnitPrice(product);
      const lineTotal = calcLineTotal(quantity, unitPrice, tax);
      items.push({
        productId: product.id,
        variantId: toOptionalNumber(raw.variantId),
        name: product.name,
        sku: product.sku || null,
        unit: product.unit || 'pcs',
        quantity,
        unitPrice,
        tax,
        lineTotal,
        imageUrl: product.imageUrl || null,
      });
    }
    return items;
  }

  private async insertOrderDocument(
    db: Db,
    {
      businessId,
      client,
      items,
      rateList,
      source,
      notes,
      currency,
      createdBy,
    }: {
      businessId: string;
      client: Record<string, any>;
      items: Record<string, any>[];
      rateList: Record<string, any> | null;
      source: string;
      notes?: string;
      currency?: string;
      createdBy?: string | null;
    },
    { session }: { session?: ClientSession } = {},
  ) {
    const settings = await ensureBusinessSettings(db, businessId, { session });
    const id = await nextTenantId(db, 'orders', businessId, { session });
    const prefix = settings.orderPrefix || 'ORD-';
    const snap = clientSnapshot(client);
    const totals = totalsFromItems(items);
    const now = new Date();
    const doc = {
      id,
      businessId,
      number: `${prefix}${String(id).padStart(5, '0')}`,
      status: ORDER_STATUSES.PLACED,
      source,
      clientId: client.id,
      clientName: snap.name,
      clientPhone: snap.phone,
      clientArea: snap.area,
      clientSnapshot: snap,
      rateListId: rateList ? rateList.id : null,
      rateListNumber: rateList ? rateList.number : null,
      items,
      ...totals,
      currency: currency || settings.currency || 'Rs',
      notes: notes || '',
      convertedInvoiceId: null,
      convertedAt: null,
      placedAt: now,
      createdBy: createdBy || null,
      updatedBy: createdBy || null,
      createdAt: now,
      updatedAt: now,
    };
    await db
      .collection('orders')
      .insertOne(doc, session ? { session } : undefined);
    return doc;
  }

  private async loadCatalogStoreProducts(
    db: Db,
    businessId: string,
    query: Record<string, unknown> = {},
  ) {
    const filter: Record<string, any> = {
      businessId,
      $and: [
        {
          $or: [
            { status: 'active' },
            { status: { $exists: false } },
            { status: null },
          ],
        },
      ],
    };
    const q = String(query.q || query.search || '').trim();
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' };
      filter.$and.push({
        $or: [{ name: rx }, { sku: rx }, { barcode: rx }, { unit: rx }],
      });
    }
    const paging = parseListPagination(query);
    const [all, categories] = await Promise.all([
      db.collection('products').find(filter).toArray(),
      db.collection('categories').find({ businessId }).toArray(),
    ]);
    const { rows, pagination } = paginateArray(
      sortCatalogItems(all, categories),
      paging,
    );
    return { products: rows, pagination };
  }

  private async resolvePublicStoreSource(token: unknown) {
    const shareToken = toOptionalString(token);
    if (!shareToken) {
      throw new AppError(404, 'SHARE_LINK_NOT_FOUND', 'Store not found');
    }

    const db = this.db();
    const list = await db.collection('rate_lists').findOne({
      shareToken,
      status: RATE_LIST_STATUSES.SENT,
    });
    if (list) {
      if (list.expiresAt && new Date(list.expiresAt).getTime() < Date.now()) {
        throw new AppError(
          410,
          'SHARE_LINK_EXPIRED',
          'This rate list link has expired',
        );
      }
      return {
        kind: 'rate-list' as const,
        list,
        businessId: list.businessId as string,
      };
    }

    const settings = await db.collection('business_settings').findOne({
      catalogStoreToken: shareToken,
    });
    if (!settings) {
      throw new AppError(404, 'SHARE_LINK_NOT_FOUND', 'Store not found');
    }
    return {
      kind: 'catalog' as const,
      settings,
      businessId: settings.businessId as string,
    };
  }

  private async ensureCatalogStoreToken(
    businessId: string,
    { rotate = false }: { rotate?: boolean } = {},
  ) {
    const db = this.db();
    const settings = await ensureBusinessSettings(db, businessId);
    if (!rotate && settings.catalogStoreToken) {
      return settings.catalogStoreToken as string;
    }
    const token = newStoreToken();
    await db.collection('business_settings').updateOne(
      { businessId },
      { $set: { catalogStoreToken: token, updatedAt: new Date() } },
    );
    return token;
  }

  private async ensureStoreCustomer(
    db: Db,
    businessId: string,
    { name, phone, area }: { name: unknown; phone: unknown; area: unknown },
    { session }: { session?: ClientSession } = {},
  ) {
    const clientName = toOptionalString(name);
    const clientPhone = normalizePhone(phone);
    const clientArea = toOptionalString(area) || '';
    if (!clientName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Name is required');
    }
    if (!clientPhone || clientPhone.replace(/\D/g, '').length < 7) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'A valid phone number is required',
      );
    }

    const existing = await db.collection('clients').findOne(
      { businessId, phone: clientPhone },
      { session },
    );
    if (existing) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (!existing.name && clientName) updates.name = clientName;
      if (!existing.area && clientArea) updates.area = clientArea;
      if (Object.keys(updates).length > 1) {
        await db.collection('clients').updateOne(
          { businessId, id: existing.id },
          { $set: updates },
          session ? { session } : undefined,
        );
        return { ...existing, ...updates };
      }
      return existing;
    }

    const now = new Date();
    const client = {
      id: await nextTenantId(db, 'clients', businessId, { session }),
      businessId,
      name: clientName,
      phone: clientPhone,
      area: clientArea,
      address: '',
      city: '',
      country: '',
      source: 'store',
      createdAt: now,
      updatedAt: now,
    };
    await db
      .collection('clients')
      .insertOne(client, session ? { session } : undefined);
    return client;
  }

  async publicStore(token: string, query: Record<string, unknown>) {
    const source = await this.resolvePublicStoreSource(token);
    const db = this.db();
    const business = await db.collection('businesses').findOne({
      id: source.businessId,
    });
    const settings = await ensureBusinessSettings(db, source.businessId);
    const extras = {
      businessName: business?.name || null,
      currency: settings.currency || 'Rs',
    };

    if (source.kind === 'catalog') {
      const { products, pagination } = await this.loadCatalogStoreProducts(
        db,
        source.businessId,
        query,
      );
      return {
        store: publicStoreFromCatalog(products, {
          ...extras,
          title: extras.businessName
            ? `${extras.businessName} — Rate list`
            : 'Rate list',
        }),
        pagination,
      };
    }

    const productsById = await this.rateLists.loadProductsForRateList(
      db,
      source.list,
    );
    return {
      store: publicStoreFromRateList(source.list, {
        productsById,
        ...extras,
      }),
    };
  }

  async publicPlaceOrder(token: string, body: PublicStoreOrderDto) {
    const source = await this.resolvePublicStoreSource(token);
    const db = this.db();
    const notes = toOptionalString(body?.notes) || '';
    let client;
    let items;
    let rateList = null;

    if (source.kind === 'catalog') {
      client = await this.ensureStoreCustomer(db, source.businessId, {
        name: body?.clientName || body?.name,
        phone: body?.clientPhone || body?.phone,
        area: body?.clientArea || body?.area,
      });
      items = await this.hydrateCatalogItems(
        db,
        source.businessId,
        body?.items,
      );
    } else {
      rateList = source.list;
      client = await this.findClient(
        db,
        rateList.businessId,
        rateList.clientId,
      );
      if (!client) {
        throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
      }
      items = await this.hydrateStoreItems(db, {
        businessId: rateList.businessId,
        rawItems: body?.items,
        priceLines: rateListLineMap(rateList),
      });
    }

    const order = await this.insertOrderDocument(db, {
      businessId: source.businessId,
      client,
      items,
      rateList,
      source: 'store',
      notes,
      createdBy: null,
    });

    await writeAuditLog(db, {
      businessId: source.businessId,
      actorId: null,
      actorName: client.name || 'store',
      action: 'ORDER_PLACED',
      entity: 'order',
      entityId: order.id,
      newValues: {
        number: order.number,
        total: order.total,
        source: 'store',
        kind: source.kind,
      },
    });

    return { order: publicStoreOrder(order) };
  }

  async getStoreLink(tenant: TenantContext) {
    const token = await this.ensureCatalogStoreToken(tenant.businessId);
    return storeLinkPayload(token);
  }

  async postStoreLink(tenant: TenantContext, body: StoreLinkDto) {
    const token = await this.ensureCatalogStoreToken(tenant.businessId, {
      rotate: body?.rotateToken === true,
    });
    return storeLinkPayload(token);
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
    const clientId = toOptionalNumber(query.clientId);
    if (clientId != null) filter.clientId = clientId;

    const page = Math.max(1, Number(query.page) || 1);
    const perPage = Math.min(
      100,
      Math.max(1, Number(query.per_page || query.limit) || 50),
    );
    const skip = (page - 1) * perPage;

    const [total, rows] = await Promise.all([
      db.collection('orders').countDocuments(filter),
      db
        .collection('orders')
        .find(filter)
        .sort({ id: -1 })
        .skip(skip)
        .limit(perPage)
        .toArray(),
    ]);

    return {
      orders: rows.map(publicOrder),
      pagination: {
        page,
        per_page: perPage,
        total,
        pages: Math.ceil(total / perPage) || 1,
      },
    };
  }

  async get(tenant: TenantContext, id: string) {
    const order = await this.db().collection('orders').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }
    return { order: publicOrder(order) };
  }

  async create(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateOrderDto,
  ) {
    const db = this.db();
    const businessId = tenant.businessId;
    const clientId = body.clientId;
    if (clientId == null || clientId === '') {
      throw new AppError(400, 'VALIDATION_ERROR', 'clientId is required');
    }
    const client = await this.findClient(db, businessId, clientId);
    if (!client) {
      throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
    }

    let rateList = null;
    let items;
    const rateListId = toOptionalNumber(body.rateListId);
    if (rateListId != null) {
      rateList = await db.collection('rate_lists').findOne({
        businessId,
        id: rateListId,
      });
      if (!rateList) {
        throw new AppError(404, 'RATE_LIST_NOT_FOUND', 'Rate list not found');
      }
      if (Number(rateList.clientId) !== Number(client.id)) {
        throw new AppError(
          400,
          'RATE_LIST_CLIENT_MISMATCH',
          'Rate list does not belong to this client',
        );
      }
      items = await this.hydrateStoreItems(db, {
        businessId,
        rawItems: body.items,
        priceLines: rateListLineMap(rateList),
      });
    } else {
      items = await this.hydrateCatalogItems(db, businessId, body.items);
    }

    const order = await this.insertOrderDocument(db, {
      businessId,
      client,
      items,
      rateList,
      source: 'staff',
      notes: toOptionalString(body.notes) || '',
      createdBy: auth.user.id,
    });

    await writeAuditLog(db, {
      businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'ORDER_CREATED',
      entity: 'order',
      entityId: order.id,
      newValues: { number: order.number, total: order.total, source: 'staff' },
    });

    return { order: publicOrder(order) };
  }

  async update(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateOrderDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('orders').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }
    if (
      existing.status === ORDER_STATUSES.CONVERTED ||
      existing.status === ORDER_STATUSES.CANCELLED
    ) {
      throw new AppError(
        409,
        'ORDER_NOT_EDITABLE',
        'Converted or cancelled orders cannot be updated',
      );
    }

    const raw = body as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };

    if (hasOwn(raw, 'notes')) {
      updates.notes = toOptionalString(raw.notes) || '';
    }

    if (hasOwn(raw, 'status')) {
      const status = toOptionalString(raw.status);
      if (!status || !PATCHABLE_STATUSES.has(status as never)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
      }
      if (!allowedOrderPatch(existing.status, status)) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          `Cannot change order from ${existing.status} to ${status}`,
        );
      }
      updates.status = status;
    }

    await db.collection('orders').updateOne(filter, { $set: updates });
    const updated = await db.collection('orders').findOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'ORDER_UPDATED',
      entity: 'order',
      entityId: updated!.id,
      newValues: { status: updated!.status },
    });

    return { order: publicOrder(updated) };
  }

  async convert(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: ConvertOrderDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };

    try {
      const result = await withOptionalTransaction(
        this.connection,
        async (session) => {
          const existing = await db
            .collection('orders')
            .findOne(filter, { session });
          if (!existing) {
            throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
          }
          if (existing.status === ORDER_STATUSES.CANCELLED) {
            throw new AppError(
              409,
              'ORDER_CANCELLED',
              'Cancelled orders cannot be converted',
            );
          }
          if (
            existing.status === ORDER_STATUSES.CONVERTED ||
            existing.convertedInvoiceId
          ) {
            throw new AppError(
              409,
              'ORDER_ALREADY_CONVERTED',
              'Order is already converted to an invoice',
            );
          }

          const client = await this.findClient(
            db,
            tenant.businessId,
            existing.clientId,
            { session },
          );
          if (!client) {
            throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
          }

          const invoiceStatus =
            toOptionalString(body?.status) || INVOICE_STATUSES.PENDING;
          const invoice = await this.invoices.insertInvoiceDocument(
            db,
            {
              businessId: tenant.businessId,
              business: tenant.business,
              userId: auth.user.id,
              client,
              items: existing.items,
              issueDate:
                toOptionalString(body?.issueDate) || todayIsoDate(),
              dueDate: toOptionalString(body?.dueDate) || plusDaysIso(7),
              description:
                toOptionalString(body?.description) ||
                `Order ${existing.number}`,
              currency: existing.currency,
              status: invoiceStatus,
              sourceOrderId: existing.id,
              sourceRateListId: existing.rateListId,
            },
            { session },
          );

          const now = new Date();
          await db.collection('orders').updateOne(
            filter,
            {
              $set: {
                status: ORDER_STATUSES.CONVERTED,
                convertedInvoiceId: invoice.id,
                convertedAt: now,
                updatedBy: auth.user.id,
                updatedAt: now,
              },
            },
            session ? { session } : undefined,
          );

          const order = await db.collection('orders').findOne(filter, {
            session,
          });
          return { order, invoice };
        },
      );

      await writeAuditLog(db, {
        businessId: tenant.businessId,
        actorId: auth.user.id,
        actorName: actorDisplayName(auth.user),
        action: 'ORDER_CONVERTED',
        entity: 'order',
        entityId: result.order!.id,
        newValues: {
          invoiceId: result.invoice.id,
          invoiceNumber: result.invoice.number,
        },
      });

      return {
        order: publicOrder(result.order),
        invoice: {
          id: result.invoice.id,
          number: result.invoice.number,
          status: result.invoice.status,
          total: result.invoice.total,
          stockApplied: result.invoice.stockApplied === true,
        },
      };
    } catch (error) {
      throwCoded(error);
    }
  }
}
