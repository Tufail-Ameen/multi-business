export class CreateCategoryDto {
  name?: unknown;
  description?: unknown;
  status?: unknown;
}

export class UpdateCategoryDto extends CreateCategoryDto {}

export class ReorderCategoriesDto {
  ids?: unknown;
}

export class CreateProductDto {
  name?: unknown;
  sku?: unknown;
  barcode?: unknown;
  categoryId?: unknown;
  category?: unknown;
  brand?: unknown;
  unit?: unknown;
  purchasePrice?: unknown;
  salePrice?: unknown;
  wholesalePrice?: unknown;
  minimumStockLevel?: unknown;
  minStock?: unknown;
  openingStock?: unknown;
  stock?: unknown;
  currentStock?: unknown;
  openingReason?: unknown;
  status?: unknown;
  description?: unknown;
  imageUrl?: unknown;
  trackVariants?: unknown;
  attributes?: unknown;
  tpRate?: unknown;
  discountPercent?: unknown;
  netRate?: unknown;
  printRate?: unknown;
  price?: unknown;
  variants?: unknown;
}

export class UpdateProductDto extends CreateProductDto {}

export class ProductImageDto {
  imageUrl?: unknown;
  imageBase64?: unknown;
  mimeType?: unknown;
}

export class CreateVariantDto {
  name?: unknown;
  sku?: unknown;
  barcode?: unknown;
  attributes?: unknown;
  purchasePrice?: unknown;
  salePrice?: unknown;
  wholesalePrice?: unknown;
  status?: unknown;
  openingStock?: unknown;
  stock?: unknown;
  currentStock?: unknown;
}

export class UpdateVariantDto extends CreateVariantDto {}

export class InventoryAdjustDto {
  productId?: unknown;
  variantId?: unknown;
  quantity?: unknown;
  reason?: unknown;
  unitCost?: unknown;
}

export class InventoryOpeningStockDto extends InventoryAdjustDto {}

export class CheckStockDto {
  productId?: unknown;
  variantId?: unknown;
  requestedQuantity?: unknown;
}
