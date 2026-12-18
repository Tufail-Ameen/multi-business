import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppError } from '../common/errors/app-error.js';
import type { TenantContext } from '../common/types/auth.types.js';
import { escapeRegex } from '../common/utils/coerce.js';
import {
  paginateFind,
  parseListPagination,
} from '../common/utils/pagination.js';
import { parseContact } from '../common/utils/validation.js';
import { nextTenantId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import type {
  CreateClientDto,
  ListClientsQueryDto,
  UpdateClientDto,
} from './clients.dto.js';

@Injectable()
export class ClientsService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private readContact(value: unknown, { required = false } = {}) {
    const parsed = parseContact(value, { required });
    if (!parsed.ok) {
      throw new AppError(400, 'VALIDATION_ERROR', parsed.error);
    }
    return parsed.value;
  }

  async list(tenant: TenantContext, query: ListClientsQueryDto) {
    const db = getDb(this.connection);
    const filter: Record<string, unknown> = { businessId: tenant.businessId };
    const q = String(query.q || query.search || '').trim();
    if (q) {
      const rx = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [
        { name: rx },
        { phone: rx },
        { area: rx },
        { address: rx },
        { city: rx },
        { country: rx },
      ];
    }
    const paging = parseListPagination(query as Record<string, unknown>, {
      defaultLimit: 50,
      maxLimit: 500,
    });
    const { rows, pagination } = await paginateFind(
      db.collection('clients'),
      filter,
      { ...paging, sort: { name: 1 } },
    );
    return { clients: rows, pagination };
  }

  async get(tenant: TenantContext, id: string) {
    const db = getDb(this.connection);
    const client = await db.collection('clients').findOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!client) {
      throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
    }
    return client;
  }

  async create(tenant: TenantContext, body: CreateClientDto) {
    const db = getDb(this.connection);
    const client = {
      id: await nextTenantId(db, 'clients', tenant.businessId),
      businessId: tenant.businessId,
      name: body.name,
      phone: this.readContact(body.phone) ?? '',
      area: body.area ?? '',
      address: body.address,
      city: body.city,
      country: body.country,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('clients').insertOne(client);
    return client;
  }

  async update(tenant: TenantContext, id: string, body: UpdateClientDto) {
    const db = getDb(this.connection);
    const filter = { id: Number(id), businessId: tenant.businessId };
    const result = await db.collection('clients').updateOne(filter, {
      $set: {
        name: body.name,
        phone: this.readContact(body.phone) ?? '',
        area: body.area ?? '',
        address: body.address,
        city: body.city,
        country: body.country,
        updatedAt: new Date(),
      },
      $unset: { email: '', code: '' },
    });
    if (!result.matchedCount) {
      throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
    }
    return db.collection('clients').findOne(filter);
  }

  async remove(tenant: TenantContext, id: string) {
    const db = getDb(this.connection);
    const result = await db.collection('clients').deleteOne({
      id: Number(id),
      businessId: tenant.businessId,
    });
    if (!result.deletedCount) {
      throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found');
    }
    return { message: 'Client deleted', id: Number(id) };
  }
}
