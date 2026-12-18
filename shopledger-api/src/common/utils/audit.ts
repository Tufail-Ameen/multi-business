import { randomUUID } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';

export async function writeAuditLog(
  db: Db,
  {
    businessId,
    actorId,
    actorName,
    action,
    entity,
    entityId = null,
    oldValues = null,
    newValues = null,
    meta = null,
    session = null,
  }: {
    businessId: string;
    actorId?: string | null;
    actorName?: string | null;
    action: string;
    entity: string;
    entityId?: unknown;
    oldValues?: unknown;
    newValues?: unknown;
    meta?: unknown;
    session?: ClientSession | null;
  },
) {
  if (!businessId || !action || !entity) {
    throw new Error('writeAuditLog requires businessId, action, and entity');
  }

  const entry = {
    id: randomUUID(),
    businessId,
    actorId: actorId || null,
    actorName: actorName || null,
    action,
    entity,
    entityId: entityId == null ? null : String(entityId),
    oldValues: oldValues || null,
    newValues: newValues || null,
    meta: meta || null,
    createdAt: new Date(),
  };

  await db
    .collection('audit_logs')
    .insertOne(entry, session ? { session } : undefined);
  return entry;
}

export function actorDisplayName(
  user?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    id?: string;
  } | null,
): string | null {
  if (!user) return null;
  const full = `${user.firstName || ''} ${user.lastName || ''}`.trim();
  return full || user.email || user.id || null;
}
