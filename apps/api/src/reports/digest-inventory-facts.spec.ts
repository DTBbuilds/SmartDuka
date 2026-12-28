import {catalogCostSnapshot,observedStockSignals} from './digest-inventory-facts';
describe('inventory digest evidence',()=>{
 it('values complete shared stock only, excluding zero-stock cost uncertainty',()=>{
  expect(catalogCostSnapshot([{stock:3,cost:10},{stock:0,cost:0}],'KES',false,false)).toMatchObject({value:30,complete:true,valued:2});
 });
 it('withholds total for unknown costs, separate branches, variants, and truncated catalogue',()=>{
  expect(catalogCostSnapshot([{stock:1,cost:0}],'KES',false,false).value).toBeNull();
  expect(catalogCostSnapshot([{stock:1,cost:10}],'KES',false,true).value).toBeNull();
  expect(catalogCostSnapshot([{stock:1,cost:10,variants:[{}]}],'KES',false,false).value).toBeNull();
  expect(catalogCostSnapshot([{stock:1,cost:10}],'KES',true,false).value).toBeNull();
 });
 it('does not turn short or uncertain history into zero demand or combine unlike units',()=>{
  const base={name:'Sugar',observedUnits:0,saleDays:0,stock:10,averageDaily:0,daysOfStock:null,leadTimeRisk:false,unit:'kg',flags:[]};
  const s=observedStockSignals([base,{...base,name:'New',flags:['short_history']},{...base,name:'Unknown',observedUnits:null},{...base,name:'Rice',observedUnits:20,averageDaily:1,daysOfStock:2,leadTimeRisk:true},{...base,name:'Soap',unit:'piece',observedUnits:90,averageDaily:3}]);
  expect(s.noSales).toBe(1);expect(s.coverage).toHaveLength(1);expect(s.best.map(x=>x.unit)).toEqual(['kg','piece']);
 });
});
