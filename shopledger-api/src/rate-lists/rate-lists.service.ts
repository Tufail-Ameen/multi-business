import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { sortCatalogItems } from '../catalog/catalog-sort.js';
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
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import type {
  BulkOutreachDto,
  CreateRateListDto,
  DuplicateRateListDto,
  SendRateListDto,
  UpdateRateListDto,
} from './rate-lists.dto.js';

export const RATE_LIST_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  SENT: 'SENT',
  ARCHIVED: 'ARCHIVED',
});

const SEND_CHANNELS = new Set(['link', 'whatsapp', 'email']);
const SALE_INVOICE_STATUSES = new Set(['pending', 'paid']);

function parsePositiveId(value: unknown) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

function productSalePrice(
  product: Record<string, any>,
  variant: Record<string, any> | null,
) {
  if (variant && variant.salePrice != null) return toMoney(variant.salePrice);
  if (product.salePrice != null) return toMoney(product.salePrice);
  if (product.printRate != null) return toMoney(product.printRate);
  if (product.price != null) return toMoney(product.price);
  return 0;
}

function catalogItemsFromProducts(
  products: Record<string, any>[],
  categoriesById: Map<number, Record<string, any>>,
) {
  const items = (products || [])
    .filter((product) => product && product.status !== 'archived')
    .map((product) => {
      const price = productSalePrice(product, null);
      const category =
        categoriesById instanceof Map
          ? categoriesById.get(product.categoryId)
          : null;
      return {
        productId: product.id,
        productName: product.name,
        unit: product.unit || 'pcs',
        customPrice: toMoney(price),
        category: product.category || null,
        categoryId: product.categoryId ?? null,
        categorySortOrder: toOptionalNumber(category?.sortOrder),
      };
    })
    .filter((item) => item.productId != null && item.productName);
  const categories =
    categoriesById instanceof Map ? [...categoriesById.values()] : [];
  return sortCatalogItems(items, categories);
}

function fingerprintRateListItems(items: Record<string, any>[]) {
  return (items || [])
    .map((item) => `${item.productId}:${item.customPrice}`)
    .sort()
    .join('|');
}

function publicRateListItem(
  item: Record<string, any>,
  purchase: Record<string, any> | null,
  product: Record<string, any> | null,
  category: Record<string, any> | null,
) {
  return {
    productId: item.productId,
    variantId: item.variantId ?? null,
    productName: item.productName,
    sku: item.sku || null,
    unit: item.unit || 'pcs',
    variantName: item.variantName || null,
    defaultPrice: toMoney(item.defaultPrice),
    customPrice: toMoney(item.customPrice),
    category: product?.category || item.category || null,
    categoryId: product?.categoryId ?? item.categoryId ?? null,
    categorySortOrder: toOptionalNumber(
      category?.sortOrder ?? item.categorySortOrder,
    ),
    soldQty: Number(purchase?.soldQty) || 0,
    lastBoughtAt: purchase?.lastBoughtAt || null,
  };
}

function purchaseForItem(
  item: Record<string, any>,
  purchases: Map<number, Record<string, any>> | null,
) {
  if (!purchases || typeof purchases.get !== 'function') return null;
  return (
    purchases.get(Number(item.productId)) ||
    purchases.get(item.productId) ||
    null
  );
}

