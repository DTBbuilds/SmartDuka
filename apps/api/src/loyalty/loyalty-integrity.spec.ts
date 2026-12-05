import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { LoyaltyService } from './loyalty.service';
jest.mock('nanoid', () => ({ nanoid: () => 'LOYALTY' }));

const SHOP = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';
const CUSTOMER = '507f1f77bcf86cd799439013';
const PROGRAM = '507f1f77bcf86cd799439014';
const ACCOUNT = '507f1f77bcf86cd799439015';
const ORDER = '507f1f77bcf86cd799439016';
const exec = (f: () => any) => ({ exec: async () => f() });

function boot() {
  const program = {_id:new Types.ObjectId(PROGRAM),shopId:new Types.ObjectId(SHOP),status:'active',pointsPerKsh:1,tiers:[{name:'Bronze',minPoints:0,bonusPointsMultiplier:1}]};
  const account:any = {_id:new Types.ObjectId(ACCOUNT),shopId:new Types.ObjectId(SHOP),customerId:new Types.ObjectId(CUSTOMER),programId:program._id,status:'active',totalPoints:10,availablePoints:10,redeemedPoints:0,tier:'Bronze',transactions:[]};
  const snapshot = () => ({...account,transactions:[...account.transactions]});
  const belongs = (q:any) => String(q.shopId)===SHOP;
  const programs = {
    findOne:jest.fn(q=>exec(()=>belongs(q) && (!q._id || String(q._id)===PROGRAM) ? program : null)),
    findOneAndUpdate:jest.fn((q,u,_o)=>exec(()=>belongs(q)&&String(q._id)===PROGRAM ? {...program,...u.$set} : null)),
  };
  const customers = {exists:jest.fn(q=>exec(()=>belongs(q)&&String(q._id)===CUSTOMER?{_id:CUSTOMER}:null))};
  const accounts = {
    findOne:jest.fn(q=>exec(()=>belongs(q) && (!q.customerId || String(q.customerId)===CUSTOMER) ? snapshot():null)),
    findOneAndUpdate:jest.fn((q,u,_o)=>exec(()=>{
      if(!belongs(q)||String(q._id)!==ACCOUNT||q.status!==account.status) return null;
      if(q.totalPoints!==undefined && q.totalPoints!==account.totalPoints) return null;
      if(q.availablePoints?.$gte!==undefined && account.availablePoints<q.availablePoints.$gte) return null;
      const orderId=q.transactions?.$not?.$elemMatch?.orderId;
      if(orderId && account.transactions.some((t:any)=>t.type==='earn'&&t.orderId===orderId))return null;
      for(const [key,delta] of Object.entries(u.$inc??{}))account[key]+=(delta as number);
      Object.assign(account,u.$set);
      account.transactions.push(u.$push.transactions);
      return snapshot();
    })),
  };
  return {account,programs,customers,accounts,service:new LoyaltyService(programs as any,accounts as any,customers as any)};
}
describe('SD-INTEGRITY-004 loyalty record consistency',()=>{
  it('awards the same new purchase only once under concurrent retries',async()=>{
    const x=boot();
    await Promise.all([x.service.earnPoints(SHOP,CUSTOMER,500,'purchase',ORDER),x.service.earnPoints(SHOP,CUSTOMER,500,'purchase',ORDER)]);
    expect(x.account.availablePoints).toBe(15);
    expect(x.account.totalPoints).toBe(15);
    expect(x.account.transactions).toEqual([expect.objectContaining({orderId:ORDER,amount:5,type:'earn'})]);
  });
  it('rejects competing redemptions when the combined balance is insufficient',async()=>{
    const x=boot();
    const results=await Promise.allSettled([x.service.redeemPoints(SHOP,CUSTOMER,7),x.service.redeemPoints(SHOP,CUSTOMER,7)]);
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(x.account.availablePoints).toBe(3);
    expect(x.account.redeemedPoints).toBe(7);
    expect(x.account.transactions).toHaveLength(1);
  });
  it('rejects invalid amounts before balance writes',async()=>{
    const x=boot();
    for(const points of [-1,0,1.5,NaN,Infinity])await expect(x.service.redeemPoints(SHOP,CUSTOMER,points)).rejects.toBeInstanceOf(BadRequestException);
    await expect(x.service.earnPoints(SHOP,CUSTOMER,-100)).rejects.toBeInstanceOf(BadRequestException);
    expect(x.accounts.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('checks customer ownership before enrolment or earning',async()=>{
    const x=boot();
    await expect(x.service.enrollCustomer(OTHER,CUSTOMER,PROGRAM)).rejects.toBeInstanceOf(NotFoundException);
    await expect(x.service.earnPoints(OTHER,CUSTOMER,500,'purchase',ORDER)).rejects.toBeInstanceOf(NotFoundException);
    expect(x.accounts.findOne).not.toHaveBeenCalled();
  });
  it('scopes program updates and allows only business settings',async()=>{
    const x=boot();
    await expect(x.service.updateProgram(OTHER,PROGRAM,{name:'Other'})).rejects.toBeInstanceOf(NotFoundException);
    await x.service.updateProgram(SHOP,PROGRAM,{name:'Updated',shopId:OTHER,status:'inactive'} as any);
    expect(x.programs.findOneAndUpdate).toHaveBeenLastCalledWith(expect.objectContaining({shopId:new Types.ObjectId(SHOP),_id:new Types.ObjectId(PROGRAM)}),{$set:{name:'Updated'}},{new:true,runValidators:true});
  });
});