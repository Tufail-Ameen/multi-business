import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { codedError, throwCoded } from '../common/errors/coded-error.js';
import { toNumber } from '../common/utils/coerce.js';
import { ensureBusinessSettings } from '../database/business-seed.js';
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';

export const MOVEMENT_TYPES = Object.freeze({
  OPENING_STOCK: 'OPENING_STOCK',
  PURCHASE: 'PURCHASE',
  SALE: 'SALE',
  SALE_RETURN: 'SALE_RETURN',
  PURCHASE_RETURN: 'PURCHASE_RETURN',
  DAMAGE: 'DAMAGE',
  ADJUSTMENT: 'ADJUSTMENT',
  STOCK_TRANSFER: 'STOCK_TRANSFER',
});

const MOVEMENT_TYPE_SET = new Set<string>(Object.values(MOVEMENT_TYPES));

export function stockFieldsFromQuantity(quantity: unknown) {
  const qty = toNumber(quantity, 0);
  return { currentStock: qty, stock: qty };
}

export type MovementPayload = {
  businessId: string;
  productId: unknown;
  variantId?: unknown;
  movementType: string;
  quantity: unknown;
  referenceType?: string | null;
  referenceId?: unknown;
  reason?: string | null;
  unitCost?: unknown;
  createdBy?: string | null;
  productName?: string | null;
  allowNegativeOverride?: boolean | null;
};

