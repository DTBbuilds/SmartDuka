import {localSendInstant,reportPeriod} from './report-calendar';
describe('report calendar',()=>{
 it('covers seven complete days in a weekly report',()=>{
  const p=reportPeriod('weekly',{hourLocal:8,dayOfWeekLocal:1},'Africa/Nairobi',new Date('2026-12-28T07:00:00Z'));
  expect(p.periodKey).toBe('2026-12-21..2026-12-28');expect(+p.periodEnd-+p.periodStart).toBe(7*86400000);
 });
 it('uses the previous actual monthly send day before this month is due',()=>{
  const p=reportPeriod('monthly',{hourLocal:9,dayOfMonthLocal:15},'UTC',new Date('2026-12-10T10:00Z'));
  expect(p.scheduledAt.toISOString()).toBe('2026-11-15T09:00:00.000Z');expect(p.periodKey).toBe('2026-10');
  expect(reportPeriod('monthly',{dayOfMonthLocal:15},'UTC',new Date('2026-12-10T10:00Z'),true).periodKey).toBe('2026-11');
 });
 it('uses the correct DST day length and handles a missing or repeated local hour',()=>{
  const p=reportPeriod('daily',{hourLocal:7},'Australia/Sydney',new Date('2026-10-04T23:00Z'));
  expect(+p.periodEnd-+p.periodStart).toBe(23*3600000);
  expect(localSendInstant('2026-10-04',2,'Australia/Sydney').toISOString()).toBe('2026-10-03T16:00:00.000Z');
  expect(localSendInstant('2026-04-05',2,'Australia/Sydney').toISOString()).toBe('2026-04-04T15:00:00.000Z');
 });
 it('does not report a partial current day',()=>{
  const p=reportPeriod('daily',{hourLocal:20},'UTC',new Date('2026-12-28T10:00Z'),true);expect(p.periodKey).toBe('2026-12-27');
 });
});
