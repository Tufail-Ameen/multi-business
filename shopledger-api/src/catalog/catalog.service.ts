import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { AppError } from '../common/errors/app-error.js';
import { throwCoded } from '../common/errors/coded-error.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import { actorDisplayName, writeAuditLog } from '../common/utils/audit.js';
import {
  escapeRegex,
  toOptionalNumber,
  toOptionalString,
} from '../common/utils/coerce.js';
import {
  paginateArray,
  paginateFind,
  parseListPagination,
} from '../common/utils/pagination.js';
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import { categoryRankMaps, sortCatalogItems, stampedSortOrder } from './catalog-sort.js';
import {
  compareCategoryRows,
  normalizeStatus,
  publicCategory,
  publicMovement,
  publicProduct,
  publicVariant,
} from './catalog.mapper.js';
import type {
  CheckStockDto,
  CreateCategoryDto,
  CreateProductDto,
  CreateVariantDto,
  InventoryAdjustDto,
  InventoryOpeningStockDto,
  ProductImageDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateVariantDto,
} from './catalog.dto.js';
import {
  isAllowedImageUrl,
  parseImageBase64,
  ProductImageService,
} from './product-image.service.js';
import { MOVEMENT_TYPES, StockService, stockFieldsFromQuantity } from './stock.service.js';
import { toNonNegNumber } from '../common/utils/coerce.js';

