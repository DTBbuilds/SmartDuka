import { Controller, ForbiddenException, Get, Header, Query, UseGuards, Optional, ServiceUnavailableException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import {CashOutboxReviewService} from './cash-outbox-review.service';
import { CashbookService } from './cashbook.service';
@Controller('financial/cashbook')
@UseGuards(JwtAuthGuard,RolesGuard)
@Roles('admin')
export class CashbookController{
 constructor(private readonly cashbook:CashbookService,@Optional() private readonly cashReview?:CashOutboxReviewService){}
 @Get('cash-outbox-review') @Header('Cache-Control','no-store')
 review(@CurrentUser() user:{shopId?:string;role?:string}){
  if(user.role!=='admin'||!user.shopId)throw new ForbiddenException('Shop admin required');
  if(!this.cashReview)throw new ServiceUnavailableException('Cash reconciliation review unavailable');
  return this.cashReview.read(user.shopId);
 }
 @Get() @Header('Cache-Control','no-store')
 read(@CurrentUser() user:{shopId?:string;role?:string},@Query('date') date?:string){
  if(user.role!=='admin'||!user.shopId)throw new ForbiddenException('Shop admin required');
  return this.cashbook.read(user.shopId,date);
 }
}
