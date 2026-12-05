import { Body, Controller, ForbiddenException, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ExpenseService } from './expense.service';
import { CorrectExpenseDto, RecordExpenseDto } from './dto/expense.dto';
@Controller('financial/expenses')
@UseGuards(JwtAuthGuard,RolesGuard)
@Roles('admin')
export class ExpenseController {
 constructor(private readonly expenses:ExpenseService){}
 private owner(user:{shopId?:string;role?:string;sub?:string}){
   if(user.role!=='admin'||!user.shopId||!user.sub)throw new ForbiddenException('Shop admin required');
   return {shopId:user.shopId,actor:user.sub};
 }
 @Get() @Header('Cache-Control','no-store')
 list(@CurrentUser() user:any,@Query('date') date?:string){return this.expenses.list(this.owner(user).shopId,date);}
 @Post()
 record(@CurrentUser() user:any,@Body() dto:RecordExpenseDto){const {shopId,actor}=this.owner(user);return this.expenses.record(shopId,actor,dto);}
 @Post(':id/correct')
 correct(@CurrentUser() user:any,@Param('id') id:string,@Body() dto:CorrectExpenseDto){const {shopId,actor}=this.owner(user);return this.expenses.correct(shopId,actor,id,dto.reason);}
}
