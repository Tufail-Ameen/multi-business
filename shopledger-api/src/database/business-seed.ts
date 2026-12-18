import type { ClientSession, Db } from 'mongodb';
import {
  OWNER_PERMISSIONS,
  SYSTEM_ROLE_TEMPLATES,
} from '../common/permissions/permissions.js';
import { newId } from './ids.js';
import type { RoleDoc } from '../common/types/auth.types.js';

function defaultBusinessSettings(businessId: string) {
  return {
    id: newId(),
    businessId,
    currency: 'Rs',
    allowNegativeStock: false,
    invoicePrefix: 'INV-',
    orderPrefix: 'ORD-',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

export async function seedSystemRolesForBusiness(
  db: Db,
  businessId: string,
  { session }: { session?: ClientSession } = {},
): Promise<Record<string, RoleDoc>> {
  const bySlug: Record<string, RoleDoc> = {};

  for (const template of SYSTEM_ROLE_TEMPLATES) {
    const existing = (await db.collection('roles').findOne(
      { businessId, slug: template.slug },
      session ? { session } : undefined,
    )) as RoleDoc | null;

    if (existing) {
      const updates: Partial<RoleDoc> & { updatedAt: Date } = {
        isSystem: true,
        name: template.name,
        description: template.description,
        updatedAt: new Date(),
      };
      if (template.slug === 'business_owner') {
        updates.permissions = [...OWNER_PERMISSIONS];
      } else if (
        !Array.isArray(existing.permissions) ||
        existing.permissions.length === 0
      ) {
        updates.permissions = [...template.permissions];
      }

      await db
        .collection('roles')
        .updateOne(
          { id: existing.id },
          { $set: updates },
          session ? { session } : undefined,
        );
      bySlug[template.slug] = { ...existing, ...updates };
      continue;
    }

    const role: RoleDoc = {
      id: newId(),
      businessId,
      name: template.name,
      slug: template.slug,
      description: template.description,
      permissions: [...template.permissions],
      isSystem: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db
      .collection('roles')
      .insertOne(role, session ? { session } : undefined);
    bySlug[template.slug] = role;
  }

  return bySlug;
}

export async function ensureBusinessSettings(
  db: Db,
  businessId: string,
  { session }: { session?: ClientSession } = {},
) {
  const existing = await db
    .collection('business_settings')
    .findOne({ businessId }, session ? { session } : undefined);
  if (existing) return existing as Record<string, any>;

  const settings = defaultBusinessSettings(businessId);
  await db
    .collection('business_settings')
    .insertOne(settings, session ? { session } : undefined);
  return settings as Record<string, any>;
}
