import { Controller, ForbiddenException, Get, Header, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OwnerEmailActionsService } from './owner-email-actions.service';
@Controller('reports/owner-actions')
@UseGuards(JwtAuthGuard,RolesGuard)
@Roles('admin')
export class OwnerEmailActionsController{
 constructor(private readonly actions:OwnerEmailActionsService){}
 @Get('preview') @Header('Cache-Control','no-store')
 preview(@CurrentUser() user:any){
  if(user?.role!=='admin'||!user.shopId)throw new ForbiddenException('Shop admin required');
  return this.actions.read(user.shopId);
 }
}
