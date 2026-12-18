import { randomBytes, randomUUID } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';

export function newId(): string {
  return randomUUID();
}

export async function nextTenantId(
  db: Db,
  collectionName: string,
  businessId: string,
  { session }: { session?: ClientSession } = {},
): Promise<number> {
  const lastRecord = await db
    .collection(collectionName)
    .find({ businessId }, session ? { session } : {})
    .sort({ id: -1 })
    .limit(1)
    .toArray();

  return lastRecord.length ? Number(lastRecord[0].id) + 1 : 1;
}

export function slugify(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export async function createUniqueSlug(
  db: Db,
  name: string,
  {
    session,
    excludeId,
  }: { session?: ClientSession; excludeId?: string } = {},
): Promise<string> {
  const base =
    slugify(name) || `business-${randomBytes(4).toString('hex')}`;
  let slug = base;
  let suffix = 1;

  while (
    await db.collection('businesses').findOne(
      {
        slug,
        ...(excludeId ? { id: { $ne: excludeId } } : {}),
      },
      session ? { session } : undefined,
    )
  ) {
    suffix += 1;
    slug = `${base}-${suffix}`;
  }

  return slug;
}
