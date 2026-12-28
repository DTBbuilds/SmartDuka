import { CURRENCIES } from '../common/currency';
import { invoiceMinor } from '../sales/invoice-repayment-facts';
type Product={stock?:number;cost?:number;branchId?:unknown;branchInventory?:unknown;variants?:unknown[]};
export function catalogCostSnapshot(products:Product[],currency:string|undefined,limited:boolean,separate:boolean){
 const c=currency&&Object.prototype.hasOwnProperty.call(CURRENCIES,currency)?currency:null;
 let valued=0,unknown=0,scopeReview=0,minor=0,overflow=false;
 for(const p of products){
  const branch=p.branchInventory;
  if(separate||p.branchId!=null||(branch!=null&&(typeof branch!=='object'||Array.isArray(branch)||Object.keys(branch).length>0))||!!p.variants?.length){scopeReview++;continue;}
  if(!c||typeof p.stock!=='number'||!Number.isFinite(p.stock)||p.stock<0){unknown++;continue;}
  if(p.stock===0){valued++;continue;}
  if(typeof p.cost!=='number'||!Number.isFinite(p.cost)||p.cost<=0){unknown++;continue;}
  const n=invoiceMinor(p.stock*p.cost,c);
  if(n===null||n<=0){unknown++;continue;}
  if(!Number.isSafeInteger(minor+n)){overflow=true;continue;}
  minor+=n;valued++;
 }
 const complete=!!c&&!limited&&!separate&&!unknown&&!scopeReview&&!overflow;
 return {currency:c,scanned:products.length,valued,unknown,scopeReview,limited,complete,value:complete&&c?minor/10**CURRENCIES[c].decimals:null};
}
type DemandRow={name:string;observedUnits:number|null;saleDays:number|null;stock:number|null;averageDaily:number|null;daysOfStock:number|null;leadTimeRisk:boolean;unit:string;flags:string[]};
export function observedStockSignals(rows:DemandRow[]){
 const eligible=rows.filter(r=>r.stock!==null&&r.averageDaily!==null&&r.observedUnits!==null&&!r.flags.some(f=>['stock_scope','stock_unknown','incomplete_sales','adjusted_sales','short_history'].includes(f)));
 const noSales=eligible.filter(r=>r.stock!>0&&r.observedUnits===0);
 const coverage=eligible.filter(r=>r.daysOfStock!==null&&r.leadTimeRisk).sort((a,b)=>a.daysOfStock!-b.daysOfStock!);
 // Rank within the same unit only; kilograms, litres and pieces cannot be added.
 const groups=new Map<string,DemandRow[]>();
 for(const r of eligible.filter(r=>r.observedUnits!>0)){const g=groups.get(r.unit)??[];g.push(r);groups.set(r.unit,g);}
 const best=[...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).slice(0,4).map(([unit,g])=>({unit,row:g.sort((a,b)=>b.observedUnits!-a.observedUnits!||a.name.localeCompare(b.name))[0]}));
 return {eligible:eligible.length,noSales:noSales.length,coverage, best};
}
