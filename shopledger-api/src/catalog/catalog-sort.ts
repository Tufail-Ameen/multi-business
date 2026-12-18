import { toOptionalNumber } from '../common/utils/coerce.js';

type CatalogItem = Record<string, any>;

function catalogName(item: CatalogItem | null | undefined): string {
  return String(item?.name || item?.productName || '');
}

export function categoryRankMaps(categories: Array<Record<string, any>>) {
  const byId = new Map<number, number>();
  const byName = new Map<string, number>();
  for (const [index, category] of (categories || []).entries()) {
    const rank = Number.isFinite(Number(category?.sortOrder))
      ? Number(category.sortOrder)
      : index;
    if (category?.id != null) byId.set(Number(category.id), rank);
    const name = String(category?.name || '')
      .trim()
      .toLowerCase();
    if (name) byName.set(name, rank);
  }
  return { byId, byName };
}

export function categoryRankOf(
  item: CatalogItem,
  byId: Map<number, number>,
  byName: Map<string, number>,
) {
  const fromId = byId.get(Number(item?.categoryId));
  if (fromId != null) return fromId;
  const fromName = byName.get(
    String(item?.category || '')
      .trim()
      .toLowerCase(),
  );
  if (fromName != null) return fromName;
  const stamped = toOptionalNumber(item?.categorySortOrder);
  if (stamped != null) return stamped;
  return Number.POSITIVE_INFINITY;
}

export function compareCatalogItems(
  a: CatalogItem,
  b: CatalogItem,
  byId = new Map<number, number>(),
  byName = new Map<string, number>(),
) {
  const aRank = categoryRankOf(a, byId, byName);
  const bRank = categoryRankOf(b, byId, byName);
  if (aRank !== bRank) return aRank - bRank;
  const byItemName = catalogName(a).localeCompare(catalogName(b), undefined, {
    sensitivity: 'base',
  });
  if (byItemName) return byItemName;
  return Number(a?.id ?? a?.productId ?? 0) - Number(b?.id ?? b?.productId ?? 0);
}

export function sortCatalogItems<T extends CatalogItem>(
  items: T[],
  categories: Array<Record<string, any>>,
) {
  const { byId, byName } = categoryRankMaps(categories);
  return [...(items || [])].sort((a, b) =>
    compareCatalogItems(a, b, byId, byName),
  );
}

export function stampedSortOrder(
  item: CatalogItem,
  byId: Map<number, number>,
  byName: Map<string, number>,
) {
  const rank = categoryRankOf(item, byId, byName);
  return rank === Number.POSITIVE_INFINITY ? null : rank;
}
