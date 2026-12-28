/** Explicit pilot scope: no default shop, wildcard or automatic global enablement. */
export function pochiPilotAllowed(shopId:unknown,enabled:unknown,allowlist:unknown):boolean{
 if(enabled!=='true'||typeof shopId!=='string'||!/^[0-9a-fA-F]{24}$/.test(shopId)||typeof allowlist!=='string')return false;
 const ids=allowlist.split(',').map(v=>v.trim().toLowerCase());
 if(!ids.length||ids.some(v=>!/^[0-9a-f]{24}$/.test(v)))return false;
 return ids.includes(shopId.toLowerCase());
}
