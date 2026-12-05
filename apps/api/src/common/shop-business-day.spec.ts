import { shopDayRangeUtc, shopDayForInstant, shopTimezone, addCalendarDays, readShopTimezone } from './shop-business-day';

describe('SD-INTEGRITY-005 local financial periods', () => {
  it.each([
    ['Africa/Nairobi','2026-10-23','2026-10-22T21:00:00.000Z','2026-10-23T21:00:00.000Z',24],
    ['Australia/Sydney','2026-10-04','2026-10-03T14:00:00.000Z','2026-10-04T13:00:00.000Z',23],
    ['Australia/Sydney','2026-04-05','2026-04-04T13:00:00.000Z','2026-04-05T14:00:00.000Z',25],
    ['Australia/Perth','2026-10-04','2026-10-03T16:00:00.000Z','2026-10-04T16:00:00.000Z',24],
  ])('resolves %s %s using local midnights', (zone,day,start,end,hours) => {
    const range = shopDayRangeUtc(day,zone);
    expect(range.start.toISOString()).toBe(start);
    expect(range.end.toISOString()).toBe(end);
    expect((range.end.getTime()-range.start.getTime())/3600000).toBe(hours);
    expect(shopDayForInstant(range.start,zone)).toEqual(range);
    expect(shopDayForInstant(range.end,zone).start).toEqual(range.end);
  });
  it('uses a configured timezone and the established country defaults',()=>{
    expect(shopTimezone({timezone:'Australia/Perth',country:'AU'})).toBe('Australia/Perth');
    expect(shopTimezone({country:'AU'})).toBe('Australia/Sydney');
    expect(shopTimezone({country:'KE'})).toBe('Africa/Nairobi');
    expect(()=>shopTimezone({timezone:'not/a-zone'})).toThrow();
    expect(addCalendarDays('2026-12-31',1)).toBe('2027-01-01');
  });
  it('does not substitute a timezone when the shop lookup fails', async()=>{
    const model = {findById:()=>({select:()=>({lean:()=>({exec:async()=>{throw new Error('offline')}})})})};
    await expect(readShopTimezone(model as any,'507f1f77bcf86cd799439011')).rejects.toThrow('offline');
  });
});
