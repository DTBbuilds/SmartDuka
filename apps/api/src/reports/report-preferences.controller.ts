import {
  Body,
  Controller,
  Get,
  Put,
  Post,
  UseGuards,
  Param,
  Query,
  Logger,
  HttpCode,
  HttpStatus,
  Header,
  StreamableFile,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReportPreferencesService } from './report-preferences.service';
import { ReportSchedulerService } from './report-scheduler.service';
import { ReportRendererService } from './report-renderer.service';
import { ReportsService } from './reports.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

/**
 * EMAIL-REPORTS-CORE1 (Phase C) — REPORT PREFERENCES & MONITORING API.
 *
 * Shop-admin surface (tenant-scoped to the JWT shop) for report
 * preferences, plus the Super Admin monitoring surface (runs + scheduler
 * health). No bulk-send endpoints exist — production sends come only from
 * the durable scheduler.
 */
@Controller('reports')
export class ReportPreferencesController {
  private readonly logger = new Logger(ReportPreferencesController.name);

  constructor(
    private readonly preferencesService: ReportPreferencesService,
    private readonly scheduler: ReportSchedulerService,
    private readonly renderer: ReportRendererService,
    private readonly reportsService: ReportsService,
  ) {}

  // ==================== SHOP-ADMIN SURFACE ====================

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('preferences')
  @Header('Cache-Control','private, no-store')
  async getPreferences(@CurrentUser() user: any) {
    return this.preferencesService.getOrCreate(user.shopId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Put('preferences')
  async updatePreferences(@CurrentUser() user: any, @Body() body: any) {
    return this.preferencesService.update(user.shopId, body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('preferences/unsubscribe')
  @HttpCode(HttpStatus.OK)
  async unsubscribe(@CurrentUser() user: any, @Body() body: { reason?: string }) {
    await this.preferencesService.unsubscribeAll(user.shopId, body?.reason);
    return { success: true, message: 'Optional business reports unsubscribed. Transactional emails (security, payment notices) are unaffected.' };
  }

  /**
   * PREVIEW (Phase E/H): render the CURRENT period's digest for the caller's
   * shop WITHOUT sending — the admin sees exactly what would be delivered.
   * Returns HTML + text; PDF preview via ?format=pdf returns the PDF bytes.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('preview')
  @Header('Cache-Control','private, no-store')
  async preview(@CurrentUser() user: any, @Query('frequency') frequency: 'daily' | 'weekly' | 'monthly' = 'daily', @Query('format') format: 'html' | 'pdf' = 'html') {
    if(!['daily','weekly','monthly'].includes(frequency)||!['html','pdf'].includes(format))throw new BadRequestException('Invalid report preview');
    const reportMetrics=await this.scheduler.previewMetrics(user.shopId,frequency);
    if(format==='pdf')return new StreamableFile(await this.renderer.pdf(reportMetrics),{type:'application/pdf',disposition:'attachment; filename="smartduka-preview.pdf"'});
    return {subject:this.renderer.subject(reportMetrics),html:this.renderer.html(reportMetrics),text:this.renderer.text(reportMetrics),periodLabel:reportMetrics.periodLabel};
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('digest/:id')
  @Header('Cache-Control','private, no-store')
  async digest(@CurrentUser() user: any, @Param('id') id: string) {
    return this.scheduler.shopDigest(user.shopId, id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('archive')
  @Header('Cache-Control','private, no-store')
  async archive(@CurrentUser() user:any,@Query('frequency') frequency?:string,@Query('before') before?:string){
    return this.scheduler.shopDigests(user.shopId,frequency,before);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('digest/:id/pdf')
  @Header('Cache-Control','private, no-store')
  async digestPdf(@CurrentUser() user:any,@Param('id') id:string){
    const pdf=await this.scheduler.shopDigestPdf(user.shopId,id);
    return new StreamableFile(pdf,{type:'application/pdf',disposition:'attachment; filename="smartduka-business-report.pdf"'});
  }

  // ==================== SUPER-ADMIN MONITORING SURFACE ====================

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Get('scheduler/health')
  async schedulerHealth() {
    return this.scheduler.schedulerHealth();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin')
  @Get('scheduler/runs')
  async recentRuns(@Query('limit') limit?: string) {
    return this.scheduler.recentRuns(limit ? parseInt(limit, 10) : 50);
  }
}
