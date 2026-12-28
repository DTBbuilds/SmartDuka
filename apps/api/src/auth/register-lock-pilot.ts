/** Register lock rollout is explicitly limited to named shops. */
export function registerLockPilotAllowed(shopId:unknown,enabled=process.env.REGISTER_LOCK_ENABLED,allowlist=process.env.REGISTER_LOCK_PILOT_SHOP_IDS):boolean{
 if(enabled!=='true'||typeof shopId!=='string'||!/^[a-f0-9]{24}$/i.test(shopId)||typeof allowlist!=='string')return false;
 const ids=allowlist.split(',').map(id=>id.trim().toLowerCase());
 return ids.length>0&&ids.every(id=>/^[a-f0-9]{24}$/.test(id))&&ids.includes(shopId.toLowerCase());
}
