import { Controller, Get, Param, UseGuards, Header } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CustomerSuccessService } from './services/customer-success.service';

@Controller('super-admin/customer-success')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('super_admin')
export class CustomerSuccessController {
  constructor(private readonly service: CustomerSuccessService) {}

  @Get('shops')
  @Header('Cache-Control', 'no-store')
  recent() { return this.service.recent(); }

  @Get('shops/:id')
  @Header('Cache-Control', 'no-store')
  detail(@Param('id') id: string) { return this.service.detail(id); }
}