export function publicRateList(
  list: Record<string, any> | null | undefined,
  extras: Record<string, any> = {},
) {
  if (!list) return list;
  const { purchases, productsById, categoriesById, ...rest } = extras;
  return {
    id: list.id,
    businessId: list.businessId,
    clientId: list.clientId,
    clientName: list.clientName || null,
    number: list.number,
    title: list.title || null,
    notes: list.notes || null,
    status: list.status,
    items: Array.isArray(list.items)
      ? list.items.map((item: Record<string, any>) => {
          const product =
            productsById instanceof Map ? productsById.get(item.productId) : null;
          const categoryId = product?.categoryId ?? item.categoryId;
          const category =
            categoriesById instanceof Map
              ? categoriesById.get(categoryId) ||
                categoriesById.get(Number(categoryId))
              : null;
          return publicRateListItem(
            item,
            purchaseForItem(item, purchases),
            product,
            category,
          );
        })
      : [],
    itemCount: Array.isArray(list.items)
      ? list.items.length
      : Number(list.itemCount) || 0,
    sentAt: list.sentAt || null,
    sentBy: list.sentBy || null,
    sendChannel: list.sendChannel || null,
    shareToken: list.shareToken || null,
    sharePath: list.shareToken ? `/public/rate-lists/${list.shareToken}` : null,
    storePath: list.shareToken ? `/public/store/${list.shareToken}` : null,
    expiresAt: list.expiresAt || null,
    createdBy: list.createdBy || null,
    updatedBy: list.updatedBy || null,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
    ...rest,
  };
}

export function publicRateListSummary(list: Record<string, any>) {
  const { items, ...summary } = publicRateList(list) as Record<string, any>;
  return summary;
}

function publicShareItem(
  item: Record<string, any>,
  product: Record<string, any> | undefined,
) {
  const currentStock =
    product?.currentStock != null
      ? Number(product.currentStock)
      : product?.stock != null
        ? Number(product.stock)
        : null;
  return {
    productId: item.productId,
    variantId: item.variantId ?? null,
    productName: item.productName,
    sku: item.sku || null,
    unit: item.unit || 'pcs',
    variantName: item.variantName || null,
    price: toMoney(item.customPrice),
    imageUrl: product?.imageUrl || null,
    currentStock,
  };
}

export function publicShareRateList(
  list: Record<string, any>,
  productsById = new Map<number, Record<string, any>>(),
) {
  return {
    number: list.number,
    title: list.title || null,
    notes: list.notes || null,
    clientName: list.clientName || null,
    sentAt: list.sentAt || null,
    expiresAt: list.expiresAt || null,
    items: Array.isArray(list.items)
      ? list.items.map((item: Record<string, any>) =>
          publicShareItem(item, productsById.get(item.productId)),
        )
      : [],
  };
}

export function publicStoreFromRateList(
  list: Record<string, any>,
  {
    productsById = new Map(),
    businessName = null,
    currency = 'Rs',
  }: {
    productsById?: Map<number, Record<string, any>>;
    businessName?: string | null;
    currency?: string;
  } = {},
) {
  return {
    kind: 'rate-list',
    requiresCustomer: false,
    title: list.title || list.number,
    notes: list.notes || null,
    clientName: list.clientName || null,
    businessName: businessName || null,
    currency,
    sentAt: list.sentAt || null,
    expiresAt: list.expiresAt || null,
    items: Array.isArray(list.items)
      ? list.items.map((item: Record<string, any>) => {
          const product = productsById.get(item.productId);
          const share = publicShareItem(item, product);
          return {
            productId: share.productId,
            variantId: share.variantId,
            name: share.productName,
            sku: share.sku,
            unit: share.unit,
            variantName: share.variantName,
            price: share.price,
            imageUrl: share.imageUrl,
            currentStock: share.currentStock,
            description: product?.description || null,
            category: product?.category || null,
            categoryId: product?.categoryId ?? null,
          };
        })
      : [],
  };
}

