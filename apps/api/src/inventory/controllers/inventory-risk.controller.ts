import { Controller, ForbiddenException, Get, Header, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { InventoryRiskService } from '../services/inventory-risk.service';
@Controller('inventory-risk')
@UseGuards(JwtAuthGuard,RolesGuard)
@Roles('admin')
export class InventoryRiskController{
 constructor(private readonly risk:InventoryRiskService){}
 @Get() @Header('Cache-Control','no-store')
 read(@CurrentUser() user:{shopId?:string;role?:string}){
  if(user.role!=='admin'||!user.shopId)throw new ForbiddenException('Shop admin required');
  return this.risk.read(user.shopId);
 }
}
