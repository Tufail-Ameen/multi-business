import type { Collection, Document, Sort } from 'mongodb';

export function parseListPagination(
  query: Record<string, unknown>,
  {
    defaultLimit = 50,
    maxLimit = 100,
  }: { defaultLimit?: number; maxLimit?: number } = {},
) {
  const page = Math.max(1, Number(query.page) || 1);
  const perPage = Math.min(
    maxLimit,
    Math.max(1, Number(query.per_page || query.limit) || defaultLimit),
  );
  return { page, perPage, skip: (page - 1) * perPage };
}

export function paginationMeta(page: number, perPage: number, total: number) {
  return {
    page,
    per_page: perPage,
    limit: perPage,
    total,
    pages: Math.ceil(total / perPage) || 1,
  };
}

export async function paginateFind(
  collection: Collection<Document>,
  filter: Document,
  {
    page,
    perPage,
    skip,
    sort,
  }: { page: number; perPage: number; skip: number; sort: Sort },
) {
  const [total, rows] = await Promise.all([
    collection.countDocuments(filter),
    collection.find(filter).sort(sort).skip(skip).limit(perPage).toArray(),
  ]);
  return { total, rows, pagination: paginationMeta(page, perPage, total) };
}

export function paginateArray<T>(
  items: T[],
  { page, perPage, skip }: { page: number; perPage: number; skip: number },
) {
  const total = items.length;
  return {
    rows: items.slice(skip, skip + perPage),
    pagination: paginationMeta(page, perPage, total),
  };
}
