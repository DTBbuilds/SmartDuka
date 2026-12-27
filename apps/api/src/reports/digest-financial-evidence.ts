import { CURRENCIES } from '../common/currency';
import type { profitabilityFacts } from '../financial/profit-evidence-facts';
import type { CashbookSource } from '../financial/cashbook-facts';

export type FinancialEvidence = {
  currency: string | null;
  grossProfit: number | null;
  costOfGoodsSold: number | null;
  grossMargin: number | null;
  recordedExpenses: number | null;
  eligibleSales: number | null;
  saleRecords: number | null;
  reason: string | null;
  movements: Array<{ source: CashbookSource; status: 'complete' | 'review' | 'unavailable'; totals: Array<{currency:string; amount:number}> }>;
};
type Profit = ReturnType<typeof profitabilityFacts>;
type Movement = {source:CashbookSource;available:boolean;truncated:boolean;totals:Record<string,number>|null};
const known=(c:string)=>Object.prototype.hasOwnProperty.call(CURRENCIES,c);
const major=(minor:number,c:string)=>minor/10**CURRENCIES[c].decimals;

export function digestFinancialEvidence(currency:string|undefined, expectedOrders:number, profit:Profit|null, movements:Movement[]|null):FinancialEvidence {
  const c=currency&&known(currency)?currency:null;
  const result:FinancialEvidence={currency:c,grossProfit:null,costOfGoodsSold:null,grossMargin:null,recordedExpenses:null,eligibleSales:profit?.eligible??null,saleRecords:profit?.saleRecords??null,reason:'Financial evidence unavailable',movements:[]};
  if(profit){
    const expenses=profit.recordedExpenses;
    if(c&&expenses!==null&&Object.keys(expenses).every(k=>k===c))result.recordedExpenses=major(expenses[c]??0,c);
    const groups=profit.cohortGross;
    if(!c)result.reason='Currency requires review';
    else if(profit.saleRecords!==expectedOrders)result.reason='Sales scope does not match financial evidence';
    else if(expectedOrders===0)result.reason='No completed sales';
    else if(!groups||Object.keys(groups).length!==1||!groups[c])result.reason='Sales costs, adjustments or payment evidence incomplete';
    else{
      const g=groups[c];
      result.grossProfit=major(g.gross,c);result.costOfGoodsSold=major(g.cost,c);
      result.grossMargin=g.revenue>0?Math.round(g.gross/g.revenue*10000)/100:null;result.reason=null;
    }
  }
  for(const source of ['pos','repayment','refund','expense'] as const){
    const m=movements?.find(x=>x.source===source);
    const valid=m?.totals!=null&&Object.entries(m.totals).every(([k,v])=>known(k)&&Number.isSafeInteger(v)&&v>=0);
    const status=!m?.available?'unavailable':m.truncated||!valid?'review':'complete';
    result.movements.push({source,status,totals:status==='complete'&&m?.totals?Object.entries(m.totals).map(([currency,v])=>({currency,amount:major(v,currency)})):[]});
  }
  return result;
}
