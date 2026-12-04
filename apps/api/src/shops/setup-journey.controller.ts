import { Controller, Get, UseGuards, ForbiddenException, Header } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SetupJourneyService } from './services/setup-journey.service';

@Controller('shops/setup-journey')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class SetupJourneyController {
  constructor(private readonly journey: SetupJourneyService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async getJourney(@CurrentUser() user: { shopId?: string; role?: string }) {
    if (user.role !== 'admin' || !user.shopId) throw new ForbiddenException('Shop admin required');
    return this.journey.read(user.shopId);
  }
}
