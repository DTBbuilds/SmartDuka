import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EmailTemplate, EmailTemplateDocument } from './email-template.schema';
import { EmailLog, EmailLogDocument } from '../super-admin/schemas/email-log.schema';
import * as nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { getAllTemplatesForSeeding } from './email-templates';

export interface EmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  /**
   * P1-13A: patterns redacted from the STORED EMAIL LOG (htmlContent /
   * textContent / templateVariables) — never from the delivered email.
   * Used by password-reset mail so reset tokens never persist in the
   * email-log database.
   */
  redactPatterns?: RegExp[];
  from?: string;
  replyTo?: string;
  attachments?: Array<{
    filename: string;
    content: Buffer | string;
    contentType?: string;
  }>;
  // Logging metadata
  shopId?: string;
  shopName?: string;
  userId?: string;
  userName?: string;
  category?: string;
  templateName?: string;
  templateVariables?: Record<string, any>;
  triggeredBy?: string;
  /**
   * EMAIL-REPORTS-CORE1: idempotent send key. Retrying a send with the SAME
   * key never delivers a second copy — the original attempt's log entry is
   * reused (success short-circuits; a failed chain may retry under the key).
   */
  idempotencyKey?: string;
  // Use single provider for critical emails (like OTP) to avoid duplicates
  useSingleProvider?: boolean;
  preferredProvider?: 'smtp' | 'resend';
}

export interface TemplateEmailOptions {
  to: string | string[];
  templateName: string;
  variables: Record<string, any>;
  attachments?: EmailOptions['attachments'];
}

