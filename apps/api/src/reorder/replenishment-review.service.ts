import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model,Types } from 'mongoose';
import { Shop,ShopDocument } from '../shops/schemas/shop.schema';
import { Product,ProductDocument } from '../inventory/schemas/product.schema';
import { Purchase,PurchaseDocument } from '../purchases/purchase.schema';
import { Supplier,SupplierDocument } from '../suppliers/supplier.schema';
import { Branch,BranchDocument } from '../branches/branch.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { sharedStockReview,PendingEvidence } from './replenishment-facts';
const LIMIT=2000;
const validId=(x:unknown)=>/^[a-f0-9]{24}$/i.test(String(x??''));
@Injectable()
export class ReplenishmentReviewService{
 private readonly logger=new Logger(ReplenishmentReviewService.name);
 constructor(
  @InjectModel(Shop.name) private readonly shops:Model<ShopDocument>,
  @InjectModel(Product.name) private readonly products:Model<ProductDocument>,
  @InjectModel(Purchase.name) private readonly purchases:Model<PurchaseDocument>,
  @InjectModel(Supplier.name) private readonly suppliers:Model<SupplierDocument>,
  @InjectModel(Branch.name) private readonly branches:Model<BranchDocument>,
 ){}
 async read(shopId:string,forPlanning=false){
  const tenant=requireShopObjectId(shopId);
  const shop=await this.shops.findOne({_id:tenant}).select('status').lean().exec();
  if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
  const [products,separate]=await Promise.all([
   this.products.find({shopId:tenant,status:'active',deletedAt:null,isService:{$ne:true}}).select('name stock lowStockThreshold reorderPoint reorderQuantity leadTimeDays unitOfMeasure branchId branchInventory variants preferredSupplierId isService').sort({_id:1}).limit(LIMIT+1).lean().exec(),
   this.branches.exists({shopId:tenant,status:'active',inventoryType:{$ne:'shared'}}).exec(),
  ]);
  const reviewed=products.slice(0,LIMIT),ids=reviewed.map(p=>p._id);
  const supplierIds=[...new Set(reviewed.map(p=>p.preferredSupplierId).filter(validId).map(String))].map(id=>new Types.ObjectId(id));
  const suppliers=await this.suppliers.find({shopId:tenant,_id:{$in:supplierIds},status:'active'}).select('name').lean().exec();
  const names=new Map(suppliers.map(s=>[String(s._id),s.name]));
  let pending:Map<string,PendingEvidence>|null=null;
  try{
   const purchases=await this.purchases.find({shopId:tenant,status:'pending','items.productId':{$in:[...ids,...ids.map(String)]}}).select('items.productId branchId receivingClaimId').limit(LIMIT+1).lean().exec();
   if(purchases.length<=LIMIT){
    pending=new Map();
    for(const po of purchases){
     for(const id of new Set((po.items??[]).map(i=>String(i.productId)))){
      const current=pending.get(id)??{count:0,receiving:false,otherScope:false};
      current.count++;current.receiving ||= !!po.receivingClaimId;current.otherScope ||= po.branchId!=null;pending.set(id,current);
     }
    }
   }
  }catch{this.logger.warn('Pending purchase evidence unavailable');}
  const rows=reviewed.flatMap(p=>{
   const row=sharedStockReview(p,!!separate,pending?(pending.get(String(p._id))??{count:0,receiving:false,otherScope:false}):null,names.get(String(p.preferredSupplierId))??null,forPlanning);
   return row?[row]:[];
  });
  const priority:Record<string,number>={out_of_stock:0,reorder_point:1,low_stock:2,review:3,healthy:4};
  rows.sort((a,b)=>priority[a.state]-priority[b.state]||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {scope:'shared-review',asOf:new Date().toISOString(),catalogScanned:reviewed.length,catalogLimited:products.length>LIMIT,resultsLimited:rows.length>200,pendingAvailable:pending!==null,hasSeparateBranches:!!separate,rows:forPlanning?rows:rows.slice(0,200)};
 }
}
