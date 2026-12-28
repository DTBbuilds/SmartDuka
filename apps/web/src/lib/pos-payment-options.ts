export interface MpesaCheckoutStatus {
  isConfigured: boolean;
  isVerified: boolean;
  isEnabled: boolean;
  initiationAllowed?: boolean;
}

export type AirtelCheckoutStatus = 'setup' | 'checking' | 'unavailable' | 'ready';
export type PaymentSetupTab = 'mpesa' | 'airtel' | 'pochi' | 'stripe';
export type PaymentBlock = { label: string; detail: string; tab?: PaymentSetupTab };

export function mpesaCheckoutBlock(status: MpesaCheckoutStatus | null | undefined): PaymentBlock | null {
  if (!status) return { label: 'Status unavailable', detail: 'SmartDuka couldn’t confirm the shop’s M-Pesa status. Refresh payment options or choose another method.' };
  if (!status.isConfigured) return { label: 'Setup required', detail: 'Connect your shop’s Till or Paybill and Safaricom Daraja credentials. Setup alone does not make live STK available.', tab: 'mpesa' };
  if (!status.isEnabled) return { label: 'Disabled in shop settings', detail: 'An owner can review the shop’s M-Pesa settings before taking payment.', tab: 'mpesa' };
  if (!status.isVerified) return { label: 'Verification required', detail: 'Verify the Daraja credentials in your shop settings. Verification does not confirm live settlement.', tab: 'mpesa' };
  if (status.initiationAllowed === false) return { label: 'STK paused', detail: 'New STK prompts are not available for this shop right now. Choose another method and check any pending payment before trying again.' };
  if (status.initiationAllowed !== true) return { label: 'Status unavailable', detail: 'Live STK availability couldn’t be checked. Refresh payment options or use another method.' };
  return null;
}

export function airtelCheckoutBlock(status: AirtelCheckoutStatus, restriction?: string): PaymentBlock | null {
  if (restriction) return { label: 'Unavailable for this sale', detail: restriction };
  if (status === 'ready') return null;
  if (status === 'setup') return { label: 'Setup required', detail: 'Save a shop-owned Airtel Till. For manual checkout, check the payment in the shop account before recording its reference.', tab: 'airtel' };
  if (status === 'checking') return { label: 'Checking availability', detail: 'SmartDuka is checking whether Airtel Money can be recorded safely.' };
  return { label: 'Currently unavailable', detail: 'The Till is saved, but SmartDuka couldn’t confirm that Airtel payments can be recorded safely. Refresh payment options or choose another method.' };
}

export function cardCheckoutBlock(ready: boolean | undefined): PaymentBlock | null {
  if (ready === true) return null;
  if (ready === false) return { label: 'Setup required', detail: 'Connect or finish configuring the shop’s Stripe account before accepting card payments.', tab: 'stripe' };
  return { label: 'Status unavailable', detail: 'SmartDuka couldn’t confirm card payment availability. Refresh payment options or choose another method.' };
}

export function pochiCheckoutBlock(status:AirtelCheckoutStatus,restriction?:string):PaymentBlock|null{
 if(restriction)return {label:'Unavailable for this sale',detail:restriction};
 if(status==='ready')return null;
 if(status==='setup')return {label:'Setup required',detail:'Configure the shop-owned Pochi destination in Payment settings.',tab:'pochi'};
 if(status==='checking')return {label:'Checking availability',detail:'Checking Pochi recording capability.'};
 return {label:'Currently unavailable',detail:'Pochi recording capability is not confirmed. Refresh payment options.'};
}
