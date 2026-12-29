/** Server policy for opt-in personal browser sessions. No client trust flag is authoritative. */
export const PERSONAL_SESSION_DAYS = 30;
export const PERSONAL_IDLE_DAYS = 7;
export const PERSONAL_MAX_ROTATIONS = 3000;
// __Host- prevents sibling subdomains from injecting a Domain-scoped cookie of the same name.
export const PERSONAL_REFRESH_COOKIE = '__Host-smartduka_personal_refresh';
export const PERSONAL_ORIGIN = 'https://www.smartduka.org';
export const PERSONAL_API_HOST = 'api.smartduka.org';

export function personalTransportAllowed(input: {enabled?: string; environment?: string; hostname?: string; origin?: string}): boolean {
  return input.enabled === 'true' && input.environment === 'production' &&
    input.hostname === PERSONAL_API_HOST && input.origin === PERSONAL_ORIGIN;
}

export function validPersonalDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

export function personalEnrollmentAllowed(input: {transportAllowed:boolean; optedIn:unknown; role:unknown; emailVerified:unknown; shopStatus:unknown; freshPasswordAndOtp:boolean; deviceId:unknown}): boolean {
  return input.transportAllowed && input.optedIn === true && input.role === 'admin' &&
    input.emailVerified === true && input.shopStatus === 'active' &&
    input.freshPasswordAndOtp === true && validPersonalDeviceId(input.deviceId);
}

export function personalRenewalAllowed(input: {transportAllowed:boolean; tokenSource:unknown; deviceId:unknown; storedDeviceId:unknown; expectedSessionId:unknown; storedSessionId:unknown}): boolean {
  return input.transportAllowed && input.tokenSource === 'personal_cookie' &&
    validPersonalDeviceId(input.deviceId) && input.deviceId === input.storedDeviceId &&
    typeof input.storedSessionId === 'string' && input.storedSessionId.length > 0 &&
    input.expectedSessionId === input.storedSessionId;
}

export function personalExpiry(now:number, absoluteExpiry:number): number {
  return Math.min(absoluteExpiry, now + PERSONAL_IDLE_DAYS * 86400000);
}

export function privilegedEnrollmentAllowed(input: {transportAllowed:boolean; optedIn:unknown; role:unknown; accountStatus:unknown; freshPasswordAndOtp:boolean; deviceId:unknown}): boolean {
  return input.transportAllowed && input.optedIn === true && input.role === 'super_admin' && input.accountStatus === 'active' && input.freshPasswordAndOtp === true && validPersonalDeviceId(input.deviceId);
}
