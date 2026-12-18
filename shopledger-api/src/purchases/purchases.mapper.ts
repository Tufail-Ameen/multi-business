import { toMoney } from '../common/utils/coerce.js';

export const SUPPLIER_STATUSES = Object.freeze({
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
});

export const PURCHASE_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  CONFIRMED: 'CONFIRMED',
  CANCELLED: 'CANCELLED',
});

export function normalizeSupplierStatus(
  value: unknown,
  fallback = SUPPLIER_STATUSES.ACTIVE,
) {
  const s = String(value || fallback)
    .trim()
    .toUpperCase();
  if (s === 'ARCHIVED' || s === 'INACTIVE') return SUPPLIER_STATUSES.ARCHIVED;
  return SUPPLIER_STATUSES.ACTIVE;
}

export function publicSupplier(
  supplier: Record<string, any> | null | undefined,
  extras: Record<string, unknown> = {},
) {
  if (!supplier) return supplier;
  return {
    id: supplier.id,
    businessId: supplier.businessId,
    name: supplier.name,
    companyName: supplier.companyName || null,
    phone: supplier.phone || null,
    email: supplier.email || null,
    address: supplier.address || null,
    city: supplier.city || null,
    taxNumber: supplier.taxNumber || null,
    notes: supplier.notes || null,
    status: supplier.status || SUPPLIER_STATUSES.ACTIVE,
    currentBalance: toMoney(supplier.currentBalance || 0),
    openingBalance: toMoney(supplier.openingBalance || 0),
    createdBy: supplier.createdBy || null,
    updatedBy: supplier.updatedBy || null,
    createdAt: supplier.createdAt,
    updatedAt: supplier.updatedAt,
    ...extras,
  };
}

export function publicPurchase(purchase: Record<string, any> | null | undefined) {
  if (!purchase) return purchase;
  return {
    id: purchase.id,
    businessId: purchase.businessId,
    supplierId: purchase.supplierId,
    supplierName: purchase.supplierName || null,
    purchaseNumber: purchase.purchaseNumber,
    purchaseDate: purchase.purchaseDate,
    items: Array.isArray(purchase.items) ? purchase.items : [],
    subtotal: toMoney(purchase.subtotal),
    discount: toMoney(purchase.discount),
    tax: toMoney(purchase.tax),
    grandTotal: toMoney(purchase.grandTotal),
    paidAmount: toMoney(purchase.paidAmount || 0),
    remainingAmount: toMoney(purchase.remainingAmount ?? purchase.grandTotal),
    status: purchase.status,
    notes: purchase.notes || null,
    stockApplied: purchase.stockApplied === true,
    createdBy: purchase.createdBy || null,
    updatedBy: purchase.updatedBy || null,
    confirmedBy: purchase.confirmedBy || null,
    confirmedAt: purchase.confirmedAt || null,
    cancelledBy: purchase.cancelledBy || null,
    cancelledAt: purchase.cancelledAt || null,
    createdAt: purchase.createdAt,
    updatedAt: purchase.updatedAt,
  };
}

export function publicLedgerEntry(entry: Record<string, any>) {
  return {
    id: entry.id,
    businessId: entry.businessId,
    supplierId: entry.supplierId,
    entryType: entry.entryType,
    referenceType: entry.referenceType || null,
    referenceId: entry.referenceId || null,
    debit: toMoney(entry.debit),
    credit: toMoney(entry.credit),
    amount: toMoney(entry.amount),
    balanceAfter: toMoney(entry.balanceAfter),
    description: entry.description || null,
    createdBy: entry.createdBy || null,
    createdAt: entry.createdAt,
  };
}

export function publicPayment(payment: Record<string, any>) {
  return {
    id: payment.id,
    businessId: payment.businessId,
    supplierId: payment.supplierId,
    amount: toMoney(payment.amount),
    paymentDate: payment.paymentDate,
    paymentMethod: payment.paymentMethod || null,
    reference: payment.reference || null,
    notes: payment.notes || null,
    ledgerEntryId: payment.ledgerEntryId || null,
    createdBy: payment.createdBy || null,
    createdAt: payment.createdAt,
  };
}
