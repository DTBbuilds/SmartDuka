import { Body, Controller, ForbiddenException, Get, Header, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { WriteOffService } from '../services/write-off.service';
@Controller('inventory/write-offs')
@UseGuards(JwtAuthGuard,RolesGuard)
@Roles('admin')
export class WriteOffController{
 constructor(private readonly service:WriteOffService){}
 private admin(user:any){if(user?.role!=='admin'||!user.shopId)throw new ForbiddenException('Shop admin required');return user;}
 @Get('snapshot/:id') @Header('Cache-Control','no-store')
 snapshot(@Param('id') id:string,@CurrentUser() user:any){return this.service.getSnapshot(this.admin(user).shopId,id);}
 @Post(':id') @Header('Cache-Control','no-store')
 record(@Param('id') id:string,@Body() body:unknown,@CurrentUser() user:any){const u=this.admin(user);return this.service.record(u.shopId,u.sub,id,body);}
 @Get() @Header('Cache-Control','no-store')
 report(@CurrentUser() user:any){return this.service.report(this.admin(user).shopId);}
}
