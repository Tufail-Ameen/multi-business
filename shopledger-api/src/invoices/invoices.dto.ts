export class CreateInvoiceDto {
  clientId?: unknown;
  items?: unknown;
  issueDate?: unknown;
  dueDate?: unknown;
  description?: unknown;
  currency?: unknown;
  status?: unknown;
}

export class UpdateInvoiceDto extends CreateInvoiceDto {}

export class InvoiceStatusDto {
  status?: unknown;
}
