export class CreateOrderDto {
  clientId?: unknown;
  items?: unknown;
  rateListId?: unknown;
  notes?: unknown;
}

export class UpdateOrderDto {
  notes?: unknown;
  status?: unknown;
}

export class ConvertOrderDto {
  status?: unknown;
  issueDate?: unknown;
  dueDate?: unknown;
  description?: unknown;
}

export class PublicStoreOrderDto {
  notes?: unknown;
  items?: unknown;
  clientName?: unknown;
  name?: unknown;
  clientPhone?: unknown;
  phone?: unknown;
  clientArea?: unknown;
  area?: unknown;
}

export class StoreLinkDto {
  rotateToken?: unknown;
}
