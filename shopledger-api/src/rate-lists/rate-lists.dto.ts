export class CreateRateListDto {
  clientId?: unknown;
  items?: unknown;
  title?: unknown;
  notes?: unknown;
}

export class UpdateRateListDto extends CreateRateListDto {}

export class SendRateListDto {
  expiresAt?: unknown;
  channel?: unknown;
  rotateToken?: unknown;
}

export class DuplicateRateListDto {
  clientId?: unknown;
  title?: unknown;
}

export class BulkOutreachDto {
  clientIds?: unknown;
}