@Injectable()
export class CatalogService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly stock: StockService,
    private readonly images: ProductImageService,
  ) {}

  private db(): Db {
    return getDb(this.connection);
  }

  private parseOptionalImageUrl(value: unknown) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const url = String(value).trim();
    if (!isAllowedImageUrl(url)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'imageUrl must be an http(s) URL or /uploads path',
      );
    }
    return url;
  }

  private async nextCategorySortOrder(db: Db, businessId: string) {
    const last = await db
      .collection('categories')
      .find({ businessId, sortOrder: { $type: 'number' } })
      .sort({ sortOrder: -1 })
      .limit(1)
      .next();
    return (
      (last && Number.isFinite(Number(last.sortOrder))
        ? Number(last.sortOrder)
        : -1) + 1
    );
  }

  private async ensureCategorySortOrders(
    db: Db,
    businessId: string,
    actorId?: string,
  ) {
    const all = await db.collection('categories').find({ businessId }).toArray();
    if (!all.length || all.every((row) => toOptionalNumber(row.sortOrder) != null)) {
      return all;
    }
    all.sort(compareCategoryRows);
    const now = new Date();
    const extra = actorId ? { updatedBy: actorId } : {};
    await db.collection('categories').bulkWrite(
      all.map((row, index) => ({
        updateOne: {
          filter: { businessId, id: row.id },
          update: { $set: { sortOrder: index, updatedAt: now, ...extra } },
        },
      })),
    );
    return all.map((row, index) => ({ ...row, sortOrder: index }));
  }

  private async assertUniqueSku(
    db: Db,
    businessId: string,
    sku: string | null,
    {
      excludeProductId,
      excludeVariantId,
      session,
    }: {
      excludeProductId?: unknown;
      excludeVariantId?: unknown;
      session?: ClientSession;
    } = {},
  ) {
    if (!sku) return;
    const productClash = await db.collection('products').findOne(
      {
        businessId,
        sku,
        ...(excludeProductId != null
          ? { id: { $ne: Number(excludeProductId) } }
          : {}),
      },
      { session },
    );
    if (productClash) {
      throw new AppError(
        409,
        'DUPLICATE_SKU',
        `SKU '${sku}' already exists in this business`,
      );
    }
    const variantClash = await db.collection('product_variants').findOne(
      {
        businessId,
        sku,
        ...(excludeVariantId != null
          ? { id: { $ne: Number(excludeVariantId) } }
          : {}),
      },
      { session },
    );
    if (variantClash) {
      throw new AppError(
        409,
        'DUPLICATE_SKU',
        `SKU '${sku}' already exists on a variant in this business`,
      );
    }
  }

  private async assertUniqueBarcode(
    db: Db,
    businessId: string,
    barcode: string | null,
    {
      excludeProductId,
      excludeVariantId,
      session,
    }: {
      excludeProductId?: unknown;
      excludeVariantId?: unknown;
      session?: ClientSession;
    } = {},
  ) {
    if (!barcode) return;
    const productClash = await db.collection('products').findOne(
      {
        businessId,
        barcode,
        ...(excludeProductId != null
          ? { id: { $ne: Number(excludeProductId) } }
          : {}),
      },
      { session },
    );
    if (productClash) {
      throw new AppError(
        409,
        'DUPLICATE_BARCODE',
        `Barcode '${barcode}' already exists in this business`,
      );
    }
    const variantClash = await db.collection('product_variants').findOne(
      {
        businessId,
        barcode,
        ...(excludeVariantId != null
          ? { id: { $ne: Number(excludeVariantId) } }
          : {}),
      },
      { session },
    );
    if (variantClash) {
      throw new AppError(
        409,
        'DUPLICATE_BARCODE',
        `Barcode '${barcode}' already exists on a variant`,
      );
    }
  }

  async listCategories(
    tenant: TenantContext,
    auth: AuthContext,
    query: Record<string, unknown>,
  ) {
    const db = this.db();
    const filter: Record<string, unknown> = { businessId: tenant.businessId };
    const status = toOptionalString(query.status);
    if (status) filter.status = status;
    const q = toOptionalString(query.q);
    if (q) filter.name = { $regex: escapeRegex(q), $options: 'i' };

    const paging = parseListPagination(query, {
      defaultLimit: 100,
      maxLimit: 500,
    });
    await this.ensureCategorySortOrders(db, tenant.businessId, auth.user.id);
    const all = await db.collection('categories').find(filter).toArray();
    all.sort(compareCategoryRows);
    const { rows, pagination } = paginateArray(all, paging);
    return { categories: rows.map(publicCategory), pagination };
  }

  async getCategory(tenant: TenantContext, id: string) {
    const category = await this.db().collection('categories').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!category) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }
    return publicCategory(category);
  }

  async createCategory(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateCategoryDto,
  ) {
    const name = toOptionalString(body.name);
    if (!name) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Category name is required');
    }
    const db = this.db();
    const businessId = tenant.businessId;
    await this.ensureCategorySortOrders(db, businessId, auth.user.id);
    const existing = await db.collection('categories').findOne({
      businessId,
      name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
    });
    if (existing) {
      throw new AppError(
        409,
        'DUPLICATE_CATEGORY',
        `Category '${name}' already exists in this business`,
      );
    }

    const category = {
      id: await nextTenantId(db, 'categories', businessId),
      businessId,
      name,
      description: toOptionalString(body.description),
      status: normalizeStatus(body.status),
      sortOrder: await this.nextCategorySortOrder(db, businessId),
      createdBy: auth.user.id,
      updatedBy: auth.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('categories').insertOne(category);
    return publicCategory(category);
  }

  async reorderCategories(
    tenant: TenantContext,
    auth: AuthContext,
    body: ReorderCategoriesDto,
  ) {
    const rawIds = Array.isArray(body?.ids) ? body.ids : [];
    const ids: number[] = [];
    const seen = new Set<number>();
    for (const value of rawIds) {
      const id = Number(value);
      if (!Number.isInteger(id) || id < 1 || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    if (!ids.length) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Category order is required');
    }

    const db = this.db();
    const businessId = tenant.businessId;
    const all = await db.collection('categories').find({ businessId }).toArray();
    const byId = new Map(all.map((row) => [row.id, row]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }

    const ordered = ids.map((id) => byId.get(id)!);
    const rest = all.filter((row) => !seen.has(row.id)).sort(compareCategoryRows);
    const next = [...ordered, ...rest];
    const now = new Date();
    await db.collection('categories').bulkWrite(
      next.map((row, index) => ({
        updateOne: {
          filter: { businessId, id: row.id },
          update: {
            $set: {
              sortOrder: index,
              updatedBy: auth.user.id,
              updatedAt: now,
            },
          },
        },
      })),
    );

    const saved = await db.collection('categories').find({ businessId }).toArray();
    saved.sort(compareCategoryRows);
    return { categories: saved.map(publicCategory) };
  }

  async updateCategory(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateCategoryDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('categories').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }

    const updates: Record<string, unknown> = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };
    if (body.name !== undefined) {
      const name = toOptionalString(body.name);
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Category name is required');
      }
      const clash = await db.collection('categories').findOne({
        businessId: tenant.businessId,
        id: { $ne: existing.id },
        name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
      });
      if (clash) {
        throw new AppError(
          409,
          'DUPLICATE_CATEGORY',
          `Category '${name}' already exists in this business`,
        );
      }
      updates.name = name;
    }
    if (body.description !== undefined) {
      updates.description = toOptionalString(body.description);
    }
    if (body.status !== undefined) {
      updates.status = normalizeStatus(body.status);
    }

    await db.collection('categories').updateOne(filter, { $set: updates });
    return publicCategory((await db.collection('categories').findOne(filter))!);
  }

  async deleteCategory(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('categories').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }

    const productCount = await db.collection('products').countDocuments({
      businessId: tenant.businessId,
      categoryId: existing.id,
      status: { $ne: 'archived' },
    });

    if (productCount > 0) {
      await db.collection('categories').updateOne(filter, {
        $set: {
          status: 'inactive',
          updatedBy: auth.user.id,
          updatedAt: new Date(),
        },
      });
      return {
        message: 'Category archived because products still reference it',
        id: existing.id,
        archived: true,
      };
    }

    await db.collection('categories').deleteOne(filter);
    return { message: 'Category deleted', id: existing.id, archived: false };
  }

  async listProducts(tenant: TenantContext, query: Record<string, unknown>) {
    const db = this.db();
    const filter: Record<string, any> = { businessId: tenant.businessId };
    const q = toOptionalString(query.q || query.search);
    const sku = toOptionalString(query.sku);
    const barcode = toOptionalString(query.barcode);
    const categoryId = toOptionalNumber(query.categoryId);
    const status = toOptionalString(query.status);
    const lowStock = String(query.lowStock || '') === 'true';

    if (sku) filter.sku = { $regex: `^${escapeRegex(sku)}$`, $options: 'i' };
    if (barcode) filter.barcode = barcode;
    if (categoryId != null) filter.categoryId = categoryId;
    if (status === 'active') {
      filter.$and = [
        ...(filter.$and || []),
        {
          $or: [
            { status: 'active' },
            { status: { $exists: false } },
            { status: null },
          ],
        },
      ];
    } else if (status) {
      filter.status = status;
    } else {
      filter.status = { $ne: 'archived' };
    }

    if (q) {
      filter.$or = [
        { name: { $regex: escapeRegex(q), $options: 'i' } },
        { sku: { $regex: escapeRegex(q), $options: 'i' } },
        { barcode: { $regex: escapeRegex(q), $options: 'i' } },
        { brand: { $regex: escapeRegex(q), $options: 'i' } },
        { category: { $regex: escapeRegex(q), $options: 'i' } },
      ];
    }

    const paging = parseListPagination(query, {
      defaultLimit: 50,
      maxLimit: 100,
    });
    const businessId = tenant.businessId;
    const [all, categories] = await Promise.all([
      db.collection('products').find(filter).toArray(),
      db.collection('categories').find({ businessId }).toArray(),
    ]);
    const { byId, byName } = categoryRankMaps(categories);
    let products = sortCatalogItems(all, categories);
    if (lowStock) {
      products = products.filter((p) => {
        const current =
          p.currentStock != null ? Number(p.currentStock) : Number(p.stock || 0);
        const min =
          p.minimumStockLevel != null
            ? Number(p.minimumStockLevel)
            : Number(p.minStock || 0);
        return current < min;
      });
    }
    const { rows, pagination } = paginateArray(products, paging);
    return {
      products: rows.map((p) =>
        publicProduct(p, {
          categorySortOrder: stampedSortOrder(p, byId, byName),
        }),
      ),
      pagination,
    };
  }

  async listLowStock(tenant: TenantContext, query: Record<string, unknown>) {
    const products = await this.db()
      .collection('products')
      .find({
        businessId: tenant.businessId,
        status: { $ne: 'archived' },
      })
      .toArray();

    const low = products
      .map((p) => publicProduct(p)!)
      .filter((p) => p.currentStock < p.minimumStockLevel);
    const paging = parseListPagination(query);
    const { rows, pagination } = paginateArray(low, paging);
    return { products: rows, pagination };
  }

  async getProduct(tenant: TenantContext, id: string) {
    const db = this.db();
    const product = await db.collection('products').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const variants = await db
      .collection('product_variants')
      .find({
        businessId: tenant.businessId,
        productId: product.id,
      })
      .sort({ id: 1 })
      .toArray();

    return publicProduct(product, { variants: variants.map(publicVariant) });
  }

  async createProduct(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateProductDto,
  ) {
    const name = toOptionalString(body.name);
    if (!name) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Product name is required');
    }

    const db = this.db();
    const businessId = tenant.businessId;
    const sku = toOptionalString(body.sku);
    const barcode = toOptionalString(body.barcode);
    await this.assertUniqueSku(db, businessId, sku);
    await this.assertUniqueBarcode(db, businessId, barcode);

    let categoryId = toOptionalNumber(body.categoryId);
    let categoryName = toOptionalString(body.category);
    if (categoryId != null) {
      const cat = await db.collection('categories').findOne({
        businessId,
        id: categoryId,
      });
      if (!cat) {
        throw new AppError(400, 'INVALID_CATEGORY', 'Category not found');
      }
      categoryName = cat.name;
    }

    const purchasePrice = toOptionalNumber(body.purchasePrice ?? body.tpRate);
    const salePrice = toOptionalNumber(
      body.salePrice ?? body.printRate ?? body.price,
    );
    const wholesalePrice = toOptionalNumber(body.wholesalePrice);
    const minimumStockLevel = toNonNegNumber(
      body.minimumStockLevel ?? body.minStock,
      0,
    );
    const openingQty = toOptionalNumber(
      body.openingStock ?? body.stock ?? body.currentStock,
    );

    const product = {
      id: await nextTenantId(db, 'products', businessId),
      businessId,
      name,
      sku,
      barcode,
      categoryId,
      category: categoryName,
      brand: toOptionalString(body.brand),
      unit: toOptionalString(body.unit) || 'pcs',
      purchasePrice,
      salePrice,
      wholesalePrice,
      minimumStockLevel,
      minStock: minimumStockLevel,
      ...stockFieldsFromQuantity(0),
      status: normalizeStatus(body.status),
      description: toOptionalString(body.description),
      imageUrl: this.parseOptionalImageUrl(body.imageUrl),
      trackVariants: body.trackVariants === true,
      attributes:
        body.attributes && typeof body.attributes === 'object'
          ? body.attributes
          : null,
      tpRate: toOptionalNumber(body.tpRate) ?? purchasePrice,
      discountPercent: toOptionalNumber(body.discountPercent),
      netRate: toOptionalNumber(body.netRate),
      printRate:
        body.printRate !== undefined
          ? toOptionalNumber(body.printRate)
          : salePrice,
      price: salePrice,
      createdBy: auth.user.id,
      updatedBy: auth.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await db.collection('products').insertOne(product);

    let created = product;
    if (openingQty != null && openingQty > 0) {
      try {
        const { product: updated } = await this.stock.applyMovementTransactional({
          businessId,
          productId: product.id,
          movementType: MOVEMENT_TYPES.OPENING_STOCK,
          quantity: openingQty,
          reason: toOptionalString(body.openingReason) || 'Opening stock',
          referenceType: 'product',
          referenceId: product.id,
          createdBy: auth.user.id,
          productName: product.name,
        });
        created =
          updated ||
          ((await db.collection('products').findOne({
            businessId,
            id: product.id,
          })) as unknown as typeof product);
      } catch (error) {
        throwCoded(error);
      }
    }

    const variantInputs = Array.isArray(body.variants) ? body.variants : [];
    for (const input of variantInputs as Record<string, unknown>[]) {
      const vName = toOptionalString(input.name);
      if (!vName) continue;
      const vSku = toOptionalString(input.sku);
      const vBarcode = toOptionalString(input.barcode);
      await this.assertUniqueSku(db, businessId, vSku);
      await this.assertUniqueBarcode(db, businessId, vBarcode);
      const variant = {
        id: await nextTenantId(db, 'product_variants', businessId),
        businessId,
        productId: product.id,
        name: vName,
        sku: vSku,
        barcode: vBarcode,
        attributes:
          input.attributes && typeof input.attributes === 'object'
            ? input.attributes
            : {},
        purchasePrice: toOptionalNumber(input.purchasePrice),
        salePrice: toOptionalNumber(input.salePrice),
        wholesalePrice: toOptionalNumber(input.wholesalePrice),
        ...stockFieldsFromQuantity(0),
        status: normalizeStatus(input.status),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await db.collection('product_variants').insertOne(variant);

      const vOpening = toOptionalNumber(
        input.openingStock ?? input.stock ?? input.currentStock,
      );
      if (vOpening != null && vOpening > 0) {
        await this.stock.applyMovementTransactional({
          businessId,
          productId: product.id,
          variantId: variant.id,
          movementType: MOVEMENT_TYPES.OPENING_STOCK,
          quantity: vOpening,
          reason: 'Opening stock',
          referenceType: 'product_variant',
          referenceId: variant.id,
          createdBy: auth.user.id,
          productName: `${product.name} / ${variant.name}`,
        });
      }
    }

    if (variantInputs.length) {
      await db.collection('products').updateOne(
        { businessId, id: product.id },
        { $set: { trackVariants: true, updatedAt: new Date() } },
      );
      created = (await db.collection('products').findOne({
        businessId,
        id: product.id,
      })) as unknown as typeof product;
    }

    return publicProduct(created);
  }

  async updateProduct(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateProductDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('products').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const updates: Record<string, unknown> = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    };

    if (body.name !== undefined) {
      const name = toOptionalString(body.name);
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Product name is required');
      }
      updates.name = name;
    }

    if (body.sku !== undefined) {
      const sku = toOptionalString(body.sku);
      await this.assertUniqueSku(db, tenant.businessId, sku, {
        excludeProductId: existing.id,
      });
      updates.sku = sku;
    }

    if (body.barcode !== undefined) {
      const barcode = toOptionalString(body.barcode);
      await this.assertUniqueBarcode(db, tenant.businessId, barcode, {
        excludeProductId: existing.id,
      });
      updates.barcode = barcode;
    }

    if (body.categoryId !== undefined) {
      const categoryId = toOptionalNumber(body.categoryId);
      if (categoryId == null) {
        updates.categoryId = null;
      } else {
        const cat = await db.collection('categories').findOne({
          businessId: tenant.businessId,
          id: categoryId,
        });
        if (!cat) {
          throw new AppError(400, 'INVALID_CATEGORY', 'Category not found');
        }
        updates.categoryId = categoryId;
        updates.category = cat.name;
      }
    } else if (body.category !== undefined) {
      updates.category = toOptionalString(body.category);
    }

    if (body.brand !== undefined) updates.brand = toOptionalString(body.brand);
    if (body.unit !== undefined) {
      updates.unit = toOptionalString(body.unit) || 'pcs';
    }
    if (body.description !== undefined) {
      updates.description = toOptionalString(body.description);
    }
    if (body.imageUrl !== undefined) {
      const imageUrl = this.parseOptionalImageUrl(body.imageUrl);
      if (existing.imageUrl && existing.imageUrl !== imageUrl) {
        await this.images.removeProductImage(existing.imageUrl);
      }
      updates.imageUrl = imageUrl;
    }
    if (body.status !== undefined) {
      updates.status = normalizeStatus(body.status);
    }
    if (body.trackVariants !== undefined) {
      updates.trackVariants = body.trackVariants === true;
    }
    if (body.attributes !== undefined) {
      updates.attributes =
        body.attributes && typeof body.attributes === 'object'
          ? body.attributes
          : null;
    }

    if (body.purchasePrice !== undefined || body.tpRate !== undefined) {
      const purchasePrice = toOptionalNumber(body.purchasePrice ?? body.tpRate);
      updates.purchasePrice = purchasePrice;
      if (body.tpRate !== undefined) {
        updates.tpRate = toOptionalNumber(body.tpRate);
      } else if (purchasePrice != null) {
        updates.tpRate = purchasePrice;
      }
    }

    if (
      body.salePrice !== undefined ||
      body.printRate !== undefined ||
      body.price !== undefined
    ) {
      const salePrice = toOptionalNumber(
        body.salePrice ?? body.printRate ?? body.price,
      );
      updates.salePrice = salePrice;
      updates.price = salePrice;
      if (body.printRate !== undefined) {
        updates.printRate = toOptionalNumber(body.printRate);
      } else if (salePrice != null) {
        updates.printRate = salePrice;
      }
    }

    if (body.wholesalePrice !== undefined) {
      updates.wholesalePrice = toOptionalNumber(body.wholesalePrice);
    }

    if (body.minimumStockLevel !== undefined || body.minStock !== undefined) {
      const minimumStockLevel = toNonNegNumber(
        body.minimumStockLevel ?? body.minStock,
        0,
      );
      updates.minimumStockLevel = minimumStockLevel;
      updates.minStock = minimumStockLevel;
    }

    if (body.discountPercent !== undefined) {
      updates.discountPercent = toOptionalNumber(body.discountPercent);
    }
    if (body.netRate !== undefined) {
      updates.netRate = toOptionalNumber(body.netRate);
    }

    await db.collection('products').updateOne(filter, { $set: updates });
    return publicProduct(await db.collection('products').findOne(filter));
  }

  async setProductImage(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: ProductImageDto,
  ) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('products').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    let imageUrl: string | null = null;
    if (body?.imageUrl !== undefined && !body?.imageBase64) {
      imageUrl = this.parseOptionalImageUrl(body.imageUrl) ?? null;
      if (!imageUrl) {
        throw new AppError(400, 'VALIDATION_ERROR', 'imageUrl is required');
      }
    } else {
      const parsed = parseImageBase64(body?.imageBase64, body?.mimeType);
      if (!parsed) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Provide imageUrl or imageBase64',
        );
      }
      try {
        imageUrl = await this.images.saveProductImageBuffer({
          businessId: tenant.businessId,
          productId: existing.id,
          mimeType: parsed.mimeType,
          buffer: parsed.buffer,
        });
      } catch (error) {
        throwCoded(error);
      }
    }

    if (existing.imageUrl && existing.imageUrl !== imageUrl) {
      await this.images.removeProductImage(existing.imageUrl);
    }

    await db.collection('products').updateOne(filter, {
      $set: {
        imageUrl,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
      },
    });
    return publicProduct(await db.collection('products').findOne(filter));
  }

  async archiveProduct(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = this.db();
    const filter = { id: Number(id), businessId: tenant.businessId };
    const existing = await db.collection('products').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    await db.collection('products').updateOne(filter, {
      $set: {
        status: 'archived',
        updatedBy: auth.user.id,
        updatedAt: new Date(),
      },
    });
    return { message: 'Product archived', id: existing.id, archived: true };
  }

  async listVariants(tenant: TenantContext, id: string) {
    const db = this.db();
    const product = await db.collection('products').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }
    const variants = await db
      .collection('product_variants')
      .find({
        businessId: tenant.businessId,
        productId: product.id,
      })
      .sort({ id: 1 })
      .toArray();
    return { variants: variants.map(publicVariant) };
  }

  async createVariant(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: CreateVariantDto,
  ) {
    const db = this.db();
    const product = await db.collection('products').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const name = toOptionalString(body.name);
    if (!name) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Variant name is required');
    }

    const businessId = tenant.businessId;
    const sku = toOptionalString(body.sku);
    const barcode = toOptionalString(body.barcode);
    await this.assertUniqueSku(db, businessId, sku);
    await this.assertUniqueBarcode(db, businessId, barcode);

    const variant = {
      id: await nextTenantId(db, 'product_variants', businessId),
      businessId,
      productId: product.id,
      name,
      sku,
      barcode,
      attributes:
        body.attributes && typeof body.attributes === 'object'
          ? body.attributes
          : {},
      purchasePrice: toOptionalNumber(body.purchasePrice),
      salePrice: toOptionalNumber(body.salePrice),
      wholesalePrice: toOptionalNumber(body.wholesalePrice),
      ...stockFieldsFromQuantity(0),
      status: normalizeStatus(body.status),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('product_variants').insertOne(variant);
    await db.collection('products').updateOne(
      { businessId, id: product.id },
      { $set: { trackVariants: true, updatedAt: new Date() } },
    );

    const openingQty = toOptionalNumber(
      body.openingStock ?? body.stock ?? body.currentStock,
    );
    if (openingQty != null && openingQty > 0) {
      await this.stock.applyMovementTransactional({
        businessId,
        productId: product.id,
        variantId: variant.id,
        movementType: MOVEMENT_TYPES.OPENING_STOCK,
        quantity: openingQty,
        reason: 'Opening stock',
        referenceType: 'product_variant',
        referenceId: variant.id,
        createdBy: auth.user.id,
        productName: `${product.name} / ${variant.name}`,
      });
    }

    const saved = await db.collection('product_variants').findOne({
      businessId,
      id: variant.id,
    });
    return publicVariant(saved!);
  }

  async updateVariant(
    tenant: TenantContext,
    productId: string,
    variantId: string,
    body: UpdateVariantDto,
  ) {
    const db = this.db();
    const filter = {
      businessId: tenant.businessId,
      productId: Number(productId),
      id: Number(variantId),
    };
    const existing = await db.collection('product_variants').findOne(filter);
    if (!existing) {
      throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variant not found');
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) {
      const name = toOptionalString(body.name);
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Variant name is required');
      }
      updates.name = name;
    }
    if (body.sku !== undefined) {
      const sku = toOptionalString(body.sku);
      await this.assertUniqueSku(db, tenant.businessId, sku, {
        excludeVariantId: existing.id,
      });
      updates.sku = sku;
    }
    if (body.barcode !== undefined) {
      const barcode = toOptionalString(body.barcode);
      await this.assertUniqueBarcode(db, tenant.businessId, barcode, {
        excludeVariantId: existing.id,
      });
      updates.barcode = barcode;
    }
    if (body.attributes !== undefined) {
      updates.attributes =
        body.attributes && typeof body.attributes === 'object'
          ? body.attributes
          : {};
    }
    if (body.purchasePrice !== undefined) {
      updates.purchasePrice = toOptionalNumber(body.purchasePrice);
    }
    if (body.salePrice !== undefined) {
      updates.salePrice = toOptionalNumber(body.salePrice);
    }
    if (body.wholesalePrice !== undefined) {
      updates.wholesalePrice = toOptionalNumber(body.wholesalePrice);
    }
    if (body.status !== undefined) {
      updates.status = normalizeStatus(body.status);
    }

    await db.collection('product_variants').updateOne(filter, { $set: updates });
    return publicVariant((await db.collection('product_variants').findOne(filter))!);
  }

  async listMovements(tenant: TenantContext, query: Record<string, unknown>) {
    const filter: Record<string, unknown> = { businessId: tenant.businessId };
    const productId = toOptionalNumber(query.productId);
    const variantId = toOptionalNumber(query.variantId);
    const movementType = toOptionalString(query.movementType || query.type);

    if (productId != null) filter.productId = productId;
    if (variantId != null) filter.variantId = variantId;
    if (movementType) {
      filter.$or = [{ movementType }, { type: movementType }];
    }

    const paging = parseListPagination(query);
    const { rows, pagination } = await paginateFind(
      this.db().collection('inventory_movements'),
      filter,
      { ...paging, sort: { createdAt: -1, id: -1 } },
    );

    return { movements: rows.map(publicMovement), pagination };
  }

  async getStock(
    tenant: TenantContext,
    productId: string,
    query: Record<string, unknown>,
  ) {
    const variantId = toOptionalNumber(query.variantId);
    const available = await this.stock.getCurrentStockForTenant(
      tenant.businessId,
      Number(productId),
      variantId,
    );
    if (available == null) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }
    return {
      productId: Number(productId),
      variantId,
      currentStock: available,
      available,
    };
  }

  async checkStock(tenant: TenantContext, body: CheckStockDto) {
    const productId = toOptionalNumber(body.productId);
    const requestedQuantity = toOptionalNumber(body.requestedQuantity);
    if (productId == null || requestedQuantity == null) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'productId and requestedQuantity are required',
      );
    }
    return this.stock.checkStockForTenant(
      tenant.businessId,
      productId,
      requestedQuantity,
      toOptionalNumber(body.variantId),
    );
  }

  async adjustStock(
    tenant: TenantContext,
    auth: AuthContext,
    body: InventoryAdjustDto,
  ) {
    const productId = toOptionalNumber(body.productId);
    const quantity = toOptionalNumber(body.quantity);
    const reason = toOptionalString(body.reason);
    const variantId = toOptionalNumber(body.variantId);

    if (productId == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'productId is required');
    }
    if (quantity == null || quantity === 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'quantity must be a non-zero number',
      );
    }

    let result;
    try {
      result = await this.stock.applyMovementTransactional({
        businessId: tenant.businessId,
        productId,
        variantId,
        movementType: MOVEMENT_TYPES.ADJUSTMENT,
        quantity,
        reason,
        referenceType: 'adjustment',
        referenceId: null,
        unitCost: toOptionalNumber(body.unitCost),
        createdBy: auth.user.id,
      });
    } catch (error) {
      throwCoded(error);
    }

    const db = this.db();
    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'inventory.adjust',
      entity: 'product',
      entityId: productId,
      oldValues: { currentStock: result.previousQuantity },
      newValues: {
        currentStock: result.resultingQuantity,
        quantity,
        reason,
        variantId,
        movementId: result.movement.id,
      },
      meta: { movementType: MOVEMENT_TYPES.ADJUSTMENT },
    });

    return {
      movement: publicMovement(result.movement),
      product: publicProduct(
        await db.collection('products').findOne({
          businessId: tenant.businessId,
          id: productId,
        }),
      ),
    };
  }

  async openingStock(
    tenant: TenantContext,
    auth: AuthContext,
    body: InventoryOpeningStockDto,
  ) {
    const productId = toOptionalNumber(body.productId);
    const quantity = toOptionalNumber(body.quantity);
    const variantId = toOptionalNumber(body.variantId);
    const reason = toOptionalString(body.reason) || 'Opening stock';

    if (productId == null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'productId is required');
    }
    if (quantity == null || quantity <= 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'quantity must be a positive number',
      );
    }

    const db = this.db();
    const existingMovements = await db.collection('inventory_movements').countDocuments({
      businessId: tenant.businessId,
      productId,
      ...(variantId != null
        ? { variantId }
        : {
            $or: [{ variantId: null }, { variantId: { $exists: false } }],
          }),
    });
    if (existingMovements > 0) {
      throw new AppError(
        409,
        'OPENING_STOCK_EXISTS',
        'Opening stock can only be set when no movements exist; use adjustment instead',
      );
    }

    let result;
    try {
      result = await this.stock.applyMovementTransactional({
        businessId: tenant.businessId,
        productId,
        variantId,
        movementType: MOVEMENT_TYPES.OPENING_STOCK,
        quantity,
        reason,
        referenceType: 'opening_stock',
        referenceId: productId,
        unitCost: toOptionalNumber(body.unitCost),
        createdBy: auth.user.id,
      });
    } catch (error) {
      throwCoded(error);
    }

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'inventory.opening_stock',
      entity: 'product',
      entityId: productId,
      newValues: {
        quantity,
        reason,
        movementId: result.movement.id,
        currentStock: result.resultingQuantity,
      },
    });

    return {
      movement: publicMovement(result.movement),
      product: publicProduct(
        await db.collection('products').findOne({
          businessId: tenant.businessId,
          id: productId,
        }),
      ),
    };
  }
}
