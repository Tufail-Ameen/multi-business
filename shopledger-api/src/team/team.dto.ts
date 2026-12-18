export class InviteUserDto {
  firstName?: unknown;
  lastName?: unknown;
  email?: unknown;
  password?: unknown;
  roleId?: unknown;
}

export class UpdateUserDto {
  firstName?: unknown;
  lastName?: unknown;
  status?: unknown;
  password?: unknown;
  roleId?: unknown;
}

export class CreateRoleDto {
  name?: unknown;
  description?: unknown;
  permissions?: unknown;
}

export class UpdateRoleDto extends CreateRoleDto {}
