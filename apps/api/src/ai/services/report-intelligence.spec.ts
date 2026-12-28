import {analyseDigest,comparisonWindows,compareSales,unavailableComparison} from './report-intelligence';
import type {ReportMetrics} from '../../reports/report-renderer.service';
const now=new Date('2026-12-28T07:00:00Z');
const w=comparisonWindows(new Date('2026-12-26T21:00:00Z'),new Date('2026-12-27T21:00:00Z'),'Africa/Nairobi','daily',now)!;
const sale=(i:number,total:number,currency='KES')=>({createdAt:new Date(w[i].start.getTime()+1000),currency,total,tax:0});
describe('Hyper Engine report intelligence',()=>{
 it('uses same-weekday completed windows and median of active observations',()=>{
  expect(w[1].start.toISOString()).toBe('2026-12-19T21:00:00.000Z');
  const c=compareSales(w,[sale(0,50),sale(1,100),sale(2,100),sale(3,100),sale(4,1000)],'KES',1,50,false);
  expect(c).toMatchObject({status:'supported',baselinePeriods:4,baselineDailyRevenue:100,changePercent:-50});
 });
 it('rejects incomplete periods, currency mismatch, truncated and mismatched cohorts',()=>{
  expect(comparisonWindows(w[0].start,w[0].end,'Africa/Nairobi','daily',w[0].start)).toBeNull();
  expect(compareSales(w,[sale(0,10,'AUD')],'KES',1,10,false).status).toBe('limited');
  expect(compareSales(w,[sale(0,10)],'KES',1,10,true).changePercent).toBeNull();
  expect(compareSales(w,[sale(0,10)],'KES',2,10,false).status).toBe('limited');
  expect(compareSales(w,[sale(0,10),sale(1,10)],'KES',1,10,false).changePercent).toBeNull();
 });
 it('uses calendar months with differing day lengths',()=>{
  const m=comparisonWindows(new Date('2026-11-01T00:00:00Z'),new Date('2026-12-01T00:00:00Z'),'UTC','monthly',now)!;
  expect(m.map(x=>x.days)).toEqual([30,31,30,31,31]);
 });
 it('reports older server-recorded reconciliation cases without claiming visibility of device-only sales',()=>{
  const m={orders:0,outstanding:0,cashOutboxReviewCount:1,cashReviewBacklog:{count:3,limited:true,olderThanHour:2,stockReview:2,paymentReview:1,asOf:now.toISOString()}} as unknown as ReportMetrics;
  const result=analyseDigest(m,unavailableComparison('Insufficient history'));
  expect(result.actions.find(x=>x.id==='cash-backlog')?.evidence).toContain('At least 3');
  expect(result.actions.find(x=>x.id==='cash-period-review')?.priority).toBe('high');
  expect(result.limitations.some(x=>x.includes('Device-only'))).toBe(true);
 });
 it('prioritises observed negative gross and stockout evidence, never treats an unsupported source as zero',()=>{
  const m={currency:'KES',orders:2,billedRevenue:100,outstanding:10,financialEvidence:{grossProfit:-5,movements:[]},inventoryDigest:{signals:{stockouts:2,stockLimited:true,expiry:null,expiryLimited:true,noSales:3,demandLimited:false,coverageRisk:null,writeoffs:null,lossLimited:true,costUnknown:null}}} as unknown as ReportMetrics;
  const a=analyseDigest(m,unavailableComparison('Insufficient history'));
  expect(a.actions[0].priority).toBe('high');
  expect(a.actions.find(x=>x.id==='stockouts')?.evidence).toContain('At least 2');
  expect(a.actions.some(x=>x.id==='expiry')).toBe(false);
  expect(a.actions.find(x=>x.id==='payment-gap')?.evidence).toContain('not confirmed customer debt');
  expect(a.limitations).toContain('Insufficient history');
 });
});
