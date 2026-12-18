export class CreateClientDto {
  name?: unknown;
  phone?: unknown;
  area?: unknown;
  address?: unknown;
  city?: unknown;
  country?: unknown;
}

export class UpdateClientDto extends CreateClientDto {}

export class ListClientsQueryDto {
  q?: string;
  search?: string;
  page?: string;
  per_page?: string;
  limit?: string;
}
