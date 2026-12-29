import { BadRequestException } from '@nestjs/common';
import { OtpService } from './otp.service';

describe('personal device OTP delivery acceptance', () => {
  let service: OtpService;
  let sendEmail: jest.Mock;
  let findOne: jest.Mock;
  let updateOne: jest.Mock;
  let updateMany: jest.Mock;
  let sort: jest.Mock;
  const id = 'disposable-otp-record';

  beforeEach(() => {
    sendEmail = jest.fn().mockResolvedValue({ success: true });
    sort = jest.fn().mockResolvedValue(null);
    findOne = jest.fn().mockReturnValue({ sort });
    updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    updateMany = jest.fn().mockResolvedValue({ modifiedCount: 0 });
    const model = class {
      _id = id;
      constructor(public data: any) {}
      async save() { return this; }
      static findOne = findOne;
      static updateOne = updateOne;
      static updateMany = updateMany;
    };
    service = new OtpService(model as any, { sendEmail } as any);
  });

  it('invalidates a personal-device challenge when delivery is rejected', async () => {
    sendEmail.mockResolvedValue({ success: false, error: 'fixture rejection' });
    await expect(service.sendLoginOtp('owner@example.test', 'Owner', undefined, undefined, 'login', true))
      .resolves.toMatchObject({ success: false });
    expect(updateOne).toHaveBeenCalledWith({ _id: id, used: false }, { $set: { used: true } });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('accepts a successfully submitted personal-device challenge', async () => {
    await expect(service.sendLoginOtp('owner@example.test', 'Owner', undefined, undefined, 'login', true))
      .resolves.toMatchObject({ success: true, expiresIn: 600 });
    expect(updateOne).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ preferredProvider: 'resend', useSingleProvider: true }));
  });

  it('retains the cooldown even for a recently invalidated challenge', async () => {
    sort.mockResolvedValue({ used: true, createdAt: new Date() });
    await expect(service.sendLoginOtp('owner@example.test', 'Owner', undefined, undefined, 'login', true))
      .rejects.toThrow(BadRequestException);
    expect(findOne).toHaveBeenCalledWith(expect.objectContaining({ email: 'owner@example.test', type: 'login', createdAt: expect.anything() }));
    expect(findOne.mock.calls[0][0]).not.toHaveProperty('used');
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
