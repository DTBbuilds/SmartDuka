import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { ReportRun, ReportRunDocument } from './schemas/report-run.schema';
import { ReportPreferencesDocument, ReportPreferences } from './schemas/report-preferences.schema';
import { ReportPreferencesService } from './report-preferences.service';
import { ReportsService } from './reports.service';
import { ReportRendererService, ReportMetrics } from './report-renderer.service';
import { ReportNarrativeService } from './report-narrative.service';
import { EmailService } from '../notifications/email.service';
import { Shop } from '../shops/schemas/shop.schema';
import { OwnerEmailActionsService } from './owner-email-actions.service';
import { ReplenishmentReviewService } from '../reorder/replenishment-review.service';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { requireShopObjectId } from '../common/shop-record-scope';
import { ProfitEvidenceService } from '../financial/profit-evidence.service';
import {CashOutboxReviewService} from '../financial/cash-outbox-review.service';
import { CashbookService } from '../financial/cashbook.service';
import { digestFinancialEvidence } from './digest-financial-evidence';
import { CURRENCIES } from '../common/currency';
import { DigestInventoryService } from './digest-inventory.service';
import { DigestPerformanceService } from './digest-performance.service';
import { analyseDigest, unavailableComparison } from '../ai/services/report-intelligence';
import { reportPeriod, DuePeriod } from './report-calendar';

/**
 * EMAIL-REPORTS-CORE1 (Phase D) — DURABLE, IDEMPOTENT REPORT SCHEDULER.
 *
 * Identity: runId = `${shopId}:${frequency}:${periodKey}:v${version}` —
 * unique index ⇒ the same logical report can only ever exist once, across
 * process restarts and multi-instance deployments.
 *
 * Claiming: an instance claims a run with an atomic
 * findOneAndUpdate({runId, status: 'queued'}, {status: 'processing',
 * claimedAt, claimedBy}) — exactly one instance wins; losers observe.
 *
 * Recovery: a claim older than STALE_CLAIM_MINUTES is considered abandoned
 * (crashed instance) and may be re-claimed; failed runs retry with backoff
 * up to MAX_ATTEMPTS; periods missed entirely (server down) are created
 * late on the next tick, flagged `late`, but never back-filled more than
 * MAX_LATE_DAYS (no flood after a long outage).
 *
 * Outcomes are explicit: queued → processing → accepted (provider
 * acceptance) → delivered (webhook) | failed | suppressed. A generated
 * report is NEVER marked delivered without provider evidence.
 *
 * Global flag REPORT_EMAILS_ENABLED (default FALSE) gates everything.
 */
