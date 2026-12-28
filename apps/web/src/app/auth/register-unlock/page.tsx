'use client';
import {useEffect,useRef,useState} from 'react';
import {LockKeyhole,LogIn} from 'lucide-react';
import {Button,Input,Card,CardContent,CardHeader,CardTitle} from '@smartduka/ui';
import {DTBAuthCredit} from '@/components/brand/dtb-auth-credit';
import {config} from '@/lib/config';
import {useAuth} from '@/lib/auth-context';
import {getToken,syncWorkspaceRoutingCookie} from '@/lib/secure-session';
import {decodeWorkspaceClaims} from '@/lib/registration-handoff';
import {REGISTER_LOCK_KEY,REGISTER_DRAFT_KEY,readLockRecord,readRegisterDraft,sameRegisterScope,type LockRecord} from '@/lib/register-lock-state';

export default function RegisterUnlockPage(){
 const {setAuthFromTokens}=useAuth();
 const [record,setRecord]=useState<LockRecord|null>(null),[loading,setLoading]=useState(true),[pin,setPin]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const request=useRef(false);
 useEffect(()=>{
  try{setRecord(readLockRecord(sessionStorage.getItem(REGISTER_LOCK_KEY)));}catch{setRecord(null);}
  setLoading(false);
 },[]);
 const signIn=()=>{
  if(request.current)return;
  sessionStorage.removeItem(REGISTER_LOCK_KEY);
  sessionStorage.removeItem(REGISTER_DRAFT_KEY);
  window.location.replace('/login');
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();if(request.current||!record||!/^\d{4,6}$/.test(pin))return;
  if(getToken()){setMessage('Another session is active in this browser. Return to sign-in rather than replacing that session.');return;}
  if(record.expiresAt<=Date.now()){setRecord(null);setMessage('The register lock expired. Sign in again.');return;}
  request.current=true;setBusy(true);setMessage('');
  const attempt=pin;setPin('');
  try{
   const res=await fetch(config.apiUrl+'/auth/register-unlock',{
    method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ticket:record.ticket,shopId:record.scope.shopId,pin:attempt}),
    signal:AbortSignal.timeout(15000),cache:'no-store'
   });
   if(!res.ok){setMessage(res.status===429?'Too many attempts. Use normal sign-in.':'Could not unlock. Check your PIN or sign in again.');return;}
   const data=await res.json();
   const claims=decodeWorkspaceClaims(data.tokens.accessToken);
   if(getToken()||claims.role!=='cashier'||claims.sub!==record.scope.userId||claims.shopId!==record.scope.shopId||typeof claims.sessionId!=='string'||claims.sessionId===record.scope.sessionId||!Number.isFinite(claims.exp)||claims.exp*1000<=Date.now()||data.shop?.id!==record.scope.shopId||data.shop?.status!=='active')throw Error('Session mismatch');
   const draft=readRegisterDraft(sessionStorage.getItem(REGISTER_DRAFT_KEY));
   if(draft&&sameRegisterScope(draft.scope,record.scope)){
    sessionStorage.setItem(REGISTER_DRAFT_KEY,JSON.stringify({...draft,scope:{...draft.scope,sessionId:claims.sessionId}}));
   }else sessionStorage.removeItem(REGISTER_DRAFT_KEY);
   sessionStorage.removeItem(REGISTER_LOCK_KEY);
   setAuthFromTokens(data.tokens,data.user,data.shop);
   syncWorkspaceRoutingCookie(data.tokens.accessToken);
   window.location.replace('/pos');
  }catch{setMessage('Unlock could not be confirmed. Return to sign-in if the connection does not recover.');}
  finally{request.current=false;setBusy(false);}
 };
 return <main className="mx-auto flex min-h-[85dvh] max-w-md flex-col justify-center px-4 py-8">
  <Card><CardHeader className="items-center text-center"><div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary"><LockKeyhole className="h-8 w-8"/></div><CardTitle>Register locked</CardTitle><p className="text-sm text-muted-foreground">SmartDuka · Your retail workspace is protected</p></CardHeader><CardContent>
   {loading?<p role="status">Checking register…</p>:record?<form onSubmit={submit} className="space-y-4">
    <label htmlFor="register-pin" className="block text-sm font-semibold">Cashier PIN</label>
    <Input id="register-pin" className="min-h-14 text-center text-2xl tracking-widest" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,''))} disabled={busy}/>
    <p className="text-xs text-muted-foreground">Enter the PIN of the original cashier. An internet connection is required.</p>
    <Button type="submit" className="min-h-12 w-full" disabled={busy||!/^\d{4,6}$/.test(pin)}>{busy?'Verifying…':'Unlock register'}</Button>
   </form>:<p className="text-sm text-muted-foreground">This lock is unavailable or expired. Sign in to your shop again.</p>}
   {message&&<p className="mt-4 text-sm text-destructive" role="alert">{message}</p>}
   <Button variant="outline" type="button" className="mt-4 min-h-12 w-full gap-2" disabled={busy} onClick={signIn}><LogIn className="h-4 w-4"/>Return to sign-in</Button>
   <p className="mt-2 text-xs text-muted-foreground">Returning to sign-in discards this unfinished draft, not queued offline sales.</p>
  </CardContent></Card><DTBAuthCredit/>
 </main>;
}
