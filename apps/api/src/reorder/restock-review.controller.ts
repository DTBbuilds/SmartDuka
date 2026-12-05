import { Controller, ForbiddenException, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RestockReviewService } from './restock-review.service';

@Controller('reorder')
export class RestockReviewController {
  constructor(private readonly review: RestockReviewService) {}
  @UseGuards(JwtAuthGuard,RolesGuard)
  @Roles('admin')
  @Get('review')
  read(@CurrentUser() user: Record<string,any>, @Query('after') after?: string) {
    if (user?.role !== 'admin' || !user.shopId || !user.sub) throw new ForbiddenException('Shop admin required');
    return this.review.read(user.shopId,after);
  }
}
