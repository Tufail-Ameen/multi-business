import {
  toNonNegNumber,
  toOptionalNumber,
  toOptionalString,
} from '../common/utils/coerce.js';

export function normalizeStatus(value: unknown, fallback = 'active') {
  const s = String(value || fallback)
    .trim()
    .toLowerCase();
  if (s === 'inactive' || s === 'archived') return s;
  return 'active';
}

export function publicProduct(
  product: Record<string, any> | null | undefined,
  extras: Record<string, unknown> = {},
) {
  if (!product) return product;
  const currentStock =
    product.currentStock != null
      ? Number(product.currentStock)
      : product.stock != null
        ? Number(product.stock)
        : 0;
  const salePrice =
    product.salePrice != null
      ? Number(product.salePrice)
      : product.printRate != null
        ? Number(product.printRate)
        : product.price != null
          ? Number(product.price)
          : null;
  const purchasePrice =
    product.purchasePrice != null
      ? Number(product.purchasePrice)
      : product.tpRate != null
        ? Number(product.tpRate)
        : null;
  const minimumStockLevel =
    product.minimumStockLevel != null
      ? Number(product.minimumStockLevel)
      : product.minStock != null
        ? Number(product.minStock)
        : 0;

  const stockStatus = currentStock < minimumStockLevel ? 'LOW_STOCK' : 'OK';

  return {
    id: product.id,
    businessId: product.businessId,
    name: product.name,
    sku: product.sku || null,
    barcode: product.barcode || null,
    categoryId: product.categoryId ?? null,
    category: product.category || null,
    brand: product.brand || null,
    unit: product.unit || 'pcs',
    purchasePrice,
    salePrice,
    wholesalePrice:
      product.wholesalePrice != null ? Number(product.wholesalePrice) : null,
    minimumStockLevel,
    minStock: minimumStockLevel,
    currentStock,
    stock: currentStock,
    stockStatus,
    status: product.status || 'active',
    description: product.description || null,
    imageUrl: product.imageUrl || null,
    trackVariants: product.trackVariants === true,
    attributes: product.attributes || null,
    tpRate: product.tpRate != null ? Number(product.tpRate) : purchasePrice,
    discountPercent:
      product.discountPercent != null ? Number(product.discountPercent) : null,
    netRate: product.netRate != null ? Number(product.netRate) : null,
    printRate: product.printRate != null ? Number(product.printRate) : null,
    price: salePrice,
    createdBy: product.createdBy || null,
    updatedBy: product.updatedBy || null,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    ...extras,
  };
}

export function publicCategory(category: Record<string, any>) {
  return {
    id: category.id,
    businessId: category.businessId,
    name: category.name,
    description: category.description || null,
    status: category.status || 'active',
    sortOrder: toOptionalNumber(category.sortOrder),
    createdBy: category.createdBy || null,
    updatedBy: category.updatedBy || null,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

export function compareCategoryRows(a: Record<string, any>, b: Record<string, any>) {
  const ao = toOptionalNumber(a?.sortOrder);
  const bo = toOptionalNumber(b?.sortOrder);
  if (ao != null && bo != null && ao !== bo) return ao - bo;
  if (ao != null && bo == null) return -1;
  if (ao == null && bo != null) return 1;
  return String(a?.name || '').localeCompare(String(b?.name || ''), undefined, {
    sensitivity: 'base',
  });
}

export function publicVariant(variant: Record<string, any>) {
  const currentStock =
    variant.currentStock != null
      ? Number(variant.currentStock)
      : variant.stock != null
        ? Number(variant.stock)
        : 0;
  return {
    id: variant.id,
    businessId: variant.businessId,
    productId: variant.productId,
    name: variant.name,
    sku: variant.sku || null,
    barcode: variant.barcode || null,
    attributes: variant.attributes || {},
    purchasePrice:
      variant.purchasePrice != null ? Number(variant.purchasePrice) : null,
    salePrice: variant.salePrice != null ? Number(variant.salePrice) : null,
    wholesalePrice:
      variant.wholesalePrice != null ? Number(variant.wholesalePrice) : null,
    currentStock,
    stock: currentStock,
    status: variant.status || 'active',
    createdAt: variant.createdAt,
    updatedAt: variant.updatedAt,
  };
}

export function publicMovement(movement: Record<string, any>) {
  return {
    id: movement.id,
    businessId: movement.businessId,
    productId: movement.productId,
    variantId: movement.variantId ?? null,
    productName: movement.productName || null,
    movementType: movement.movementType || movement.type,
    type: movement.movementType || movement.type,
    quantity: movement.quantity,
    previousQuantity: movement.previousQuantity ?? null,
    resultingQuantity:
      movement.resultingQuantity ?? movement.balanceAfter ?? null,
    balanceAfter: movement.balanceAfter ?? movement.resultingQuantity ?? null,
    referenceType: movement.referenceType || null,
    referenceId: movement.referenceId || null,
    reason: movement.reason || null,
    unitCost: movement.unitCost ?? null,
    createdBy: movement.createdBy || null,
    createdAt: movement.createdAt,
  };
}

export { toNonNegNumber, toOptionalNumber, toOptionalString };