@Injectable()
export class ReportSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(ReportSchedulerService.name);
  private readonly instanceId = randomUUID().slice(0, 8);
  private enabled = false;

  private static readonly MAX_ATTEMPTS = 3;
  private static readonly RETRY_BACKOFF_MINUTES = 15;
  private static readonly STALE_CLAIM_MINUTES = 15;
  private static readonly MAX_LATE_DAYS = 3;
  private static readonly MAX_SENDS_PER_TICK = 20;

  constructor(
    @InjectModel(ReportRun.name) private readonly runModel: Model<ReportRunDocument>,
    @InjectModel(ReportPreferences.name) private readonly prefsModel: Model<ReportPreferencesDocument>,
    @InjectModel(Shop.name) private readonly shopModel: Model<any>,
    private readonly configService: ConfigService,
    private readonly preferencesService: ReportPreferencesService,
    private readonly reportsService: ReportsService,
    private readonly renderer: ReportRendererService,
    private readonly narrative: ReportNarrativeService,
    private readonly emailService: EmailService,
    @Optional() private readonly ownerActions?: OwnerEmailActionsService,
    @Optional() private readonly replenishment?: ReplenishmentReviewService,
    @Optional() private readonly profitEvidence?: ProfitEvidenceService,
    @Optional() private readonly cashbook?: CashbookService,
    @Optional() private readonly digestInventory?: DigestInventoryService,
    @Optional() private readonly performance?: DigestPerformanceService,
    @Optional() private readonly cashOutboxReview?: CashOutboxReviewService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.enabled = this.configService.get<string>('REPORT_EMAILS_ENABLED', 'false') === 'true';
    this.logger.log(
      `Report scheduler ${this.enabled ? 'ENABLED' : 'DISABLED (REPORT_EMAILS_ENABLED=false)'} — instance ${this.instanceId}`,
    );
  }

  /** Health snapshot for the Super Admin monitoring surface. */
  async schedulerHealth(): Promise<{
    enabled: boolean;
    instanceId: string;
    queued: number;
    processing: number;
    accepted: number;
    delivered: number;
    failed: number;
    suppressed: number;
    staleClaims: number;
  }> {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [queued, processing, accepted, delivered, failed, suppressed, staleClaims] =
      await Promise.all([
        this.runModel.countDocuments({ status: 'queued' }),
        this.runModel.countDocuments({ status: 'processing' }),
        this.runModel.countDocuments({ status: 'accepted', createdAt: { $gte: since } }),
        this.runModel.countDocuments({ status: 'delivered', createdAt: { $gte: since } }),
        this.runModel.countDocuments({ status: 'failed', createdAt: { $gte: since } }),
        this.runModel.countDocuments({ status: 'suppressed', createdAt: { $gte: since } }),
        this.runModel.countDocuments({
          status: 'processing',
          claimedAt: { $lt: new Date(Date.now() - ReportSchedulerService.STALE_CLAIM_MINUTES * 60_000) },
        }),
      ]);
    return {
      enabled: this.enabled,
      instanceId: this.instanceId,
      queued,
      processing,
      accepted,
      delivered,
      failed,
      suppressed,
      staleClaims,
    };
  }

  private async activeArchiveShop(shopId:string){
    const tenant=requireShopObjectId(shopId);
    const active=await this.shopModel.findOne({_id:tenant,status:'active'}).select('_id').lean().exec();
    if(!active)throw new NotFoundException('Report not found');
    return tenant;
  }

  /** Bounded, read-only archive. Cursor is creation order, not a date filter. */
  async shopDigests(shopId:string,frequency?:string,before?:string){
    const tenant=await this.activeArchiveShop(shopId);
    if(frequency!==undefined&&frequency!=='daily'&&frequency!=='weekly'&&frequency!=='monthly')throw new BadRequestException('Invalid report frequency');
    if(before!==undefined&&!/^[a-f0-9]{24}$/i.test(before))throw new BadRequestException('Invalid report cursor');
    const filter={shopId:tenant,status:{$in:['accepted','delivered'] as ('accepted'|'delivered')[]},'metricsSummary.digest.version':1,
      ...(frequency?{frequency:frequency as ReportRun['frequency']}:{}),...(before?{_id:{$lt:new Types.ObjectId(before)}}:{})};
    const docs=await this.runModel.find(filter).select('frequency periodKey periodStart periodEnd timezone status metricsSummary.digest.periodLabel metricsSummary.digest.generatedAt metricsSummary.digest.currency metricsSummary.digest.billedRevenue metricsSummary.digest.orders metricsSummary.digest.profitability.grossProfit metricsSummary.digest.intelligence.actions.priority').sort({_id:-1}).limit(26).lean().exec();
    const visible=docs.slice(0,25);
    return {scope:'shop-digests',items:visible.map(r=>{
      const d=r.metricsSummary?.digest;
      return {id:String(r._id),frequency:r.frequency,periodKey:r.periodKey,periodStart:r.periodStart,periodEnd:r.periodEnd,timezone:r.timezone,status:r.status,
        periodLabel:d?.periodLabel,generatedAt:d?.generatedAt,currency:d?.currency,billedRevenue:d?.billedRevenue,orders:d?.orders,grossProfit:d?.profitability?.grossProfit??null,
        highPriority:Array.isArray(d?.intelligence?.actions)?d.intelligence.actions.filter((a:any)=>a.priority==='high').length:null};
    }),nextCursor:docs.length>25?String(visible[visible.length-1]._id):null};
  }

  /** Re-render a saved snapshot, not today's live metrics. No send side effect. */
  async shopDigestPdf(shopId:string,id:string){
    const s=await this.shopDigest(shopId,id);
    const metrics={...s.digest,frequency:s.frequency,periodStart:new Date(s.periodStart),periodEnd:new Date(s.periodEnd),timezone:s.timezone,generatedAt:new Date(s.digest.generatedAt),
      dashboardUrl:(process.env.FRONTEND_URL||'https://www.smartduka.org')+'/admin/reports/digest/'+id,
      preferencesUrl:(process.env.FRONTEND_URL||'https://www.smartduka.org')+'/settings?tab=reports'} as ReportMetrics;
    return this.renderer.pdf(metrics);
  }

  /** Read-only report snapshot. Never return recipient addresses or provider metadata. */
  async shopDigest(shopId: string, id: string) {
    if (!/^[a-f0-9]{24}$/i.test(id)) throw new NotFoundException('Report not found');
    const tenant=await this.activeArchiveShop(shopId);
    const run = await this.runModel.findOne({
      _id: new Types.ObjectId(id), shopId: tenant,
      status: { $in: ['accepted', 'delivered'] }, 'metricsSummary.digest.version': 1,
    }).select('frequency periodKey periodStart periodEnd timezone metricsSummary').lean().exec();
    if (!run?.metricsSummary?.digest) throw new NotFoundException('Report not found');
    return { frequency: run.frequency, periodKey: run.periodKey, periodStart: run.periodStart, periodEnd: run.periodEnd, timezone: run.timezone, digest: run.metricsSummary.digest };
  }

  /** Recent runs for the Super Admin monitoring surface. */
  async recentRuns(limit = 50): Promise<ReportRunDocument[]> {
    return this.runModel.find({}).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).exec();
  }

  // ==================== SCHEDULING TICK ====================

  /** Every 15 minutes: create due runs, recover stale/failed runs, deliver. */
  @Cron('*/15 * * * *')
  async tick(): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.createDueRuns();
      await this.recoverStaleClaims();
      await this.deliverPendingRuns();
    } catch (error: any) {
      this.logger.error(`Scheduler tick failed: ${error.message}`);
    }
  }

  /**
   * Create run records for every due period of every eligible shop. The
   * unique runId makes creation idempotent — a duplicate tick is a no-op.
   */
  async createDueRuns(): Promise<number> {
    const prefs = await this.prefsModel
      .find({
        paused: false,
        unsubscribedAt: { $exists: false },
        $or: [
          { 'daily.enabled': true },
          { 'weekly.enabled': true },
          { 'monthly.enabled': true },
        ],
      })
      .lean();
    if (prefs.length === 0) return 0;

    const now = new Date();
    let created = 0;

    for (const p of prefs) {
      const shopId = String(p.shopId);
      const tz = p.timezone || 'Africa/Nairobi';
      const eligible = await this.preferencesService.isEligible(shopId);
      if (!eligible.eligible) continue;

      const due: Array<{ frequency: 'daily' | 'weekly' | 'monthly'; periodStart: Date; periodEnd: Date; periodKey: string; scheduledAt: Date }> = [];
      this.computeDuePeriods(p, tz, now, due);

      for (const d of due) {
        const late = now.getTime() - d.scheduledAt.getTime() > 60_000;
        if (late && now.getTime() - d.scheduledAt.getTime() > ReportSchedulerService.MAX_LATE_DAYS * 86_400_000) {
          continue; // never flood after a long outage
        }
        const runId = this.buildRunId(shopId, d.frequency, d.periodKey);
        // Prevent resending the same weekly report after correcting the legacy
        // six-day period key, including records already accepted or in flight.
        if(d.frequency==='weekly'){
          const legacyStart=d.periodKey.split('..')[0];
          const legacyDate=new Date(legacyStart+'T00:00:00Z');legacyDate.setUTCDate(legacyDate.getUTCDate()+1);
          const legacyKey=legacyDate.toISOString().slice(0,10)+'..'+d.periodKey.split('..')[1];
          if(await this.runModel.exists({shopId:new Types.ObjectId(shopId),frequency:'weekly',periodKey:legacyKey}))continue;
        }
        try {
          await this.runModel.create({
            runId,
            shopId: new Types.ObjectId(shopId),
            frequency: d.frequency,
            periodKey: d.periodKey,
            periodStart: d.periodStart,
            periodEnd: d.periodEnd,
            timezone: tz,
            status: 'queued',
            late,
          });
          created++;
        } catch (error: any) {
          if (error?.code !== 11000) {
            this.logger.warn(`Run creation failed for ${runId}: ${error.message}`);
          }
          // 11000 = already exists (idempotent) — expected on re-ticks.
        }
      }
    }
    if (created > 0) this.logger.log(`Created ${created} report run(s)`);
    return created;
  }

  /**
   * Due periods for one shop's preferences, evaluated in SHOP-LOCAL time.
   * A period is due when its scheduled send instant (local hour) has passed
   * and no run exists yet (existence enforced by the unique runId).
   */
  private computeDuePeriods(prefs:any,tz:string,now:Date,out:DuePeriod[]):void{
    for(const frequency of ['daily','weekly','monthly'] as const){
      if(prefs[frequency]?.enabled!==true)continue;
      try{const due=reportPeriod(frequency,prefs[frequency],tz,now);if(due.scheduledAt<=now)out.push(due);}
      catch{this.logger.warn('Invalid local report schedule; frequency skipped');}
    }
  }

  // ==================== DELIVERY ====================

  /** Claim queued runs atomically and deliver, rate-limited per tick.
   *  Failed runs retry on a LATER tick (15-minute backoff) — never 3
   *  instant attempts inside one tick. */
  async deliverPendingRuns(): Promise<number> {
    let delivered = 0;
    const backoffCutoff = new Date(
      Date.now() - ReportSchedulerService.RETRY_BACKOFF_MINUTES * 60_000,
    );
    for (let i = 0; i < ReportSchedulerService.MAX_SENDS_PER_TICK; i++) {
      const claim = await this.runModel
        .findOneAndUpdate(
          {
            $and: [
              {
                $or: [
                  { status: 'queued', attempts: { $lt: ReportSchedulerService.MAX_ATTEMPTS } },
                  { status: 'failed', attempts: { $lt: ReportSchedulerService.MAX_ATTEMPTS } },
                ],
              },
              {
                // Fresh queued runs have no lastAttemptAt; failed retries
                // must be older than the backoff window.
                $or: [
                  { lastAttemptAt: { $exists: false } },
                  { lastAttemptAt: { $lt: backoffCutoff } },
                ],
              },
            ],
          },
          {
            $set: {
              status: 'processing',
              claimedAt: new Date(),
              claimedBy: this.instanceId,
              claimToken: randomUUID(),
              dispatchStage: 'preparing',
              lastAttemptAt: new Date(),
            },
            $inc: { attempts: 1 },
          },
          { new: true, sort: { createdAt: 1 } },
        )
        .exec();
      if (!claim) break;

      try {
        await this.deliverRun(claim);
        delivered++;
      } catch (error: any) {
        // RELEASE-GATE1: an AMBIGUOUS provider outcome (timeout after the
        // request may have been accepted) must NOT auto-retry — a retry
        // could double-send. Exhaust the attempts so the run lands in
        // 'failed' for manual review; the provider-side Idempotency-Key
        // header additionally deduplicates any provider-held copy.
        const ambiguous = error?.ambiguous === true;
        if (ambiguous) {
          claim.attempts = ReportSchedulerService.MAX_ATTEMPTS;
        }
        await this.markFailed(claim, error?.message || 'delivery failed', ambiguous);
      }
    }
    return delivered;
  }

  private async deliverRun(run: ReportRunDocument): Promise<void> {
    const shopId = String(run.shopId);
    const shop = (await this.shopModel.findById(run.shopId).select('name currency ownerId status').lean().exec()) as any;
    if (!shop || shop.status !== 'active') {
      await this.suppress(run, 'shop_not_active');
      return;
    }

    // Eligibility re-checked at delivery time (preferences may have changed
    // between queueing and sending).
    const eligible = await this.preferencesService.isEligible(shopId);
    if (!eligible.eligible) {
      await this.suppress(run, eligible.reason || 'not_eligible');
      return;
    }
    const currentPrefs=await this.preferencesService.getOrCreate(shopId);
    if(currentPrefs[run.frequency]?.enabled!==true||currentPrefs.timezone!==run.timezone){
      await this.suppress(run,'frequency_disabled_or_timezone_changed');return;
    }
    const recipients = await this.preferencesService.resolveRecipients(shopId);
    if (recipients.length === 0) {
      await this.suppress(run, 'no_verified_recipients');
      return;
    }

    // RELEASE-GATE1: bounce-suppressed addresses are filtered out at send
    // time (permanent bounces are added to email_suppressions by the
    // webhook). If every recipient is suppressed, the run is suppressed.
    const to = recipients.map((r) => r.email);
    const suppressedAddresses = new Set(
      (
        await this.shopModel.db
          .collection('email_suppressions')
          .find({ email: { $in: to.map((e) => e.toLowerCase()) } })
          .project({ email: 1 })
          .toArray()
      ).map((s: any) => s.email),
    );
    const deliverable = to.filter((e) => !suppressedAddresses.has(e.toLowerCase()));
    if (deliverable.length === 0) {
      await this.suppress(run, 'all_recipients_suppressed');
      return;
    }

    // Canonical metrics for the run's explicit period (never re-derived
    // from "now" — the period is immutable on the run).
    const metrics = await this.prepareMetrics(run,shop,currentPrefs);

    const html = this.renderer.html(metrics);
    const text = this.renderer.text(metrics);
    const pdf = await this.renderer.pdf(metrics);

    // Recheck immediately before invoking the provider. Rendering can take time.
    const latest=await this.preferencesService.getOrCreate(shopId);
    if(latest.paused||latest.unsubscribedAt||latest[run.frequency]?.enabled!==true||latest.timezone!==run.timezone){
      await this.suppress(run,'preferences_changed_before_send');return;
    }
    const fresh=await this.preferencesService.resolveRecipients(shopId);
    const currentEmails=new Set(fresh.map(r=>r.email));
    if(deliverable.some(e=>!currentEmails.has(e))){
      await this.suppress(run,'recipients_changed_before_send');return;
    }
    // Durable dispatch boundary: an expired worker cannot send after another
    // worker reclaims its lease. Any crash beyond this boundary requires
    // manual reconciliation, even if the provider response was never recorded.
    const lastShop=await this.shopModel.findById(run.shopId).select('status').lean().exec();
    if(!lastShop||Array.isArray(lastShop)||lastShop.status!=='active'){await this.suppress(run,'shop_not_active');return;}
    const latestSuppressions=await this.shopModel.db.collection('email_suppressions')
      .find({email:{$in:deliverable.map(e=>e.toLowerCase())}}).project({email:1}).toArray();
    if(latestSuppressions.length){await this.suppress(run,'recipient_suppression_changed');return;}
    const boundary=await this.runModel.updateOne(
      {...this.claimFilter(run),dispatchStage:'preparing'},
      {$set:{dispatchStage:'dispatching',dispatchStartedAt:new Date()}}
    );
    if(boundary.modifiedCount!==1)return;
    const periodLabel = run.periodKey;
    try {
    const send = await this.emailService.sendEmail({
      to: deliverable,
      subject: this.renderer.subject(metrics),
      html,
      text,
      attachments: [
        {
          filename: `smartduka-${run.frequency}-report-${periodLabel}.pdf`,
          content: pdf,
          contentType: 'application/pdf',
        },
      ],
      shopId,
      shopName: metrics.shopName,
      category: 'notification',
      templateName: `${run.frequency}_business_digest`,
      triggeredBy: 'report_scheduler',
      idempotencyKey: run.runId, // one send per logical report — ever
    });

    if (send.success) {
      await this.runModel.updateOne(
        {...this.claimFilter(run),dispatchStage:'dispatching'},
        {
          $set: {
            dispatchStage: 'accepted',
            status: 'accepted', // provider acceptance — delivery via webhook
            recipients: deliverable,
            emailLogId: send.emailLogId,
            messageId: send.messageId,
            provider: 'resend|smtp',
            metricsSummary: {
              billedRevenue: metrics.billedRevenue,
              collectedPayments: metrics.collectedPayments,
              outstanding: metrics.outstanding,
              orders: metrics.orders,
              currency: metrics.currency,
              digest: {
                version: 1,
                shopName: metrics.shopName, periodLabel: metrics.periodLabel, currency: metrics.currency,
                generatedAt: metrics.generatedAt, billedRevenue: metrics.billedRevenue,
                collectedPayments: metrics.collectedPayments, outstanding: metrics.outstanding,
                refunds: metrics.refunds, tax: metrics.tax, discounts: metrics.discounts,
                orders: metrics.orders, itemsSold: metrics.itemsSold, averageOrderValue: metrics.averageOrderValue,
                profitability: metrics.profitability, financialEvidence: metrics.financialEvidence, previousPeriod: metrics.previousPeriod,
                paymentMethods: metrics.paymentMethods, pochiReviewCount:metrics.pochiReviewCount,cashOutboxReviewCount:metrics.cashOutboxReviewCount,cashReviewBacklog:metrics.cashReviewBacklog, topProducts: metrics.topProducts,
                lowStock: metrics.lowStock, inventoryNote: metrics.inventoryNote, inventoryDigest: metrics.inventoryDigest, intelligence: metrics.intelligence, insights: metrics.insights,
              },
            },
          },
        },
      );
      this.logger.log(`Report run ${run.runId} accepted by provider (${recipients.length} recipient(s))`);
    } else {
      const err: any = new Error(send.error || 'provider rejected the send');
      // Only explicit definitive rejection is eligible for retry.
      err.ambiguous = (send as any).ambiguous === true;
      err.definitiveRejection = !err.ambiguous;
      throw err;
    }
    }catch(error:any){
      if(error?.definitiveRejection!==true){
        const uncertain:any=new Error('Provider dispatch outcome requires manual reconciliation');
        uncertain.ambiguous=true;throw uncertain;
      }
      throw error;
    }
  }

  /** Preview uses the identical evidence and render pipeline, without queuing or sending. */
  async previewMetrics(shopId:string,frequency:'daily'|'weekly'|'monthly'):Promise<ReportMetrics>{
    const tenant=await this.activeArchiveShop(shopId);
    const shop=await this.shopModel.findById(tenant).select('name currency status').lean().exec();
    if(!shop||Array.isArray(shop)||shop.status!=='active')throw new NotFoundException('Report not found');
    const prefs=await this.preferencesService.getOrCreate(shopId);
    const tz=prefs.timezone||'Africa/Nairobi';
    const period=reportPeriod(frequency,prefs[frequency],tz,new Date(),true);
    const run={...period,shopId:tenant,timezone:tz,_id:'preview'} as unknown as ReportRunDocument;
    const metrics=await this.prepareMetrics(run,shop,prefs);
    metrics.dashboardUrl=(process.env.FRONTEND_URL||'https://www.smartduka.org')+'/admin/reports';
    return metrics;
  }

  private async prepareMetrics(run:ReportRunDocument,shop:any,prefs:ReportPreferencesDocument):Promise<ReportMetrics>{
    const metrics=await this.buildMetrics(run,shop);
    metrics.insights=await this.narrative.buildAiNarrativeIfEnabled(metrics);
    if(run.frequency==='daily'&&this.ownerActions&&this.configService.get<string>('OWNER_ACTION_EMAILS_ENABLED','false')==='true'&&prefs.daily?.enabled===true&&prefs.ownerActionsEnabled===true&&!prefs.paused&&!prefs.unsubscribedAt){
      try{metrics.insights=[...metrics.insights,...await this.ownerActions.insights(String(run.shopId))];}
      catch{metrics.insights=[...metrics.insights,{kind:'fact',text:'Current owner actions unavailable; review your dashboard.'}];}
    }
    return metrics;
  }

  private async buildMetrics(run: ReportRunDocument, shop: any): Promise<ReportMetrics> {
    const shopId = String(run.shopId);
    const base: Omit<ReportMetrics, 'insights'> = {
      shopName: shop.name,
      frequency: run.frequency,
      periodLabel: this.periodLabel(run),
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      timezone: run.timezone,
      currency: shop.currency,
      billedRevenue: 0,
      collectedPayments: 0,
      outstanding: 0,
      refunds: 0,
      tax: 0,
      discounts: 0,
      orders: 0,
      itemsSold: 0,
      averageOrderValue: 0,
      paymentMethods: [],
      topProducts: [],
      lowStock: [],
      dashboardUrl: `${process.env.FRONTEND_URL || 'https://www.smartduka.org'}/admin/reports/digest/${encodeURIComponent(String(run._id))}`,
      preferencesUrl: `${process.env.FRONTEND_URL || 'https://www.smartduka.org'}/settings?tab=reports`,
      generatedAt: new Date(),
    };

    // Canonical metrics from the authoritative ReportsService for the run's
    // EXPLICIT period (shop-local boundaries already baked into the run's
    // UTC instants).
    const orders = await this.reportsService.factsForRange(shopId, run.periodStart, run.periodEnd);
    // Never collapse mixed currency sales into a single shop currency.
    if (orders.currencies.size > 1 || (orders.orders > 0 && (orders.currencies.size !== 1 || [...orders.currencies.keys()].some(k=>!Object.prototype.hasOwnProperty.call(CURRENCIES,k))))) throw new Error('Mixed or ambiguous sale currencies; digest requires review');
    // Profit figures come only from the dedicated financial evidence service.
    base.pochiReviewCount=orders.pochiReviewCount;
    base.cashOutboxReviewCount=orders.cashOutboxReviewCount;
    const backlog=await this.cashOutboxReview?.read(shopId).catch(()=>null);
    base.cashReviewBacklog=backlog?{count:backlog.count,limited:backlog.limited,olderThanHour:backlog.olderThanHour,stockReview:backlog.stockReview,paymentReview:backlog.paymentReview,asOf:backlog.asOf}:null;
    base.billedRevenue = orders.billedRevenue;
    base.collectedPayments = orders.collectedPayments;
    base.outstanding = Math.round((orders.billedRevenue - orders.collectedPayments) * 100) / 100;
    base.refunds = orders.refunds;
    base.tax = orders.tax;
    base.discounts = orders.discounts;
    base.orders = orders.orders;
    base.itemsSold = orders.itemsSold;
    base.averageOrderValue = orders.orders > 0 ? Math.round((orders.billedRevenue / orders.orders) * 100) / 100 : 0;
    base.paymentMethods = Array.from(orders.paymentMethods.entries())
      .map(([method, amount]) => ({ method, amount: Math.round(amount * 100) / 100 }))
      .sort((a, b) => b.amount - a.amount);
    base.topProducts = Array.from(orders.productMap.entries())
      .map(([productId, d]) => ({ productId, productName: d.name, quantity: d.quantity, revenue: Math.round(d.revenue * 100) / 100 }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);
    base.currency = (Array.from(orders.currencies.entries()).filter(([c]) => c !== '(unlabelled)').sort((a, b) => b[1] - a[1])[0]?.[0]) || shop.currency;

    const [profit,movements]=await Promise.all([
      this.profitEvidence?.readPeriod(shopId,run.periodStart,run.periodEnd).catch(()=>null)??Promise.resolve(null),
      this.cashbook?.readPeriod(shopId,run.periodStart,run.periodEnd).catch(()=>null)??Promise.resolve(null),
    ]);
    base.financialEvidence=digestFinancialEvidence(base.currency,base.orders,profit,movements);
    base.profitability={costOfGoodsSold:base.financialEvidence.costOfGoodsSold,grossProfit:base.financialEvidence.grossProfit,grossMargin:base.financialEvidence.grossMargin,reason:base.financialEvidence.reason,costedLines:orders.profitability?.costedLines??0,totalLines:orders.profitability?.totalLines??0};

    // Use the same tenant-scoped shared-stock review as the owner action centre.
    // This is a current snapshot, not a historical stock balance.
    base.inventoryNote = 'Current shared-stock review unavailable. Check inventory before ordering.';
    let stockReview: Awaited<ReturnType<ReplenishmentReviewService['read']>> | null = null;
    if (this.replenishment) {
      try {
        const review = await this.replenishment.read(shopId);
        stockReview = review;
        const rows = review.rows.filter(r => r.stock !== null && ['out_of_stock','reorder_point','low_stock'].includes(r.state));
        base.lowStock = rows.slice(0, 8).map(r => ({name:r.name, stock:r.stock!, reorderPoint:r.point ?? r.threshold ?? 0}));
        const limited = review.catalogLimited || review.resultsLimited || review.hasSeparateBranches || review.rows.some(r => r.state === 'review');
        base.inventoryNote = 'Current shared-stock review as of ' + review.asOf + ': ' + (limited ? 'at least ' : '') + rows.length + ' low or out-of-stock product records; showing up to 8. ' + (limited ? 'Branch, variant or catalogue scope may be incomplete. ' : '') + 'Review pending purchases and physical stock before ordering.';
      } catch {
        // An unavailable source is not an empty inventory.
      }
    }
    if(this.digestInventory){
      try{base.inventoryDigest=await this.digestInventory.read(shopId,stockReview);}
      catch{base.inventoryDigest={asOf:new Date().toISOString(),rows:[{label:'Inventory intelligence',value:'Unavailable'}],reminders:[]};}
    }
    const report:ReportMetrics={...base,insights:[]};
    const comparison=await (this.performance?.compare(shopId,report).catch(()=>unavailableComparison('Historical sales source unavailable.'))??Promise.resolve(unavailableComparison('Historical sales source unavailable.')));
    report.intelligence=analyseDigest(report,comparison);
    // The advanced analysis records its explicit comparison method; do not relabel
    // a same-weekday/normalised multi-period baseline as "yesterday" or "last month".
    report.insights=this.narrative.buildInsights(report);
    return report;
  }

  private periodLabel(run: ReportRunDocument): string {
    try {
      const fmtLocal = new Intl.DateTimeFormat('en-GB', {
        timeZone: run.timezone,
        ...(run.frequency === 'daily'
          ? { dateStyle: 'full' }
          : { day: 'numeric', month: 'short', year: 'numeric' }),
      });
      if (run.frequency === 'daily') return fmtLocal.format(run.periodStart);
      return `${fmtLocal.format(run.periodStart)} – ${new Intl.DateTimeFormat('en-GB', { timeZone: run.timezone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(run.periodEnd.getTime() - 1))}`;
    } catch {
      return run.periodKey;
    }
  }

  private claimFilter(run:ReportRunDocument){
    return {_id:run._id,status:'processing' as const,claimedBy:this.instanceId,claimToken:run.claimToken};
  }

  private async markFailed(run: ReportRunDocument, error: string, exhausted?: boolean): Promise<void> {
    const terminal = exhausted || run.attempts >= ReportSchedulerService.MAX_ATTEMPTS;
    await this.runModel.updateOne(
      this.claimFilter(run),
      {
        $set: {
          dispatchStage: exhausted?'uncertain':'preparing',
          status: 'failed',
          ...(terminal ? { attempts: ReportSchedulerService.MAX_ATTEMPTS } : {}),
          lastError: String(error).slice(0, 500),
        },
      },
    );
    this.logger.warn(`Report run ${run.runId} attempt ${run.attempts} failed: ${error}`);
  }

  private async suppress(run: ReportRunDocument, reason: string): Promise<void> {
    await this.runModel.updateOne(
      this.claimFilter(run),
      { $set: { status: 'suppressed', lastError: reason } },
    );
    this.logger.log(`Report run ${run.runId} suppressed: ${reason}`);
  }

  /** Only pre-dispatch leases may be recovered. Legacy processing records
   * lack evidence of the dispatch boundary and must also fail closed. */
  private async recoverStaleClaims(): Promise<void> {
    const cutoff=new Date(Date.now()-ReportSchedulerService.STALE_CLAIM_MINUTES*60_000);
    const stale={status:'processing' as const,claimedAt:{$lt:cutoff}};
    const uncertain=await this.runModel.updateMany({...stale,dispatchStage:{$ne:'preparing'}},
      {$set:{status:'failed',dispatchStage:'uncertain',attempts:ReportSchedulerService.MAX_ATTEMPTS,lastError:'Stale dispatch or legacy claim: manual reconciliation required'}}).exec();
    const exhausted=await this.runModel.updateMany({...stale,dispatchStage:'preparing',attempts:{$gte:ReportSchedulerService.MAX_ATTEMPTS}},
      {$set:{status:'failed',lastError:'Pre-dispatch recovery exhausted'}}).exec();
    const safe=await this.runModel.updateMany({...stale,dispatchStage:'preparing',attempts:{$lt:ReportSchedulerService.MAX_ATTEMPTS}},
      {$set:{status:'queued',claimedAt:null,claimedBy:null,claimToken:null}}).exec();
    if(uncertain.modifiedCount||exhausted.modifiedCount||safe.modifiedCount)this.logger.warn('Report recovery: '+safe.modifiedCount+' requeued, '+uncertain.modifiedCount+' require reconciliation, '+exhausted.modifiedCount+' exhausted');
  }

  // ==================== TIME HELPERS (shop-local correctness) ====================

  private buildRunId(shopId: string, frequency: string, periodKey: string): string {
    return `${shopId}:${frequency}:${periodKey}:v1`;
  }

}
