import { addCalendarDays, localYmd, shopDayRangeUtc } from '../common/shop-business-day';
export type Frequency='daily'|'weekly'|'monthly';
export type DuePeriod={frequency:Frequency;periodStart:Date;periodEnd:Date;periodKey:string;scheduledAt:Date};
type Pref={enabled?:boolean;hourLocal?:number;dayOfWeekLocal?:number;dayOfMonthLocal?:number};
const int=(v:number|undefined,fallback:number,min:number,max:number)=>{const n=v??fallback;if(!Number.isInteger(n)||n<min||n>max)throw new RangeError('Invalid report schedule');return n;};
const month=(ymd:string,n:number)=>{const d=new Date(ymd.slice(0,7)+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,10);};
// Resolve a local hour using the actual local day boundaries. Ambiguous hours
// use the first occurrence; missing hours use the next valid local minute.
export function localSendInstant(ymd:string,hour:number,tz:string):Date{
 const {start,end}=shopDayRangeUtc(ymd,tz);
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const target=int(hour,0,0,23)*60;
 const minutes=(ms:number)=>{const p=fmt.formatToParts(new Date(ms));return Number(p.find(x=>x.type==='hour')?.value)*60+Number(p.find(x=>x.type==='minute')?.value);};
 // A 15-minute scan is bounded to a single local day; the minute fallback
 // resolves non-quarter-hour transitions and skipped wall times.
 for(let t=+start;t<+end;t+=15*60000){
  if(minutes(t)>=target){
   for(let m=Math.max(+start,t-14*60000);m<=t;m+=60000)if(minutes(m)>=target)return new Date(m);
  }
 }
 for(let m=Math.max(+start,+end-15*60000);m<+end;m+=60000)if(minutes(m)>=target)return new Date(m);
 throw new RangeError('Local send day unavailable');
}
export function reportPeriod(frequency:Frequency,pref:Pref,tz:string,now:Date,preview=false):DuePeriod{
 const today=localYmd(now,tz),hour=int(pref.hourLocal,frequency==='monthly'?9:20,0,23);
 let send=today,start:string,end:string;
 if(frequency==='daily'){
  if(!preview&&now<localSendInstant(send,hour,tz))send=addCalendarDays(send,-1);
  end=send;start=addCalendarDays(end,-1);
 }else if(frequency==='weekly'){
  const dow=new Date(today+'T00:00:00Z').getUTCDay(),target=int(pref.dayOfWeekLocal,1,0,6);
  // Weekly periods follow the chosen send weekday, covering the preceding
  // seven completed local dates. Preview chooses the latest completed window.
  send=addCalendarDays(today,-((dow-target+7)%7));
  if(!preview&&now<localSendInstant(send,hour,tz))send=addCalendarDays(send,-7);
  end=send;start=addCalendarDays(end,-7);
 }else{
  const day=int(pref.dayOfMonthLocal,1,1,28);
  const on=(m:string)=>m.slice(0,7)+'-'+String(day).padStart(2,'0');
  send=on(today);
  if(!preview&&(send>today||now<localSendInstant(send,hour,tz)))send=on(month(today,-1));
  // A preview before this month's scheduled day still covers the last
  // complete calendar month, never the current partial month.
  end=month(send,0);start=month(end,-1);
 }
 const periodStart=shopDayRangeUtc(start,tz).start,periodEnd=shopDayRangeUtc(end,tz).start;
 if(periodEnd>now||periodEnd<=periodStart)throw new RangeError('Report period not complete');
 return {frequency,periodStart,periodEnd,periodKey:frequency==='daily'?start:frequency==='monthly'?start.slice(0,7):start+'..'+end,scheduledAt:localSendInstant(send,hour,tz)};
}
