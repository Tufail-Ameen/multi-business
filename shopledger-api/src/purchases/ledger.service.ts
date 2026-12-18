import { Injectable } from '@nestjs/common';
import type { ClientSession, Db } from 'mongodb';
import { codedError } from '../common/errors/coded-error.js';
import { toNumber } from '../common/utils/coerce.js';
import { nextTenantId } from '../database/ids.js';

export const ENTRY_TYPES = Object.freeze({
  PURCHASE: 'PURCHASE',
  PAYMENT: 'PAYMENT',
  ADJUSTMENT: 'ADJUSTMENT',
});

@Injectable()
export class LedgerService {
  async getOutstandingBalance(
    db: Db,
    { businessId, supplierId }: { businessId: string; supplierId: unknown },
    { session }: { session?: ClientSession } = {},
  ) {
    const supplier = await db.collection('suppliers').findOne(
      { businessId, id: Number(supplierId) },
      { session },
    );
    if (!supplier) return null;

    if (
      supplier.currentBalance != null &&
      Number.isFinite(Number(supplier.currentBalance))
    ) {
      return toNumber(supplier.currentBalance, 0);
    }

    const rows = await db
      .collection('supplier_ledger_entries')
      .aggregate(
        [
          { $match: { businessId, supplierId: Number(supplierId) } },
          {
            $group: {
              _id: null,
              credits: { $sum: '$credit' },
              debits: { $sum: '$debit' },
            },
          },
        ],
        session ? { session } : undefined,
      )
      .toArray();

    if (!rows.length) return 0;
    return toNumber(rows[0].credits, 0) - toNumber(rows[0].debits, 0);
  }

  async getSupplierFinancialSummary(
    db: Db,
    { businessId, supplierId }: { businessId: string; supplierId: unknown },
    { session }: { session?: ClientSession } = {},
  ) {
    const rows = await db
      .collection('supplier_ledger_entries')
      .aggregate(
        [
          { $match: { businessId, supplierId: Number(supplierId) } },
          {
            $group: {
              _id: null,
              totalPurchases: {
                $sum: {
                  $cond: [
                    { $eq: ['$entryType', ENTRY_TYPES.PURCHASE] },
                    '$credit',
                    0,
                  ],
                },
              },
              totalPaid: {
                $sum: {
                  $cond: [
                    { $eq: ['$entryType', ENTRY_TYPES.PAYMENT] },
                    '$debit',
                    0,
                  ],
                },
              },
              credits: { $sum: '$credit' },
              debits: { $sum: '$debit' },
            },
          },
        ],
        session ? { session } : undefined,
      )
      .toArray();

    const totalPurchases = toNumber(rows[0]?.totalPurchases, 0);
    const totalPaid = toNumber(rows[0]?.totalPaid, 0);
    const outstandingPayable =
      toNumber(rows[0]?.credits, 0) - toNumber(rows[0]?.debits, 0);

    return { totalPurchases, totalPaid, outstandingPayable };
  }

  async appendLedgerEntry(
    db: Db,
    {
      businessId,
      supplierId,
      entryType,
      referenceType = null,
      referenceId = null,
      debit = 0,
      credit = 0,
      description = null,
      createdBy = null,
    }: {
      businessId: string;
      supplierId: unknown;
      entryType: string;
      referenceType?: string | null;
      referenceId?: unknown;
      debit?: unknown;
      credit?: unknown;
      description?: string | null;
      createdBy?: string | null;
    },
    { session }: { session?: ClientSession } = {},
  ) {
    if (!businessId) {
      throw codedError(400, 'VALIDATION_ERROR', 'businessId is required');
    }
    if (
      !(ENTRY_TYPES as Record<string, string>)[entryType] &&
      !Object.values(ENTRY_TYPES).includes(entryType as never)
    ) {
      throw codedError(
        400,
        'INVALID_ENTRY_TYPE',
        `Invalid ledger entry type: ${entryType}`,
      );
    }

    const debitAmt = toNumber(debit, 0);
    const creditAmt = toNumber(credit, 0);
    if (debitAmt < 0 || creditAmt < 0) {
      throw codedError(400, 'VALIDATION_ERROR', 'debit/credit cannot be negative');
    }
    if (debitAmt === 0 && creditAmt === 0) {
      throw codedError(
        400,
        'VALIDATION_ERROR',
        'ledger entry amount must be non-zero',
      );
    }
    if (debitAmt > 0 && creditAmt > 0) {
      throw codedError(
        400,
        'VALIDATION_ERROR',
        'ledger entry cannot have both debit and credit',
      );
    }

    const supplier = await db.collection('suppliers').findOne(
      { businessId, id: Number(supplierId) },
      { session },
    );
    if (!supplier) {
      throw codedError(404, 'SUPPLIER_NOT_FOUND', 'Vendor not found');
    }

    const previousBalance = (await this.getOutstandingBalance(
      db,
      { businessId, supplierId: supplier.id },
      { session },
    )) as number;
    const balanceAfter = previousBalance + creditAmt - debitAmt;
    const amount = creditAmt > 0 ? creditAmt : debitAmt;

    const entryId = await nextTenantId(db, 'supplier_ledger_entries', businessId, {
      session,
    });

    const entry = {
      id: entryId,
      businessId,
      supplierId: supplier.id,
      entryType,
      referenceType: referenceType || null,
      referenceId: referenceId == null ? null : String(referenceId),
      debit: debitAmt,
      credit: creditAmt,
      amount,
      balanceAfter,
      description: description ? String(description).trim() : null,
      createdBy: createdBy || null,
      createdAt: new Date(),
    };

    await db
      .collection('supplier_ledger_entries')
      .insertOne(entry, session ? { session } : undefined);

    await db.collection('suppliers').updateOne(
      { businessId, id: supplier.id },
      {
        $set: {
          currentBalance: balanceAfter,
          updatedAt: new Date(),
        },
      },
      session ? { session } : undefined,
    );

    return { entry, previousBalance, balanceAfter };
  }
}