type EmailProvider = 'resend' | 'smtp' | 'none';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter | null = null;
  private resend: Resend | null = null;
  private activeProvider: EmailProvider = 'none';
  private readonly maxRetries = 2;
  private readonly retryDelayMs = 1000;

  constructor(
    @InjectModel(EmailTemplate.name)
    private readonly templateModel: Model<EmailTemplateDocument>,
    @InjectModel(EmailLog.name)
    private readonly emailLogModel: Model<EmailLogDocument>,
  ) {
    this.initializeProviders();
  }

  /**
   * Initialize email providers - both SMTP and Resend run in parallel
   * SMTP (Gmail) for direct sending, Resend (HTTP API) as reliable backup
   * Both fire simultaneously to maximize delivery success
   */
  private initializeProviders() {
    // Initialize SMTP (Gmail)
    if (process.env.SMTP_ENABLED !== 'false') this.initializeSmtpTransporter();
    else this.logger.log('SMTP disabled by configuration; using configured HTTP email provider');

    // Initialize Resend (HTTP API - works even when SMTP ports are blocked)
    const resendApiKey = process.env.RESEND_API_KEY;
    if (resendApiKey) {
      try {
        this.resend = new Resend(resendApiKey);
        this.logger.log('✅ Resend initialized (HTTP API)');
        if (this.activeProvider === 'none') {
          this.activeProvider = 'resend';
        }
      } catch (error: any) {
        this.logger.warn(`⚠️ Resend initialization failed: ${error.message}`);
      }
    }

    // Log combined status
    const smtpReady = !!this.transporter;
    const resendReady = !!this.resend;
    if (smtpReady && resendReady) {
      this.activeProvider = 'resend';
      this.logger.log('Email: Resend primary, SMTP controlled fallback');
    } else if (smtpReady) {
      this.activeProvider = 'smtp';
      this.logger.log('✅ Email: SMTP only');
    } else if (resendReady) {
      this.activeProvider = 'resend';
      this.logger.log('✅ Email: Resend only');
    } else {
      this.logger.warn('⚠️ No email provider configured. Set SMTP credentials and/or RESEND_API_KEY.');
    }
  }

  private initializeSmtpTransporter() {
    const host = process.env.SMTP_HOST;
    // Default to port 465 (SSL) as it's more reliable across networks
    // Port 587 (STARTTLS) is often blocked by firewalls/ISPs
    const port = parseInt(process.env.SMTP_PORT || '465', 10);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = process.env.SMTP_FROM || 'SmartDuka <noreply@smartduka.org>';

    // Log configuration status (only once, concisely)
    this.logger.log(`SMTP Config: host=${host ? '✓' : '✗'}, user=${user ? '✓' : '✗'}, pass=${pass ? '✓' : '✗'}, port=${port}`);

    if (!host || !user || !pass) {
      this.logger.warn('⚠️  SMTP not configured - email sending DISABLED. Set SMTP_HOST, SMTP_USER, SMTP_PASS to enable.');
      return;
    }

    try {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465, // true for 465 (SSL), false for 587 (STARTTLS)
        auth: { user, pass },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 45000,
        pool: true,
        maxConnections: 3,
        maxMessages: 50,
        tls: {
          rejectUnauthorized: process.env.NODE_ENV === 'production',
        },
      });

      // Skip verification in development if using placeholder credentials
      const isPlaceholder = user?.includes('your-email') || pass?.includes('your-app');
      if (isPlaceholder) {
        this.logger.warn('⚠️  SMTP using placeholder credentials - email sending will fail. Update SMTP_USER and SMTP_PASS in .env');
        return;
      }

      // Verify connection asynchronously - don't block startup
      // Use a shorter timeout for verification to fail fast
      const verifyTimeout = setTimeout(() => {
        this.logger.warn('⚠️  SMTP verification skipped (timeout) - emails will be sent on-demand');
      }, 5000);

      this.transporter.verify((error) => {
        clearTimeout(verifyTimeout);
        if (error) {
          this.logger.warn(`⚠️  SMTP verification failed: ${error.message}`);
          // Provide helpful hints based on error type
          if (error.message.includes('timeout') || error.message.includes('ETIMEDOUT')) {
            this.logger.warn('   → Check: Firewall blocking port 465? VPN interfering? SMTP server down?');
          } else if (error.message.includes('auth') || error.message.includes('535')) {
            this.logger.warn('   → Check: For Gmail, use App Password (not regular password)');
          } else if (error.message.includes('certificate') || error.message.includes('TLS')) {
            this.logger.warn('   → Check: TLS/SSL certificate issue with SMTP server');
          }
          // Keep transporter - emails may still work when actually sending
          this.logger.log('   → Email sending will be attempted on-demand');
        } else {
          if (!this.resend) this.activeProvider = 'smtp';
          this.logger.log(`✅ SMTP connected: ${host}:${port}`);
        }
      });
    } catch (error: any) {
      this.logger.error('Failed to initialize SMTP transporter:', error.message);
      this.transporter = null;
    }
  }

  /**
   * Get current email provider status
   */
  getProviderStatus(): { provider: EmailProvider; ready: boolean } {
    return {
      provider: this.activeProvider,
      ready: this.activeProvider !== 'none',
    };
  }

  /**
   * Get the correct 'from' address based on the provider being used.
   * SMTP can send from Gmail; Resend requires a verified domain.
   */
  private getFromAddress(requestedFrom?: string, provider?: 'smtp' | 'resend'): string {
    const verifiedDomainFrom = 'SmartDuka <noreply@smartduka.org>';
    const smtpFrom = process.env.SMTP_FROM || process.env.EMAIL_FROM || verifiedDomainFrom;

    // For Resend, we MUST send from a verified domain - never gmail.com etc.
    if (provider === 'resend') {
      const resendFrom = process.env.RESEND_FROM_EMAIL || verifiedDomainFrom;
      const envFrom = requestedFrom || smtpFrom;
      const freeEmailDomains = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com'];
      const fromEmail = envFrom.match(/<([^>]+)>/)?.[1] || envFrom;
      const domain = fromEmail.split('@')[1]?.toLowerCase();
      if (domain && freeEmailDomains.includes(domain)) {
        return resendFrom;
      }
      return envFrom;
    }

    // For SMTP (Gmail), use the configured SMTP_FROM or requested from
    return requestedFrom || smtpFrom;
  }

  async sendEmail(options: EmailOptions): Promise<{ success: boolean; messageId?: string; error?: string; emailLogId?: string }> {
    // Guard: prevent sending emails with empty/null html body
    if (!options.html || typeof options.html !== 'string' || !options.html.trim()) {
      this.logger.error(`sendEmail called with empty html body for "${options.subject}" to ${options.to}`);
      return { success: false, error: 'Email html body is empty or missing' };
    }

    // Report delivery requires durable audit evidence before calling a provider.
    const strictReport=options.triggeredBy==='report_scheduler';
    if(strictReport&&(!options.idempotencyKey||!options.shopId))return {success:false,error:'Report delivery identity missing'};

    // EMAIL-REPORTS-CORE1 — IDEMPOTENT SEND: a retry carrying the same key
    // never delivers a second copy. If the key already produced a
    // successful send, short-circuit and report that original acceptance.
    if (options.idempotencyKey) {
      try {
        const prior = await this.emailLogModel
          .findOne({ idempotencyKey: options.idempotencyKey, status: { $in: ['sent', 'delivered'] } })
          .lean();
        if (prior) {
          this.logger.log(
            `Email idempotency: key ${options.idempotencyKey} already accepted (${prior.status}) — not sending again`,
          );
          return {
            success: true,
            messageId: prior.messageId,
            emailLogId: String(prior._id),
          };
        }
      } catch (error: any) {
        if(strictReport)return {success:false,error:'Report delivery idempotency lookup unavailable',ambiguous:true} as any;
        this.logger.warn(`Idempotency check failed (sending anyway): ${error.message}`);
      }
    }

    const toArray = Array.isArray(options.to) ? options.to : [options.to];
    const toAddress = toArray.join(', ');
    const replyTo = options.replyTo || process.env.REPLY_TO_EMAIL || 'smartdukainfo@gmail.com';
    
    const smtpFrom = this.getFromAddress(options.from, 'smtp');
    const resendFrom = this.getFromAddress(options.from, 'resend');

    // Create email log entry first (with secret redaction — the log is
    // an audit record, not a credential store)
    // OTP content can contain individually rendered digits as well as plain text.
    // Never persist the subject, body or template variables for OTP messages.
    const sensitiveOtp = options.category === 'authentication' && /^otp_/.test(options.templateName || '');
    let emailLog: EmailLogDocument | null = null;
    try {
      const redact = (v?: string) =>
        v
          ? options.redactPatterns?.length
            ? v.substring(0, 1000).replace(new RegExp(options.redactPatterns.map((p) => p.source).join('|'), 'g'), '[REDACTED]')
            : v.substring(0, 1000)
          : v;
      const redactShort = (v?: string) =>
        v
          ? options.redactPatterns?.length
            ? v.substring(0, 500).replace(new RegExp(options.redactPatterns.map((p) => p.source).join('|'), 'g'), '[REDACTED]')
            : v.substring(0, 500)
          : v;
      emailLog = new this.emailLogModel({
        to: toAddress,
        subject: sensitiveOtp ? 'SmartDuka verification code' : options.subject,
        htmlContent: sensitiveOtp ? '[REDACTED]' : redact(options.html),
        textContent: sensitiveOtp ? '[REDACTED]' : redactShort(options.text),
        from: smtpFrom,
        replyTo: replyTo,
        shopId: options.shopId ? new Types.ObjectId(options.shopId) : undefined,
        shopName: options.shopName,
        userId: options.userId ? new Types.ObjectId(options.userId) : undefined,
        userName: options.userName,
        category: options.category || 'other',
        templateName: options.templateName,
        templateVariables: sensitiveOtp ? undefined : options.templateVariables
          ? options.redactPatterns?.length
            ? JSON.parse(JSON.stringify(options.templateVariables).replace(
                new RegExp(options.redactPatterns.map((p) => p.source).join('|'), 'g'),
                '[REDACTED]',
              ))
            : options.templateVariables
          : undefined,
        triggeredBy: options.triggeredBy || 'system',
        idempotencyKey: options.idempotencyKey,
        status: 'pending',
        retryCount: 0,
      });
      await emailLog.save();
    } catch (logError: any) {
      // EMAIL-REPORTS-CORE1: a duplicate-key error on the idempotency index
      // means a concurrent attempt with the same key is already sending —
      // never race it with a second delivery.
      if (logError?.code === 11000 && options.idempotencyKey) {
        this.logger.warn(
          `Concurrent send detected for idempotency key ${options.idempotencyKey} — not sending again`,
        );
        return { success: false, error: 'Duplicate send prevented (idempotency key in flight)', ...(strictReport?{ambiguous:true}:{}) } as any;
      }
      if(strictReport)return {success:false,error:'Report delivery audit log unavailable',ambiguous:true} as any;
      this.logger.warn(`Failed to create email log: ${logError.message}`);
    }

    // ===== EMAIL SENDING STRATEGY (EMAIL-REPORTS-CORE1) =====
    // SINGLE-PROVIDER WITH CONTROLLED FALLBACK. The previous parallel mode
    // (SMTP + Resend fired simultaneously) delivered TWO copies of every
    // non-auth email. Now: attempt the preferred provider; only if it
    // FAILS (nothing delivered) fall back to the other provider once. A
    // fallback can never duplicate because the primary did not deliver.
    // Authentication emails keep single-provider semantics (no fallback
    // duplicates; the preferred provider is attempted, then the other).
    const preferred: 'smtp' | 'resend' =
      options.preferredProvider ||
      (options.category === 'authentication' ? 'resend' : 'resend');
    const fallback: 'smtp' | 'resend' | null =
      preferred === 'resend'
        ? this.transporter
          ? 'smtp'
          : null
        : this.resend
          ? 'resend'
          : null;

    const attempts: Array<'smtp' | 'resend'> = [];
    const primaryReady =
      preferred === 'resend' ? !!this.resend : !!this.transporter;
    if (primaryReady) {
      attempts.push(preferred);
      if (fallback && !options.useSingleProvider) attempts.push(fallback); // controlled fallback AFTER a failed primary
    } else if (fallback && !options.useSingleProvider) {
      attempts.push(fallback); // preferred provider unavailable — start on the fallback
    }

    const outcomes: Array<{ provider: 'smtp' | 'resend'; success: boolean; messageId?: string; error?: string; from?: string; ambiguous?: boolean }> = [];
    for (const provider of attempts) {
      const result =
        provider === 'resend'
          ? await this.sendViaResend(toArray, options, resendFrom, replyTo)
          : await this.sendViaSmtp(toAddress, options, smtpFrom, replyTo);
      outcomes.push(result);
      if (result.success) break; // delivered by THIS provider — stop; no fallback copy
      // AMBIGUOUS ACCEPTANCE (RELEASE-GATE1): the provider may hold the
      // message — falling back would double-send. Stop the chain; the
      // outcome is recorded honestly for manual reconciliation.
      if ((result as any).ambiguous) break;
    }

    const firstSuccess = outcomes.find((r) => r.success);
    const ambiguousFailure = !firstSuccess && outcomes.some((r) => (r as any).ambiguous);

    // Log results
    for (const r of outcomes) {
      if (r.success) {
        this.logger.log(`✅ ${r.provider} accepted email to ${toAddress}: ${r.messageId}`);
      } else {
        this.logger.warn(`⚠️ ${r.provider} failed for ${toAddress}: ${r.error}`);
      }
    }

    // Update email log based on results — 'sent' records PROVIDER ACCEPTANCE
    // (delivery confirmation arrives via the provider webhook). An ambiguous
    // failure stays 'pending' with the error recorded: the provider may yet
    // deliver, so a retry must not fire automatically.
    if (emailLog) {
      if (firstSuccess) {
        await this.emailLogModel.findByIdAndUpdate(emailLog._id, {
          status: 'sent',
          sentAt: new Date(),
          messageId: firstSuccess.messageId,
          provider: firstSuccess.provider,
          from: firstSuccess.from,
        });
      } else {
        const errors = outcomes.map((r) => `${r.provider}: ${r.error}`).join('; ');
        await this.emailLogModel.findByIdAndUpdate(emailLog._id, {
          ...(ambiguousFailure ? { status: 'pending' } : { status: 'failed', failedAt: new Date() }),
          errorMessage: ambiguousFailure ? `AMBIGUOUS: provider may hold the message — ${errors}` : errors,
          provider: outcomes.map((r) => r.provider).join('+'),
        });
      }
    }

    if (firstSuccess) {
      return { success: true, messageId: firstSuccess.messageId, emailLogId: emailLog?._id?.toString() };
    }

    const allErrors = outcomes.map((r) => `${r.provider}: ${r.error}`).join('; ');
    this.logger.error(`All providers failed for ${toAddress}: ${allErrors}`);
    return {
      success: false,
      error: allErrors,
      emailLogId: emailLog?._id?.toString(),
      ...(ambiguousFailure ? { ambiguous: true } : {}),
    } as any;
  }

  /**
   * Send email via SMTP (Gmail) with retry logic
   */
  private async sendViaSmtp(
    toAddress: string,
    options: EmailOptions,
    from: string,
    replyTo: string,
  ): Promise<{ provider: 'smtp'; success: boolean; messageId?: string; error?: string; from: string; ambiguous?: boolean }> {
    let lastError: Error | null = null;
    let ambiguous = false;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const result = await this.transporter!.sendMail({
          from,
          to: toAddress,
          subject: options.subject,
          html: options.html,
          text: options.text,
          replyTo,
          attachments: options.attachments,
        });
        return { provider: 'smtp', success: true, messageId: result.messageId, from };
      } catch (error: any) {
        lastError = error;
        const isRetryable = error.code === 'ETIMEDOUT' ||
                           error.code === 'ECONNRESET' ||
                           error.code === 'ECONNREFUSED' ||
                           error.message?.includes('timeout') ||
                           error.message?.includes('Connection');
        // AMBIGUOUS ACCEPTANCE: a timeout/reset AFTER the DATA phase means
        // the message may have been accepted — retrying or falling back
        // could deliver a second copy. Only pre-connection failures
        // (ECONNREFUSED, greeting timeout) are safely retryable.
        if (error.code === 'ECONNREFUSED') {
          ambiguous = false;
        } else if (isRetryable || options.triggeredBy==='report_scheduler') {
          ambiguous = true;
        }

        if (isRetryable && attempt < this.maxRetries && !ambiguous) {
          await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * (attempt + 1)));
          continue;
        }
        break;
      }
    }

    return {
      provider: 'smtp',
      success: false,
      error: lastError?.message || 'SMTP failed',
      from,
      ...(ambiguous ? { ambiguous: true } : {}),
    };
  }

  /**
   * Send email via Resend (HTTP API) - works even when SMTP ports are blocked
   */
  private async sendViaResend(
    toArray: string[],
    options: EmailOptions,
    from: string,
    replyTo: string,
  ): Promise<{ provider: 'resend'; success: boolean; messageId?: string; error?: string; from: string; ambiguous?: boolean }> {
    try {
      // EMAIL-REPORTS-CORE1: attachments must survive the Resend path — the
      // previous implementation silently dropped them (masked by the old
      // parallel mode where SMTP also delivered the mail). Resend expects
      // base64 content.
      const attachments = options.attachments?.map((a) => ({
        filename: a.filename,
        content: Buffer.isBuffer(a.content)
          ? a.content.toString('base64')
          : Buffer.from(a.content, 'utf8').toString('base64'),
        contentType: a.contentType,
      }));

      const result = await this.resend!.emails.send({
        from,
        to: toArray,
        subject: options.subject,
        html: options.html,
        text: options.text,
        replyTo,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      } as any, {
        // RELEASE-GATE1: provider-side idempotency — when the caller supplies
        // a key, Resend itself deduplicates retries of the same logical
        // email (a timeout after acceptance cannot produce a second copy).
        ...(options.idempotencyKey
          ? { headers: { 'Idempotency-Key': options.idempotencyKey } }
          : {}),
      } as any);

      if (result.error) {
        // For scheduled reports, unknown, conflict or server-side errors do
        // not prove non-acceptance. No cross-provider fallback on uncertainty.
        const code=Number((result.error as any).statusCode);
        const definitelyRejected=[400,401,403,404,422,429].includes(code);
        return { provider: 'resend', success: false, error: result.error.message, from, ...((options.triggeredBy==='report_scheduler'||options.useSingleProvider)&&!definitelyRejected?{ambiguous:true}:{}) };
      }

      return { provider: 'resend', success: true, messageId: result.data?.id, from };
    } catch (error: any) {
      // AMBIGUOUS ACCEPTANCE: a network timeout/reset after the request may
      // have reached Resend leaves delivery UNKNOWN. The caller must NOT
      // fall back (that would double-send) and must not auto-retry.
      const ambiguous =
        options.triggeredBy==='report_scheduler' ||
        error?.code === 'ETIMEDOUT' ||
        error?.code === 'ECONNRESET' ||
        error?.name === 'AbortError' ||
        /timeout|network|fetch failed/i.test(error?.message || '');
      return {
        provider: 'resend',
        success: false,
        error: error.message,
        from,
        ...(ambiguous ? { ambiguous: true } : {}),
      };
    }
  }

  async sendTemplateEmail(options: TemplateEmailOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const template = await this.templateModel.findOne({ 
      name: options.templateName,
      active: true,
    });

    if (!template) {
      return { success: false, error: `Template '${options.templateName}' not found` };
    }

    // Replace variables in template
    let html = template.htmlContent;
    let subject = template.subject;
    let text = template.textContent || '';

    for (const [key, value] of Object.entries(options.variables)) {
      const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
      html = html.replace(regex, String(value));
      subject = subject.replace(regex, String(value));
      text = text.replace(regex, String(value));
    }

    return this.sendEmail({
      to: options.to,
      subject,
      html,
      text: text || undefined,
      attachments: options.attachments,
      templateName: options.templateName,
    });
  }

  /**
   * Generate base email layout with SmartDuka branding — clean, professional, all inline styles
   */
  private getBaseLayout(content: string, footerText?: string): string {
    const year = new Date().getFullYear();
    const url = process.env.FRONTEND_URL || 'https://www.smartduka.org';
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta name="color-scheme" content="light">
<title>SmartDuka</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;color:#111827;line-height:1.6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f5;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:8px;border-top:3px solid #f97316;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
<tr><td style="padding:28px 36px 0;text-align:center;">
  <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
    <td style="padding-right:8px;vertical-align:middle;"><img src="https://www.smartduka.org/brand-icon" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;" /></td>
    <td style="vertical-align:middle;font-size:22px;font-weight:800;letter-spacing:-0.3px;white-space:nowrap;"><span style="color:#111827;">Smart</span><span style="color:#f75b0b;">Duka</span></td>
  </tr></table>
</td></tr>
<tr><td style="padding:24px 36px 32px;">
  ${content}
</td></tr>
<tr><td style="padding:24px 36px;border-top:1px solid #f3f4f6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  <tr><td style="text-align:center;">
    <p style="margin:0 0 6px;font-size:11px;color:#9ca3af;">${footerText || 'This is an automated message from SmartDuka.'}</p>
    <p style="margin:0 0 8px;font-size:12px;color:#9ca3af;">
      <a href="tel:+254729983567" style="color:#9ca3af;text-decoration:none;">0729 983 567</a> &nbsp;&middot;&nbsp;
      <a href="mailto:smartdukainfo@gmail.com" style="color:#9ca3af;text-decoration:none;">smartdukainfo@gmail.com</a> &nbsp;&middot;&nbsp;
      <a href="${url}" style="color:#9ca3af;text-decoration:none;">smartduka.org</a>
    </p>
    <p style="margin:0;font-size:11px;color:#d1d5db;">&copy; ${year} SmartDuka. All rights reserved.</p>
  </td></tr>
  </table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  }

  /**
   * Wrap content in SmartDuka branded email layout (public for manual emails)
   * Fixed: guards against null/undefined/empty content to prevent empty body emails
   */
  wrapInLayout(content: string, footerText?: string): string {
    // Guard against null/undefined/empty content — prevents empty body emails
    if (!content || typeof content !== 'string' || !content.trim()) {
      this.logger.warn('wrapInLayout called with empty/null content');
      return this.getBaseLayout(
        '<p style="margin:0;font-size:14px;color:#6b7280;text-align:center;">No content provided.</p>',
        footerText,
      );
    }

    // Check if content already has full HTML structure
    if (content.includes('<!DOCTYPE') || content.includes('<html')) {
      return content;
    }

    // Convert plain text line breaks to HTML if content appears to be plain text
    let htmlContent = content;
    if (!content.includes('<p>') && !content.includes('<div>') && !content.includes('<br') && !content.includes('<table')) {
      // Convert markdown-style links to HTML
      htmlContent = content.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" style="color:#f97316;text-decoration:none;">$1</a>');
      // Convert line breaks to paragraphs
      htmlContent = content
        .split(/\n\n+/)
        .map(para => `<p style="margin:0 0 14px;font-size:14px;color:#374151;line-height:1.6;">${para.replace(/\n/g, '<br>')}</p>`)
        .join('');
    }

    return this.getBaseLayout(htmlContent, footerText || 'This message was sent by the SmartDuka team.');
  }

  // Seed default email templates with professional SmartDuka branding
  async seedTemplates(): Promise<void> {
    const templates = getAllTemplatesForSeeding();

    for (const template of templates) {
      if (!template) continue;
      await this.templateModel.updateOne(
        { name: template.name },
        { $set: template },
        { upsert: true },
      );
    }

    this.logger.log(`Seeded ${templates.length} professional email templates with SmartDuka branding`);
  }

}
