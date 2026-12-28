import 'reflect-metadata';
import {validate} from 'class-validator';
import {plainToInstance} from 'class-transformer';
import {isPochiDestination,POCHI_PAYMENT_METHOD} from './pochi-configuration';
import {UpdateShopSettingsDto} from './dto/update-shop-settings.dto';
import {ShopSettingsService} from './shop-settings.service';
import {OrderSchema} from '../sales/schemas/order.schema';
const SHOP='507f1f77bcf86cd799439011';
describe('Pochi configuration-only foundation',()=>{
 it('validates canonical Kenyan mobile numbers but not ownership',()=>{
  expect(POCHI_PAYMENT_METHOD).toBe('pochi_la_biashara');
  expect(isPochiDestination('+254700000001')).toBe(true);
  expect(isPochiDestination('+254100000001')).toBe(true);
  for(const v of [null,123456,'0700000001','+61400000000','+25470000000','+254700000001x'])expect(isPochiDestination(v)).toBe(false);
 });
 it('allows blank removal, rejects invalid DTO values',async()=>{
  expect(await validate(plainToInstance(UpdateShopSettingsDto,{pochiBusinessPhone:''}))).toHaveLength(0);
  expect(await validate(plainToInstance(UpdateShopSettingsDto,{pochiBusinessPhone:'+254700000001'}))).toHaveLength(0);
  expect((await validate(plainToInstance(UpdateShopSettingsDto,{pochiBusinessPhone:'bad'}))).length).toBeGreaterThan(0);
 });
 it('writes only to active KES shops and does not modify unrelated settings',async()=>{
  const update=jest.fn().mockResolvedValue({});
  const lookup=jest.fn().mockResolvedValue({status:'active',currency:'KES'});
  const service=new ShopSettingsService({findOneAndUpdate:update} as any,{findById:()=>({exec:lookup})} as any);
  await service.update(SHOP,{pochiBusinessPhone:'+254700000001'});
  expect(update).toHaveBeenCalledWith({shopId:SHOP},expect.objectContaining({pochiBusinessPhone:'+254700000001'}),expect.anything());
  update.mockClear();lookup.mockResolvedValue({status:'active',currency:'AUD'});
  await expect(service.update(SHOP,{pochiBusinessPhone:'+254700000001'})).rejects.toThrow();
  expect(update).not.toHaveBeenCalled();
  await service.update(SHOP,{pochiBusinessPhone:''});
  expect(update).toHaveBeenCalledTimes(1);
  lookup.mockResolvedValue({status:'suspended',currency:'KES'});
  await expect(service.update(SHOP,{pochiBusinessPhone:'+254700000001'})).rejects.toThrow();
 });
 it('reserves a unique receipt index excluding historical records without a key',()=>{
  expect(OrderSchema.indexes()).toContainEqual([{shopId:1,pochiReceiptKey:1},expect.objectContaining({unique:true,name:'shop_pochi_receipt_unique',partialFilterExpression:{pochiReceiptKey:{$type:'string'}}})]);
 });
});