@Injectable()
export class RateListsService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  db(): Db {
    return getDb(this.connection);
  }

  async loadClientPurchaseStats(
    db: Db,
    businessId: string,
    clientId: unknown,
  ) {
    const stats = new Map<number, { soldQty: number; lastBoughtAt: string | null }>();
    const id = parsePositiveId(clientId);
    if (id == null) return stats;
    const invoices = await db
      .collection('invoices')
      .find(
        {
          businessId,
          clientId: id,
          status: { $in: [...SALE_INVOICE_STATUSES] },
        },
        { projection: { items: 1, issueDate: 1, createdAt: 1 } },
      )
      .toArray();

    for (const invoice of invoices) {
      const when = new Date(invoice.issueDate || invoice.createdAt || 0);
      const whenMs = when.getTime();
      const whenIso =
        Number.isFinite(whenMs) && whenMs > 0 ? when.toISOString() : null;
      for (const item of invoice.items || []) {
        const productId = Number(item.productId);
        if (!Number.isFinite(productId)) continue;
        const qty = Number(item.quantity) || 0;
        if (qty <= 0) continue;
        const prev = stats.get(productId) || { soldQty: 0, lastBoughtAt: null };
        prev.soldQty += qty;
        if (
          whenIso &&
          (!prev.lastBoughtAt ||
            whenMs > new Date(prev.lastBoughtAt).getTime())
        ) {
          prev.lastBoughtAt = whenIso;
        }
        stats.set(productId, prev);
      }
    }
    return stats;
  }

  async loadProductsForRateList(
    db: Db,
    list: Record<string, any>,
    { session }: { session?: ClientSession } = {},
  ) {
    const ids = [
      ...new Set(
        (list.items || [])
          .map((item: Record<string, any>) => item.productId)
          .filter((id: unknown) => id != null),
      ),
    ];
    if (!ids.length) return new Map<number, Record<string, any>>();
    const products = await db
      .collection('products')
      .find({ businessId: list.businessId, id: { $in: ids } }, { session })
      .toArray();
    return new Map(products.map((product) => [product.id, product]));
  }

  private async loadCategoriesById(
    db: Db,
    businessId: string,
    ids: unknown[],
    { session }: { session?: ClientSession } = {},
  ) {
    const categoryIds = [
      ...new Set(
        (ids || [])
          .map((id) => Number(id))
          .filter((id) => Number.isInteger(id) && id >= 1),
      ),
    ];
    if (!categoryIds.length) return new Map<number, Record<string, any>>();
    const rows = await db
      .collection('categories')
      .find({ businessId, id: { $in: categoryIds } }, { session })
      .toArray();
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async loadCategoriesForList(
    db: Db,
    list: Record<string, any>,
    productsById: Map<number, Record<string, any>>,
    { session }: { session?: ClientSession } = {},
  ) {
    const ids = [
      ...[...(productsById?.values?.() || [])].map(
        (product) => product.categoryId,
      ),
      ...(list?.items || []).map((item: Record<string, any>) => item.categoryId),
    ];
    return this.loadCategoriesById(db, list.businessId, ids, { session });
  }

  async loadPublicSentRateList(token: unknown) {
    const shareToken = toOptionalString(token);
    if (!shareToken) {
      throw new AppError(404, 'SHARE_LINK_NOT_FOUND', 'Rate list not found');
    }
    const list = await this.db().collection('rate_lists').findOne({
      shareToken,
      status: RATE_LIST_STATUSES.SENT,
    });
    if (!list) {
      throw new AppError(404, 'SHARE_LINK_NOT_FOUND', 'Rate list not found');
    }
    if (list.expiresAt && new Date(list.expiresAt).getTime() < Date.now()) {
      throw new AppError(
        410,
        'SHARE_LINK_EXPIRED',
        'This rate list link has expired',
      );
    }
    return list;
  }

  private newShareToken() {
    return randomBytes(32).toString('hex');
  }

  private parseExpiresAt(value: unknown) {
    if (value == null || value === '') return null;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) {
      throw codedError(400, 'VALIDATION_ERROR', 'expiresAt must be a valid date');
    }
    return date;
  }

  private async assertClient(db: Db, businessId: string, clientId: unknown) {
    const id = parsePositiveId(clientId);
    if (id == null) {
      throw codedError(400, 'VALIDATION_ERROR', 'clientId is required');
    }
    const client = await db.collection('clients').findOne({ businessId, id });
    if (!client) {
      throw codedError(404, 'CLIENT_NOT_FOUND', 'Client not found');
    }
    return client;
  }

  private async hydrateRateListItems(
    db: Db,
    businessId: string,
    rawItems: unknown,
  ) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw codedError(
        400,
        'VALIDATION_ERROR',
        'Rate list requires at least one product',
      );
    }

    const parsed = [];
    const seen = new Set<string>();
    const productIds = new Set<number>();
    const variantIds = new Set<number>();

    for (const raw of rawItems as Record<string, unknown>[]) {
      const productId = toOptionalNumber(raw.productId);
      const variantId = toOptionalNumber(raw.variantId);
      if (productId == null) {
        throw codedError(400, 'VALIDATION_ERROR', 'Each line requires productId');
      }

      const key = `${productId}:${variantId ?? ''}`;
      if (seen.has(key)) {
        throw codedError(400, 'DUPLICATE_PRODUCT', 'Duplicate product in rate list');
      }
      seen.add(key);
      productIds.add(productId);
      if (variantId != null) variantIds.add(variantId);

      let customPrice: number | null = null;
      if (hasOwn(raw, 'customPrice')) {
        customPrice = toOptionalNumber(raw.customPrice);
        if (
          raw.customPrice !== null &&
          raw.customPrice !== '' &&
          customPrice == null
        ) {
          throw codedError(
            400,
            'VALIDATION_ERROR',
            'customPrice must be a number',
          );
        }
        if (customPrice != null && customPrice < 0) {
          throw codedError(400, 'VALIDATION_ERROR', 'customPrice must be >= 0');
        }
      }

      parsed.push({ productId, variantId, customPrice });
    }

    const products = await db
      .collection('products')
      .find({ businessId, id: { $in: [...productIds] } })
      .toArray();
    const productById = new Map(products.map((p) => [p.id, p]));
    const categoriesById = await this.loadCategoriesById(
      db,
      businessId,
      products.map((product) => product.categoryId),
    );

    let variantById = new Map<number, Record<string, any>>();
    if (variantIds.size) {
      const variants = await db
        .collection('product_variants')
        .find({
          businessId,
          id: { $in: [...variantIds] },
        })
        .toArray();
      variantById = new Map(variants.map((v) => [v.id, v]));
    }

    return parsed.map((line) => {
      const product = productById.get(line.productId);
      if (!product) {
        throw codedError(
          400,
          'INVALID_PRODUCT',
          `Product ${line.productId} not found in this business`,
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
      if (line.variantId != null) {
        variant = variantById.get(line.variantId);
        if (!variant || variant.productId !== product.id) {
          throw codedError(
            400,
            'INVALID_VARIANT',
            `Variant ${line.variantId} not found for product ${product.id}`,
          );
        }
      }

      const defaultPrice = productSalePrice(product, variant || null);
      const customPrice =
        line.customPrice != null ? toMoney(line.customPrice) : defaultPrice;

      return {
        productId: product.id,
        variantId: variant ? variant.id : null,
        productName: product.name,
        sku: (variant && variant.sku) || product.sku || null,
        unit: product.unit || 'pcs',
        variantName: variant ? variant.name : null,
        defaultPrice,
        customPrice,
        category: product.category || null,
        categoryId: product.categoryId ?? null,
        categorySortOrder: toOptionalNumber(
          categoriesById.get(product.categoryId)?.sortOrder,
        ),
      };
    });
  }

  private assertDraft(list: Record<string, any>) {
    if (list.status !== RATE_LIST_STATUSES.DRAFT) {
      throw new AppError(
        409,
        'RATE_LIST_LOCKED',
        'Only draft rate lists can be edited',
      );
    }
  }

  async list(tenant: TenantContext, query: Record<string, unknown>) {
    const db = this.db();
    const filter: Record<string, any> = { businessId: tenant.businessId };
    const clientId = parsePositiveId(query.clientId);
    if (query.clientId != null && query.clientId !== '') {
      if (clientId == null) {
        throw new AppError(400, 'VALIDATION_ERROR', 'clientId is invalid');
      }
      filter.clientId = clientId;
    }
    const status = toOptionalString(query.status);
    if (status) {
      const normalized = status.toUpperCase();
      if (!Object.values(RATE_LIST_STATUSES).includes(normalized as never)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
      }
      filter.status = normalized;
    }
    const q = toOptionalString(query.q);
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [{ title: rx }, { number: rx }, { clientName: rx }];
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      db.collection('rate_lists').countDocuments(filter),
      db
        .collection('rate_lists')
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    return {
      rateLists: rows.map((row) => publicRateListSummary(row)),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit) || 0,
      },
    };
  }

  async bulkOutreach(tenant: TenantContext, body: BulkOutreachDto) {
    const db = this.db();
    const rawIds = Array.isArray(body?.clientIds) ? body.clientIds : [];
    const clientIds = [
      ...new Set(
        rawIds
          .map(parsePositiveId)
          .filter((id): id is number => id != null),
      ),
    ];
    if (!clientIds.length) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Select at least one shop');
    }
    if (clientIds.length > 300) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Select at most 300 shops at a time',
      );
    }

    const [clients, lists, products, categories] = await Promise.all([
      db
        .collection('clients')
        .find({ businessId: tenant.businessId, id: { $in: clientIds } })
        .toArray(),
      db
        .collection('rate_lists')
        .find({
          businessId: tenant.businessId,
          clientId: { $in: clientIds },
          status: { $ne: RATE_LIST_STATUSES.ARCHIVED },
        })
        .toArray(),
      db
        .collection('products')
        .find({
          businessId: tenant.businessId,
          status: { $ne: 'archived' },
        })
        .toArray(),
      db
        .collection('categories')
        .find({ businessId: tenant.businessId })
        .toArray(),
    ]);
    const clientById = new Map(clients.map((row) => [row.id, row]));
    const productById = new Map(products.map((row) => [row.id, row]));
    const categoryById = new Map(categories.map((row) => [row.id, row]));
    const listsByClient = new Map<number, Record<string, any>[]>();
    for (const list of lists) {
      const bucket = listsByClient.get(list.clientId) || [];
      bucket.push(list);
      listsByClient.set(list.clientId, bucket);
    }
    const catalogItems = catalogItemsFromProducts(products, categoryById);
    const catalogFingerprint = fingerprintRateListItems(catalogItems);

    const skipped = [];
    const ready = [];
    for (const clientId of clientIds) {
      const client = clientById.get(clientId);
      if (!client) {
        skipped.push({
          clientId,
          name: null,
          phone: null,
          reason: 'not_found',
        });
        continue;
      }
      const phone = String(client.phone || '').trim();
      if (!phone) {
        skipped.push({
          clientId,
          name: client.name || null,
          phone: null,
          reason: 'no_phone',
        });
        continue;
      }
      const open = (listsByClient.get(clientId) || []).filter(
        (list) => Array.isArray(list.items) && list.items.length > 0,
      );
      const picked = open.sort((a, b) => {
        const aTime = new Date(
          a.updatedAt || a.sentAt || a.createdAt || 0,
        ).getTime();
        const bTime = new Date(
          b.updatedAt || b.sentAt || b.createdAt || 0,
        ).getTime();
        return bTime - aTime;
      })[0];
      const items = picked
        ? (picked.items || []).map((item: Record<string, any>) => {
            const product = productById.get(item.productId);
            const categoryId = product?.categoryId ?? item.categoryId;
            const category = categoryById.get(categoryId);
            return {
              productId: item.productId,
              productName: item.productName,
              unit: item.unit || 'pcs',
              customPrice: toMoney(item.customPrice),
              category: product?.category || item.category || null,
              categoryId: categoryId ?? null,
              categorySortOrder: toOptionalNumber(category?.sortOrder),
            };
          })
        : catalogItems;
      if (!items.length) {
        skipped.push({
          clientId,
          name: client.name || null,
          phone,
          reason: 'no_list',
        });
        continue;
      }
      ready.push({
        clientId,
        name: client.name || null,
        phone,
        rateListId: picked ? picked.id : null,
        source: picked ? 'assigned' : 'catalog',
        itemCount: items.length,
        items,
        fingerprint: picked
          ? fingerprintRateListItems(items)
          : catalogFingerprint,
      });
    }

    const grouped = new Map<string, typeof ready>();
    for (const row of ready) {
      const bucket = grouped.get(row.fingerprint) || [];
      bucket.push(row);
      grouped.set(row.fingerprint, bucket);
    }
    const groups = [...grouped.values()]
      .map((recipients) => ({
        kind: recipients.length >= 2 ? 'shared' : 'custom',
        source: recipients.every((row) => row.source === 'catalog')
          ? 'catalog'
          : 'assigned',
        fingerprint: recipients[0].fingerprint,
        itemCount: recipients[0].itemCount,
        items: recipients[0].items,
        recipients: recipients.map((row) => ({
          clientId: row.clientId,
          name: row.name,
          phone: row.phone,
          rateListId: row.rateListId,
        })),
      }))
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'shared' ? -1 : 1;
        return b.recipients.length - a.recipients.length;
      });

    return {
      selected: clientIds.length,
      ready: ready.length,
      skipped,
      groups,
    };
  }

  async listForClient(
    tenant: TenantContext,
    clientId: string,
    query: Record<string, unknown>,
  ) {
    const db = this.db();
    let client;
    try {
      client = await this.assertClient(db, tenant.businessId, clientId);
    } catch (error) {
      throwCoded(error);
    }
    const paging = parseListPagination(query);
    const { rows, pagination } = await paginateFind(
      db.collection('rate_lists'),
      { businessId: tenant.businessId, clientId: client!.id },
      { ...paging, sort: { createdAt: -1 } },
    );
    return {
      clientId: client!.id,
      clientName: client!.name || null,
      rateLists: rows.map((row) => publicRateListSummary(row)),
      pagination,
    };
  }

  async get(tenant: TenantContext, id: string) {
    const parsed = parsePositiveId(id);
    if (parsed == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid rate list id');
    }
    const db = this.db();
    const list = await db.collection('rate_lists').findOne({
      id: parsed,
      businessId: tenant.businessId,
    });
    if (!list) {
      throw new AppError(404, 'RATE_LIST_NOT_FOUND', 'Rate list not found');
    }
    const purchases = await this.loadClientPurchaseStats(
      db,
      tenant.businessId,
      list.clientId,
    );
    const productsById = await this.loadProductsForRateList(db, list);
    const categoriesById = await this.loadCategoriesForList(
      db,
      list,
      productsById,
    );
    return publicRateList(list, { purchases, productsById, categoriesById });
  }

  async create(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateRateListDto,
  ) {
    const db = this.db();
    let client;
    try {
      client = await this.assertClient(db, tenant.businessId, body.clientId);
    } catch (error) {
      throwCoded(error);
    }
    let items;
    try {
      items = await this.hydrateRateListItems(
        db,
        tenant.businessId,
        body.items,
      );
    } catch (error) {
      throwCoded(error);
    }

    const id = await nextTenantId(db, 'rate_lists', tenant.businessId);
    const list = {
      id,
      businessId: tenant.businessId,
      clientId: client!.id,
      clientName: client!.name || null,
      number: `RL-${String(id).padStart(5, '0')}`,
      title:
        toOptionalString(body.title) || `Rate list for ${client!.name}`,
      notes: toOptionalString(body.notes),
      status: RATE_LIST_STATUSES.DRAFT,
      items,
      itemCount: items!.length,
      sentAt: null,
      sentBy: null,
      sendChannel: null,
      shareToken: null,
      expiresAt: null,
      createdBy: auth.user.id,
      updatedBy: auth.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await db.collection('rate_lists').insertOne(list);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'RATE_LIST_CREATED',
      entity: 'rate_list',
      entityId: list.id,
      newValues: {
        number: list.number,
        clientId: list.clientId,
        itemCount: list.itemCount,
        status: list.status,
      },
    });

    return publicRateList(list);
  }

  async update(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateRateListDto,
  ) {
    const parsed = parsePositiveId(id);
    if (parsed == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid rate list id');
    }
    const db = this.db();
    const filter = { id: parsed, businessId: tenant.businessId };
    const existing = await db.collection('rate_lists').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'RATE_LIST_NOT_FOUND', 'Rate list not found');
    }
    this.assertDraft(existing);

    const raw = body as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };

    if (hasOwn(raw, 'title')) {
      updates.title = toOptionalString(raw.title);
    }
    if (hasOwn(raw, 'notes')) {
      updates.notes = toOptionalString(raw.notes);
    }
    if (hasOwn(raw, 'clientId')) {
      let client;
      try {
        client = await this.assertClient(db, tenant.businessId, raw.clientId);
      } catch (error) {
        throwCoded(error);
      }
      updates.clientId = client!.id;
      updates.clientName = client!.name || null;
    }
    if (hasOwn(raw, 'items')) {
      try {
        updates.items = await this.hydrateRateListItems(
          db,
          tenant.businessId,
          raw.items,
        );
        updates.itemCount = (updates.items as unknown[]).length;
      } catch (error) {
        throwCoded(error);
      }
    }

    await db.collection('rate_lists').updateOne(filter, { $set: updates });
    const updated = await db.collection('rate_lists').findOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'RATE_LIST_UPDATED',
      entity: 'rate_list',
      entityId: updated!.id,
      oldValues: {
        itemCount: existing.itemCount,
        clientId: existing.clientId,
      },
      newValues: {
        itemCount: updated!.itemCount,
        clientId: updated!.clientId,
      },
    });

    return publicRateList(updated);
  }

  async remove(tenant: TenantContext, auth: AuthContext, id: string) {
    const parsed = parsePositiveId(id);
    if (parsed == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid rate list id');
    }
    const db = this.db();
    const filter = { id: parsed, businessId: tenant.businessId };
    const existing = await db.collection('rate_lists').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'RATE_LIST_NOT_FOUND', 'Rate list not found');
    }

    if (existing.status === RATE_LIST_STATUSES.DRAFT) {
      await db.collection('rate_lists').deleteOne(filter);
      await writeAuditLog(db, {
        businessId: tenant.businessId,
        actorId: auth.user.id,
        actorName: actorDisplayName(auth.user),
        action: 'RATE_LIST_DELETED',
        entity: 'rate_list',
        entityId: existing.id,
        oldValues: { number: existing.number, status: existing.status },
      });
      return { message: 'Rate list deleted', id: existing.id };
    }

    if (existing.status === RATE_LIST_STATUSES.ARCHIVED) {
      return {
        message: 'Rate list already archived',
        id: existing.id,
        status: existing.status,
      };
    }

    await db.collection('rate_lists').updateOne(filter, {
      $set: {
        status: RATE_LIST_STATUSES.ARCHIVED,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
      },
    });
    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'RATE_LIST_ARCHIVED',
      entity: 'rate_list',
      entityId: existing.id,
      oldValues: { status: existing.status },
      newValues: { status: RATE_LIST_STATUSES.ARCHIVED },
    });
    return {
      message: 'Rate list archived',
      id: existing.id,
      status: RATE_LIST_STATUSES.ARCHIVED,
    };
  }

  async send(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: SendRateListDto,
  ) {
    const parsed = parsePositiveId(id);
    if (parsed == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid rate list id');
    }
    const db = this.db();
    const filter = { id: parsed, businessId: tenant.businessId };
    const existing = await db.collection('rate_lists').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'RATE_LIST_NOT_FOUND', 'Rate list not found');
    }
    if (existing.status === RATE_LIST_STATUSES.ARCHIVED) {
      throw new AppError(
        409,
        'RATE_LIST_NOT_SENDABLE',
        'Archived rate lists cannot be sent',
      );
    }
    if (!Array.isArray(existing.items) || existing.items.length === 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Rate list has no products to send',
      );
    }

    let expiresAt = existing.expiresAt || null;
    const raw = (body || {}) as Record<string, unknown>;
    if (hasOwn(raw, 'expiresAt')) {
      try {
        expiresAt = this.parseExpiresAt(raw.expiresAt);
      } catch (error) {
        throwCoded(error);
      }
    }

    const channelRaw = toOptionalString(raw.channel);
    const sendChannel = channelRaw
      ? channelRaw.toLowerCase()
      : existing.sendChannel || 'link';
    if (!SEND_CHANNELS.has(sendChannel)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'channel must be link, whatsapp, or email',
      );
    }

    const rotateToken =
      existing.status === RATE_LIST_STATUSES.DRAFT || raw.rotateToken === true;
    const shareToken =
      rotateToken || !existing.shareToken
        ? this.newShareToken()
        : existing.shareToken;

    const updates = {
      status: RATE_LIST_STATUSES.SENT,
      sentAt: new Date(),
      sentBy: auth.user.id,
      sendChannel,
      shareToken,
      expiresAt,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };

    await db.collection('rate_lists').updateOne(filter, { $set: updates });
    const updated = await db.collection('rate_lists').findOne(filter);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action:
        existing.status === RATE_LIST_STATUSES.DRAFT
          ? 'RATE_LIST_SENT'
          : 'RATE_LIST_RESENT',
      entity: 'rate_list',
      entityId: updated!.id,
      newValues: {
        number: updated!.number,
        clientId: updated!.clientId,
        sendChannel: updated!.sendChannel,
      },
    });

    return publicRateList(updated);
  }

  async duplicate(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: DuplicateRateListDto,
  ) {
    const parsed = parsePositiveId(id);
    if (parsed == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid rate list id');
    }
    const db = this.db();
    const existing = await db.collection('rate_lists').findOne({
      id: parsed,
      businessId: tenant.businessId,
    });
    if (!existing) {
      throw new AppError(404, 'RATE_LIST_NOT_FOUND', 'Rate list not found');
    }

    const raw = (body || {}) as Record<string, unknown>;
    const clientId = hasOwn(raw, 'clientId') ? raw.clientId : existing.clientId;
    let client;
    try {
      client = await this.assertClient(db, tenant.businessId, clientId);
    } catch (error) {
      throwCoded(error);
    }

    const sourceItems = (existing.items || []).map(
      (item: Record<string, any>) => ({
        productId: item.productId,
        variantId: item.variantId,
        customPrice: item.customPrice,
      }),
    );
    let items;
    try {
      items = await this.hydrateRateListItems(
        db,
        tenant.businessId,
        sourceItems,
      );
    } catch (error) {
      throwCoded(error);
    }

    const nextId = await nextTenantId(db, 'rate_lists', tenant.businessId);
    const list = {
      id: nextId,
      businessId: tenant.businessId,
      clientId: client!.id,
      clientName: client!.name || null,
      number: `RL-${String(nextId).padStart(5, '0')}`,
      title:
        toOptionalString(raw.title) ||
        (existing.title
          ? `${existing.title} (copy)`
          : `Rate list for ${client!.name}`),
      notes: existing.notes || null,
      status: RATE_LIST_STATUSES.DRAFT,
      items,
      itemCount: items!.length,
      sentAt: null,
      sentBy: null,
      sendChannel: null,
      shareToken: null,
      expiresAt: null,
      createdBy: auth.user.id,
      updatedBy: auth.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await db.collection('rate_lists').insertOne(list);
    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'RATE_LIST_DUPLICATED',
      entity: 'rate_list',
      entityId: list.id,
      meta: { sourceId: existing.id },
    });

    return publicRateList(list);
  }

  async publicGet(token: string) {
    const list = await this.loadPublicSentRateList(token);
    const productsById = await this.loadProductsForRateList(this.db(), list);
    return { rateList: publicShareRateList(list, productsById) };
  }
}