@Injectable()
export class StockService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private db(): Db {
    return getDb(this.connection);
  }

  async sumLedgerStock(
    db: Db,
    {
      businessId,
      productId,
      variantId = null,
    }: { businessId: string; productId: unknown; variantId?: unknown },
    { session }: { session?: ClientSession } = {},
  ) {
    const match: Record<string, unknown> = {
      businessId,
      productId: Number(productId),
    };
    if (variantId == null) {
      match.$or = [{ variantId: null }, { variantId: { $exists: false } }];
    } else {
      match.variantId = Number(variantId);
    }

    const rows = await db
      .collection('inventory_movements')
      .aggregate(
        [{ $match: match }, { $group: { _id: null, total: { $sum: '$quantity' } } }],
        session ? { session } : undefined,
      )
      .toArray();

    return toNumber(rows[0]?.total, 0);
  }

  async getCurrentStock(
    db: Db,
    {
      businessId,
      productId,
      variantId = null,
    }: { businessId: string; productId: unknown; variantId?: unknown },
    {
      session,
      preferLedger = false,
    }: { session?: ClientSession; preferLedger?: boolean } = {},
  ) {
    if (variantId != null) {
      const variant = await db.collection('product_variants').findOne(
        {
          businessId,
          productId: Number(productId),
          id: Number(variantId),
        },
        { session },
      );
      if (!variant) return null;
      if (!preferLedger && variant.currentStock != null) {
        return toNumber(variant.currentStock, 0);
      }
      return this.sumLedgerStock(
        db,
        { businessId, productId, variantId },
        { session },
      );
    }

    const product = await db.collection('products').findOne(
      { businessId, id: Number(productId) },
      { session },
    );
    if (!product) return null;

    if (!preferLedger) {
      if (product.currentStock != null) return toNumber(product.currentStock, 0);
      if (product.stock != null) return toNumber(product.stock, 0);
    }

    return this.sumLedgerStock(
      db,
      { businessId, productId, variantId: null },
      { session },
    );
  }

  async checkAvailableStock(
    db: Db,
    {
      businessId,
      productId,
      variantId = null,
      requestedQuantity,
    }: {
      businessId: string;
      productId: unknown;
      variantId?: unknown;
      requestedQuantity: unknown;
    },
    { session }: { session?: ClientSession } = {},
  ) {
    const requested = toNumber(requestedQuantity, NaN);
    if (!Number.isFinite(requested) || requested < 0) {
      return {
        ok: false,
        available: 0,
        requested,
        allowNegativeStock: false,
        reason: 'INVALID_QUANTITY',
      };
    }

    const available = await this.getCurrentStock(
      db,
      { businessId, productId, variantId },
      { session },
    );
    if (available == null) {
      return {
        ok: false,
        available: 0,
        requested,
        allowNegativeStock: false,
        reason: 'PRODUCT_NOT_FOUND',
      };
    }

    const settings = await ensureBusinessSettings(db, businessId, { session });
    const allowNegativeStock = settings.allowNegativeStock === true;

    if (!allowNegativeStock && requested > available) {
      return {
        ok: false,
        available,
        requested,
        allowNegativeStock,
        reason: 'INSUFFICIENT_STOCK',
      };
    }

    return {
      ok: true,
      available,
      requested,
      allowNegativeStock,
      reason: null,
    };
  }

  async applyMovement(
    db: Db,
    payload: MovementPayload,
    { session }: { session?: ClientSession } = {},
  ) {
    const {
      businessId,
      productId,
      variantId = null,
      movementType,
      quantity,
      referenceType = null,
      referenceId = null,
      reason = null,
      unitCost = null,
      createdBy = null,
      productName = null,
      allowNegativeOverride = null,
    } = payload;

    if (!businessId) {
      throw codedError(400, 'VALIDATION_ERROR', 'businessId is required');
    }
    if (!MOVEMENT_TYPE_SET.has(movementType)) {
      throw codedError(
        400,
        'INVALID_MOVEMENT_TYPE',
        `Invalid movement type: ${movementType}`,
      );
    }

    const qty = toNumber(quantity, NaN);
    if (!Number.isFinite(qty) || qty === 0) {
      throw codedError(
        400,
        'INVALID_QUANTITY',
        'Movement quantity must be a non-zero number',
      );
    }

    const product = await db.collection('products').findOne(
      { businessId, id: Number(productId) },
      { session },
    );
    if (!product) {
      throw codedError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    let variant = null;
    if (variantId != null) {
      variant = await db.collection('product_variants').findOne(
        {
          businessId,
          productId: Number(productId),
          id: Number(variantId),
        },
        { session },
      );
      if (!variant) {
        throw codedError(404, 'VARIANT_NOT_FOUND', 'Product variant not found');
      }
    }

    const previousQuantity = (await this.getCurrentStock(
      db,
      {
        businessId,
        productId: product.id,
        variantId: variant ? variant.id : null,
      },
      { session },
    )) as number;
    const resultingQuantity = previousQuantity + qty;

    const settings = await ensureBusinessSettings(db, businessId, { session });
    const allowNegative =
      allowNegativeOverride != null
        ? allowNegativeOverride
        : settings.allowNegativeStock === true;

    if (!allowNegative && resultingQuantity < 0) {
      throw codedError(
        409,
        'INSUFFICIENT_STOCK',
        `Insufficient stock. Available ${previousQuantity}, change ${qty}`,
        {
          available: previousQuantity,
          quantity: qty,
          resultingQuantity,
        },
      );
    }

    const movementId = await nextTenantId(db, 'inventory_movements', businessId, {
      session,
    });

    const movement = {
      id: movementId,
      businessId,
      productId: product.id,
      variantId: variant ? variant.id : null,
      productName: productName || product.name || null,
      movementType,
      type: movementType,
      quantity: qty,
      previousQuantity,
      resultingQuantity,
      balanceAfter: resultingQuantity,
      referenceType: referenceType || null,
      referenceId: referenceId == null ? null : String(referenceId),
      reason: reason ? String(reason).trim() : null,
      unitCost:
        unitCost == null || unitCost === ''
          ? null
          : Number.isFinite(Number(unitCost))
            ? Number(unitCost)
            : null,
      createdBy: createdBy || null,
      createdAt: new Date(),
    };

    await db
      .collection('inventory_movements')
      .insertOne(movement, session ? { session } : undefined);

    if (variant) {
      await db.collection('product_variants').updateOne(
        { businessId, id: variant.id },
        {
          $set: {
            ...stockFieldsFromQuantity(resultingQuantity),
            updatedAt: new Date(),
          },
        },
        session ? { session } : undefined,
      );

      const variantStocks = await db
        .collection('product_variants')
        .find({ businessId, productId: product.id }, { session })
        .project({ currentStock: 1, stock: 1 })
        .toArray();
      const productTotal = variantStocks.reduce(
        (sum, row) =>
          sum +
          toNumber(
            row.currentStock != null ? row.currentStock : row.stock,
            0,
          ),
        0,
      );
      await db.collection('products').updateOne(
        { businessId, id: product.id },
        {
          $set: {
            ...stockFieldsFromQuantity(productTotal),
            updatedAt: new Date(),
          },
        },
        session ? { session } : undefined,
      );
    } else {
      await db.collection('products').updateOne(
        { businessId, id: product.id },
        {
          $set: {
            ...stockFieldsFromQuantity(resultingQuantity),
            updatedAt: new Date(),
          },
        },
        session ? { session } : undefined,
      );
    }

    const updatedProduct = await db.collection('products').findOne(
      { businessId, id: product.id },
      { session },
    );
    const updatedVariant = variant
      ? await db.collection('product_variants').findOne(
          { businessId, id: variant.id },
          { session },
        )
      : null;

    return {
      movement,
      previousQuantity,
      resultingQuantity,
      product: updatedProduct,
      variant: updatedVariant,
    };
  }

  async applyMovementTransactional(payload: MovementPayload) {
    const session = await this.connection.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await this.applyMovement(this.db(), payload, {
          session: session as unknown as ClientSession,
        });
      });
      return result!;
    } catch (error) {
      throwCoded(error);
    } finally {
      await session.endSession();
    }
  }

  async getCurrentStockForTenant(
    businessId: string,
    productId: unknown,
    variantId: unknown = null,
  ) {
    return this.getCurrentStock(this.db(), {
      businessId,
      productId,
      variantId,
    });
  }

  async checkStockForTenant(
    businessId: string,
    productId: unknown,
    requestedQuantity: unknown,
    variantId: unknown = null,
  ) {
    return this.checkAvailableStock(this.db(), {
      businessId,
      productId,
      variantId,
      requestedQuantity,
    });
  }
}
