import { ForbiddenException } from '@nestjs/common';
import { ReceiptSettingsController } from './receipt-settings.controller';
import { ReceiptSettingsService } from '../services/receipt-settings.service';

describe('Receipt shop authority', () => {
  const service = {
    getSettings: jest.fn(),
    updateSettings: jest.fn(),
    applyPreset: jest.fn(),
    resetToDefaults: jest.fn(),
    updateLogo: jest.fn(),
    removeLogo: jest.fn(),
  };
  const controller = new ReceiptSettingsController(service as unknown as ReceiptSettingsService);
  const cashier = { user: { shopId: 'shop-a', role: 'cashier', sub: 'cashier-a' } };
  const owner = { user: { shopId: 'shop-a', role: 'admin', sub: 'owner-a' } };

  it('reads only the signed-in shop settings, including for cashiers', async () => {
    await controller.getSettings(cashier);
    expect(service.getSettings).toHaveBeenCalledWith('shop-a');
    await expect(controller.getSettings({ user: { role: 'admin' } })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects cashier writes and uses the owner token scope and actor id', async () => {
    await expect(controller.updateSettings(cashier, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.applyPreset(cashier, 'standard')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.resetToDefaults(cashier)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.uploadLogo(cashier, { logoUrl: 'https://example.test/logo' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.removeLogo(cashier)).rejects.toBeInstanceOf(ForbiddenException);
    await controller.updateSettings(owner, { footerMessage: 'Thank you' });
    expect(service.updateSettings).toHaveBeenCalledWith('shop-a', { footerMessage: 'Thank you' }, 'owner-a');
  });
});
