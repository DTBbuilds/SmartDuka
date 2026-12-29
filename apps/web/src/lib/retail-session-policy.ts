/** Client-side guard only; the server must authenticate every renewal. */
export function canResumeRetailSession(lastActivity:unknown,now:number):boolean{
 const timestamp=typeof lastActivity==='string'&&lastActivity.trim()?Number(lastActivity):lastActivity;
 return typeof timestamp==='number'&&Number.isFinite(timestamp)&&timestamp>0&&timestamp<=now&&now-timestamp<30*60*1000;
}
type Claims={sub?:unknown;shopId?:unknown;role?:unknown;sessionId?:unknown;exp?:unknown};
export function sameRenewedSession(previous:Claims|null,next:Claims|null,now:number):boolean{
 return !!previous&&!!next&&typeof previous.sub==='string'&&previous.sub.length>0&&previous.sub===next.sub&&previous.shopId===next.shopId&&previous.role===next.role&&typeof previous.sessionId==='string'&&previous.sessionId.length>0&&previous.sessionId===next.sessionId&&typeof next.exp==='number'&&Number.isFinite(next.exp)&&next.exp*1000>now;
}

// A transient failure is retryable only while the original credential remains.
// A replacement credential must belong to the same fresh server session.
export function classifySessionRecovery(source:string,current:string|null,previousClaims:Claims|null,currentClaims:Claims|null,now:number):'retry'|'resume'|'stop'{
 if(!current)return 'stop';
 if(current===source)return 'retry';
 return sameRenewedSession(previousClaims,currentClaims,now)?'resume':'stop';
}

/** This signed claim is only a renewal hint; the API still authenticates the cookie and session. */
export function isPersonalSessionClaim(claims:unknown):boolean {
 if(!claims || typeof claims!=='object') return false;
 const c=claims as {role?:unknown;persistentPersonal?:unknown;sessionId?:unknown};
 return (c.role==='admin'||c.role==='super_admin')&&c.persistentPersonal===true&&typeof c.sessionId==='string'&&c.sessionId.length>0;
}
export function canAttemptSessionRecovery(claims:unknown,lastActivity:unknown,now:number):boolean {
 if(isPersonalSessionClaim(claims)) return true;
 if(!claims||typeof claims!=='object'||(claims as {role?:unknown}).role==='super_admin')return false;
 return canResumeRetailSession(lastActivity,now);
}
