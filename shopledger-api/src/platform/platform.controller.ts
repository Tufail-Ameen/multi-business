import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PlatformAdminGuard } from '../common/guards/platform-admin.guard.js';
import type {
  CreateBusinessDto,
  UpdateBusinessDto,
} from './platform.dto.js';
import { PlatformService } from './platform.service.js';

@Controller('platform/businesses')
@UseGuards(PlatformAdminGuard)
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get()
  list(@Query() query: Record<string, unknown>) {
    return this.platform.listBusinesses(query);
  }

  @Post()
  create(@Body() body: CreateBusinessDto) {
    return this.platform.createBusiness(body ?? {});
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: UpdateBusinessDto) {
    return this.platform.updateBusiness(id, body ?? {});
  }
}
