import { Controller, Get, UseGuards, ForbiddenException, Header, Query } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OwnerActionsService } from './services/owner-actions.service';

@Controller('shops/owner-actions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class OwnerActionsController {
  constructor(private readonly actions: OwnerActionsService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  async read(@CurrentUser() user: { shopId?: string; role?: string }, @Query('branchId') branchId?: string) {
    if (user.role !== 'admin' || !user.shopId) throw new ForbiddenException('Shop admin required');
    return this.actions.read(user.shopId, branchId);
  }
}
