import { Controller, ForbiddenException, Get, Header, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ProfitEvidenceService } from './profit-evidence.service';
@Controller('financial/profit-evidence')
@UseGuards(JwtAuthGuard,RolesGuard)
@Roles('admin')
export class ProfitEvidenceController{
 constructor(private readonly service:ProfitEvidenceService){}
 @Get() @Header('Cache-Control','no-store')
 read(@CurrentUser() user:{shopId?:string;role?:string},@Query('date') date?:string){
  if(user.role!=='admin'||!user.shopId)throw new ForbiddenException('Shop admin required');
  return this.service.read(user.shopId,date);
 }
}
