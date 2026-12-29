import { EmailService } from './email.service';

describe('authentication email delivery safety', () => {
  let service: EmailService;
  let saved: any[];
  let smtpSend: jest.Mock;
  let resendSend: jest.Mock;
  let initialise: jest.SpyInstance;

  beforeEach(() => {
    saved = [];
    const logModel = class {
      _id = 'test-log';
      constructor(public data: any) { saved.push(data); }
      async save() { return this; }
      static findByIdAndUpdate = jest.fn().mockResolvedValue({});
    };
    initialise = jest.spyOn(EmailService.prototype as any, 'initializeProviders').mockImplementation(() => undefined);
    service = new EmailService({} as any, logModel as any);
    smtpSend = jest.fn().mockResolvedValue({ messageId: 'smtp-id' });
    resendSend = jest.fn().mockResolvedValue({ data: { id: 'resend-id' }, error: null });
    (service as any).transporter = { sendMail: smtpSend };
    (service as any).resend = { emails: { send: resendSend } };
  });

  afterEach(() => initialise.mockRestore());

  const otp = {
    to: 'owner@example.test', subject: 'Code 123456', html: '<b>1</b><b>2</b><b>3</b><b>4</b><b>5</b><b>6</b>',
    text: 'Code 123456', category: 'authentication', templateName: 'otp_login_verification',
    templateVariables: { code: '123456' }, useSingleProvider: true, preferredProvider: 'resend' as const,
  };

  it('keeps OTP contents out of the audit record without altering delivered content', async () => {
    await expect(service.sendEmail(otp)).resolves.toMatchObject({ success: true, messageId: 'resend-id' });
    expect(saved[0]).toMatchObject({ subject: 'SmartDuka verification code', htmlContent: '[REDACTED]', textContent: '[REDACTED]' });
    expect(saved[0].templateVariables).toBeUndefined();
    expect(resendSend).toHaveBeenCalledWith(expect.objectContaining({ subject: otp.subject, html: otp.html, text: otp.text }), expect.anything());
    expect(smtpSend).not.toHaveBeenCalled();
  });

  it('does not fall back to SMTP after an OTP provider rejection', async () => {
    resendSend.mockResolvedValue({ data: null, error: { message: 'rejected', statusCode: 403 } });
    await expect(service.sendEmail(otp)).resolves.toMatchObject({ success: false });
    expect(smtpSend).not.toHaveBeenCalled();
  });

  it('does not fall back on an uncertain OTP provider response', async () => {
    resendSend.mockResolvedValue({ data: null, error: { message: 'unavailable', statusCode: 500 } });
    await expect(service.sendEmail(otp)).resolves.toMatchObject({ success: false, ambiguous: true });
    expect(smtpSend).not.toHaveBeenCalled();
  });

  it('preserves non-authentication email fallback after a definitive rejection', async () => {
    resendSend.mockResolvedValue({ data: null, error: { message: 'rejected', statusCode: 403 } });
    await expect(service.sendEmail({ ...otp, category: 'other', templateName: 'support_update', useSingleProvider: false })).resolves.toMatchObject({ success: true, messageId: 'smtp-id' });
    expect(smtpSend).toHaveBeenCalledTimes(1);
  });
});
