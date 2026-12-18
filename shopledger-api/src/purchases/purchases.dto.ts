export class CreateSupplierDto {
  name?: unknown;
  companyName?: unknown;
  phone?: unknown;
  email?: unknown;
  address?: unknown;
  city?: unknown;
  taxNumber?: unknown;
  notes?: unknown;
  status?: unknown;
}

export class UpdateSupplierDto extends CreateSupplierDto {}

export class CreateSupplierPaymentDto {
  amount?: unknown;
  paymentDate?: unknown;
  paymentMethod?: unknown;
  reference?: unknown;
  notes?: unknown;
}

export class CreatePurchaseDto {
  supplierId?: unknown;
  items?: unknown;
  discount?: unknown;
  tax?: unknown;
  paidAmount?: unknown;
  purchaseNumber?: unknown;
  purchaseDate?: unknown;
  notes?: unknown;
}

export class UpdatePurchaseDto extends CreatePurchaseDto {}
