import { OwnerEmailActionsService } from './owner-email-actions.service';
const SHOP='507f1f77bcf86cd799439011';
const boot=(overrides:any={})=>{
 const read=(value:any)=>({read:jest.fn().mockResolvedValue(value)});
 const owner=read({earlierPendingOrders:2,refundReviewOrders:1,pendingVariances:0});
 const restock=read({catalogLimited:false,resultsLimited:false,hasSeparateBranches:false,pendingAvailable:true,rows:[{state:'out_of_stock'}]});
 const risk=read({expiry:{available:true,limited:false,rows:[{state:'within_7',stock:2}]}});
 const writeoffs={report:jest.fn().mockResolvedValue({limited:false,totals:{},rows:[{}],legacyUnvaluedRecords:1})};
 const customers=read({invoiceTruncated:false,orderTruncated:false,linkedInvoiceCount:0,invoices:[{balance:10,customer:'PRIVATE NAME'}],orders:[{balance:null}]});
 const suppliers=read({pendingTruncated:false,receivedTruncated:false,pending:[{}]});
 const d={owner,restock,risk,writeoffs,customers,suppliers,...overrides};
 return {d,service:new OwnerEmailActionsService(d.owner,d.restock,d.risk,d.writeoffs,d.customers,d.suppliers)};
};
describe('F1 owner email action evidence',()=>{
 it('reuses tenant-scoped evidence and prioritises review without sending',async()=>{
  const {d,service}=boot(),r=await service.read(SHOP);
  expect(r.actions.map(x=>x.id)).toEqual(['refund','restock','expiry','pending','loss','legacy-loss','customer','supplier']);
  for(const s of [d.owner,d.restock,d.risk,d.customers,d.suppliers])expect(s.read).toHaveBeenCalledWith(SHOP);
  expect(d.writeoffs.report).toHaveBeenCalledWith(SHOP);
  expect(JSON.stringify(r)).not.toContain('PRIVATE NAME');
  expect(r.actions.find(x=>x.id==='supplier')?.text).toContain('settlement is unknown');
 });
 it('keeps failed and incomplete sources explicit',async()=>{
  const {service}=boot({risk:{read:jest.fn().mockRejectedValue(new Error('offline'))}});
  const r=await service.read(SHOP);expect(r.sources.expiry).toBe('unavailable');expect(r.sources.customers).toBe('limited');
  expect(r.actions.some(x=>x.id==='expiry')).toBe(false);
  expect((await service.insights(SHOP)).some(x=>x.text.includes('Missing or limited evidence is not zero'))).toBe(true);
 });
 it('does not accept malformed tenant identity',async()=>{const {service,d}=boot();await expect(service.read('invalid')).rejects.toThrow();expect(d.owner.read).not.toHaveBeenCalled();});
});
