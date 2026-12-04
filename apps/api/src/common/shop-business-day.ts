import { Model, Types } from 'mongoose';
import { NotFoundException } from '@nestjs/common';

/** Existing reporting defaults; explicit valid shop timezone takes precedence. */
export function shopTimezone(shop: { timezone?: string; country?: string }): string {
  if (shop.timezone) {
    // Invalid configured zone is an error, not a different business day.
    new Intl.DateTimeFormat('en', { timeZone: shop.timezone });
    return shop.timezone;
  }
  return shop.country?.toUpperCase() === 'AU' ? 'Australia/Sydney' : 'Africa/Nairobi';
}

export async function readShopTimezone(model: Model<any>, shopId: string): Promise<string> {
  const shop = await model.findById(new Types.ObjectId(shopId)).select('timezone country').lean().exec();
  if (!shop) throw new NotFoundException('Shop not found');
  return shopTimezone(shop as { timezone?: string; country?: string });
}

export function localYmd(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(instant);
  const get = (type: string) => parts.find(p => p.type === type)?.value;
  return get('year') + '-' + get('month') + '-' + get('day');
}

export function addCalendarDays(ymd: string, days: number): string {
  const date = new Date(ymd + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== ymd || !Number.isInteger(days)) throw new RangeError('Invalid calendar day');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0,10);
}

/** Find the first instant in the specified local date. Search local calendar
 * labels rather than assuming today's noon offset applies at midnight. */
function localDayStart(ymd: string, timeZone: string): Date {
  const nominal = new Date(addCalendarDays(ymd,0) + 'T00:00:00.000Z').getTime();
  let low = nominal - 48 * 3600000, high = nominal + 48 * 3600000;
  const formatter = new Intl.DateTimeFormat('en', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' });
  const ymdAt = (ms: number) => {
    const parts = formatter.formatToParts(new Date(ms));
    const get = (type: string) => parts.find(p => p.type === type)?.value;
    return get('year') + '-' + get('month') + '-' + get('day');
  };
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (ymdAt(mid) < ymd) low = mid; else high = mid;
  }
  return new Date(high);
}

export function shopDayRangeUtc(ymd: string, timeZone: string): { start: Date; end: Date } {
  return { start: localDayStart(ymd,timeZone), end: localDayStart(addCalendarDays(ymd,1),timeZone) };
}

export function shopDayForInstant(instant: Date, timeZone: string) {
  return shopDayRangeUtc(localYmd(instant,timeZone),timeZone);
}
