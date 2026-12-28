import {pochiPilotAllowed} from './pochi-pilot';
const shop='507f1f77bcf86cd799439011',other='507f1f77bcf86cd799439012';
describe('controlled Pochi pilot scope',()=>{
 it('requires explicit enablement AND a named tenant',()=>{
  expect(pochiPilotAllowed(shop,'true',shop)).toBe(true);
  expect(pochiPilotAllowed(other,'true',shop)).toBe(false);
  expect(pochiPilotAllowed(shop,'false',shop)).toBe(false);
  for(const value of [undefined,'','*',shop+',*',shop+',',shop+',bad'])expect(pochiPilotAllowed(shop,'true',value)).toBe(false);
  expect(pochiPilotAllowed(undefined,'true',shop)).toBe(false);
 });
 it('supports a small explicit list of valid tenant ids',()=>expect(pochiPilotAllowed(other.toUpperCase(),'true',shop+', '+other)).toBe(true));
});
