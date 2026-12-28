import {ReportSchedulerService} from './report-scheduler.service';
import {Types} from 'mongoose';
const SHOP='507f1f77bcf86cd799439011',OTHER='507f1f77bcf86cd799439012',ID='507f1f77bcf86cd799439013';
const row={_id:new Types.ObjectId(ID),frequency:'daily',periodKey:'2026-12-27',periodStart:new Date('2026-12-27'),periodEnd:new Date('2026-12-28'),timezone:'UTC',status:'accepted',recipients:['private@example.test'],metricsSummary:{digest:{version:1,periodLabel:'27 Dec',generatedAt:new Date('2026-12-28'),currency:'KES',billedRevenue:100,orders:2,profitability:{grossProfit:20},intelligence:{actions:[{priority:'high'}]}}}};
function boot(active=true){
 const q={select:jest.fn().mockReturnThis(),sort:jest.fn().mockReturnThis(),limit:jest.fn().mockReturnThis(),lean:jest.fn().mockReturnThis(),exec:jest.fn().mockResolvedValue([row])};
 const one={select:jest.fn().mockReturnThis(),lean:jest.fn().mockReturnThis(),exec:jest.fn().mockResolvedValue(row)};
 const runs={find:jest.fn().mockReturnValue(q),findOne:jest.fn().mockReturnValue(one)};
 const shops={findOne:jest.fn().mockReturnValue({select:()=>({lean:()=>({exec:async()=>active?{_id:SHOP}:null})})})};
 const renderer={pdf:jest.fn().mockResolvedValue(Buffer.from('%PDF-'))};
 const service=new ReportSchedulerService(runs as any,{} as any,shops as any,{} as any,{} as any,{} as any,renderer as any,{} as any,{} as any);
 return {service,runs,q,one,renderer};
}
describe('shop report archive',()=>{
 it('uses authenticated tenant, bounded cursor and explicit summary without recipients',async()=>{
  const {service,runs,q}=boot();const p=await service.shopDigests(SHOP,'daily',ID);
  expect(runs.find).toHaveBeenCalledWith({shopId:new Types.ObjectId(SHOP),frequency:'daily',_id:{$lt:new Types.ObjectId(ID)},status:{$in:['accepted','delivered']},'metricsSummary.digest.version':1});
  expect(q.limit).toHaveBeenCalledWith(26);expect(p.items[0]).toMatchObject({id:ID,highPriority:1,grossProfit:20});expect(JSON.stringify(p)).not.toContain('private@example.test');
 });
 it('rejects invalid filters and inactive shops',async()=>{
  const {service,runs}=boot();await expect(service.shopDigests(SHOP,'yearly')).rejects.toThrow();await expect(service.shopDigests(SHOP,'daily','invalid')).rejects.toThrow();expect(runs.find).not.toHaveBeenCalled();
  const inactive=boot(false);await expect(inactive.service.shopDigests(SHOP)).rejects.toThrow();expect(inactive.runs.find).not.toHaveBeenCalled();
 });
 it('PDF is rendered from saved snapshot using shop-scoped lookup',async()=>{
  const {service,runs,renderer,one}=boot();await service.shopDigestPdf(SHOP,ID);expect(runs.findOne).toHaveBeenCalledWith(expect.objectContaining({shopId:new Types.ObjectId(SHOP),_id:new Types.ObjectId(ID)}));expect(renderer.pdf).toHaveBeenCalledWith(expect.objectContaining({billedRevenue:100,generatedAt:new Date('2026-12-28')}));
  one.exec.mockResolvedValue(null);await expect(service.shopDigestPdf(OTHER,ID)).rejects.toThrow();expect(renderer.pdf).toHaveBeenCalledTimes(1);
 });
});
