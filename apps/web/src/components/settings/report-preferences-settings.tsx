'use client';

import { useEffect, useRef, useState } from 'react';
import { config } from '@/lib/config';
import { useAuth } from '@/lib/auth-context';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Button,
  Input,
  Label,
} from '@smartduka/ui';
import { FileText, Save, Pause, Play, Mail, Loader2, ExternalLink } from 'lucide-react';
import { useToast } from '@/lib/use-toast';

/**
 * EMAIL-REPORTS-CORE1 (Phase C) — REPORT PREFERENCES UI.
 *
 * Consent-respecting: every frequency is OFF by default; enabling is an
 * explicit admin action. Unsubscribe (all optional reports) is separate
 * from transactional email. Preview shows exactly what would be delivered
 * without sending anything.
 */

interface FrequencyPref {
  enabled: boolean;
  hourLocal: number;
  dayOfWeekLocal: number;
  dayOfMonthLocal: number;
}

interface ReportPreferences {
  timezone: string;
  daily: FrequencyPref;
  weekly: FrequencyPref;
  monthly: FrequencyPref;
  recipientUserIds: string[];
  paused: boolean;
  ownerActionsEnabled?: boolean;
  unsubscribedAt?: string | null;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function ReportPreferencesSettings() {
  const { token, user } = useAuth();
  const [timezoneDraft,setTimezoneDraft]=useState('');
  const [loadError,setLoadError]=useState(false);
  const sessionRef=useRef(token);sessionRef.current=token;
  const { toast } = useToast();
  const [prefs, setPrefs] = useState<ReportPreferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewFrequency, setPreviewFrequency] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [actionPreview,setActionPreview]=useState<{actions:{id:string;priority:string;text:string;path:string}[];sources:Record<string,string>}|null>(null);
  const [actionLoading,setActionLoading]=useState(false);
  const [actionError,setActionError]=useState(false);
  const actionRequest=useRef<AbortController|null>(null);
  useEffect(()=>{setActionPreview(null);setActionError(false);setActionLoading(false);return()=>{actionRequest.current?.abort();};},[token]);
  const loadActions=async()=>{
    actionRequest.current?.abort();const request=new AbortController();actionRequest.current=request;
    setActionLoading(true);setActionError(false);setActionPreview(null);
    try{const res=await fetch(config.apiUrl+'/reports/owner-actions/preview',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:request.signal});if(!res.ok)throw new Error();const x=await res.json();if(x?.scope!=='owner-email-actions'||!Array.isArray(x.actions)||!x.sources||typeof x.sources!=='object'||!x.actions.every((a:any)=>typeof a.id==='string'&&typeof a.text==='string'&&['high','review'].includes(a.priority)))throw new Error();if(!request.signal.aborted)setActionPreview(x);}
    catch{if(!request.signal.aborted)setActionError(true);}finally{if(!request.signal.aborted)setActionLoading(false);}
  };

  useEffect(() => {
    const request=new AbortController();setPrefs(null);setPreviewHtml(null);setLoadError(false);
    const load = async () => {
      if (!token) return;
      try {
        const res = await fetch(`${config.apiUrl}/reports/preferences`, {
          headers: { Authorization: `Bearer ${token}` },signal:request.signal,cache:'no-store',
        });
        if(!res.ok)throw Error();const data=await res.json();if(!request.signal.aborted){setPrefs(data);setTimezoneDraft(data.timezone);}
      } catch {
        if(!request.signal.aborted)setLoadError(true);
      }
    };
    load();return()=>request.abort();
  }, [token]);

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await fetch(`${config.apiUrl}/reports/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data=await res.json();if(sessionRef.current!==token)return;setPrefs(data);setTimezoneDraft(data.timezone);
        toast({ type: 'success', title: 'Saved', message: 'Report preferences updated.' });
      } else {
        const errText = await res.text();
        let msg = '';
        try { msg = errText ? JSON.parse(errText)?.message : ''; } catch { msg = ''; }
        throw new Error(msg || 'Failed to save preferences');
      }
    } catch (e: any) {
      toast({ type: 'error', title: 'Save failed', message: e?.message });
    } finally {
      setSaving(false);
    }
  };

  const loadPreview = async () => {
    setPreviewLoading(true);
    setPreviewHtml(null);
    try {
      const res = await fetch(
        `${config.apiUrl}/reports/preview?frequency=${previewFrequency}&format=html`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (res.ok) {
        const data = await res.json();
        if(sessionRef.current===token)setPreviewHtml(data.html);
      } else {
        throw new Error('Preview failed');
      }
    } catch (e: any) {
      toast({ type: 'error', title: 'Preview failed', message: e?.message });
    } finally {
      setPreviewLoading(false);
    }
  };

  if (!prefs) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          {loadError?'Report preferences unavailable. Reload to retry.':'Loading report preferences…'}
        </CardContent>
      </Card>
    );
  }

  const freqRow = (
    key: 'daily' | 'weekly' | 'monthly',
    title: string,
    description: string,
    extra?: React.ReactNode,
  ) => (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border">
      <div className="min-w-0">
        <Label className="text-sm font-semibold">{title}</Label>
        <p className="text-xs text-muted-foreground mt-1">{description}</p>
        {extra && <div className="mt-2 flex items-center gap-2">{extra}</div>}
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <label className="text-xs text-muted-foreground">Send at</label>
        <select
          value={prefs[key].hourLocal}
          onChange={(e) => save({ [key]: { ...prefs[key], hourLocal: Number(e.target.value) } })}
          disabled={saving || !prefs[key].enabled}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
          aria-label={`${title} send hour (shop-local time)`}
        >
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
          ))}
        </select>
        <input
          type="checkbox"
          checked={prefs[key].enabled}
          onChange={(e) => save({ [key]: { ...prefs[key], enabled: e.target.checked } })}
          disabled={saving}
          className="h-5 w-5 rounded border-gray-300 cursor-pointer"
          aria-label={`Enable ${title}`}
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4 text-primary" />
            Business report emails
          </CardTitle>
          <CardDescription>
            Optional digests of your billed sales, collected payments, outstanding balances, tax and stock
            — sent to verified shop admins. Off by default; enabling is your choice. Security and payment
            emails are not affected by these settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {prefs.unsubscribedAt ? (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-200">
              Optional reports are unsubscribed. Resume explicitly to restore your selected schedules. <Button size="sm" variant="outline" onClick={()=>save({paused:false})} disabled={saving}>Resume reports</Button>
            </div>
          ) : null}
          {prefs.paused && !prefs.unsubscribedAt ? (
            <div className="flex items-center justify-between p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-200">
              <span>Reports are paused.</span>
              <Button size="sm" variant="outline" onClick={() => save({ paused: false })} disabled={saving}>
                <Play className="h-3 w-3 mr-1" /> Resume
              </Button>
            </div>
          ) : null}

          {freqRow('daily', 'Daily digest', 'Yesterday\u2019s business, delivered in your shop\u2019s local time.')}
          <div className="rounded-lg border border-border p-4 space-y-3">
            <label className="flex gap-3 items-start text-sm font-medium"><input type="checkbox" checked={prefs.ownerActionsEnabled===true} disabled={saving||!prefs.daily.enabled||user?.role!=='admin'} onChange={e=>save({ownerActionsEnabled:e.target.checked})}/><span>Include current owner actions in daily email<span className="block text-xs font-normal text-muted-foreground mt-1">Optional stock, expiry, write-off, customer balance and purchase review reminders. Requires daily digest and platform rollout. No extra emails are sent.</span></span></label>
            <Button variant="outline" size="sm" disabled={actionLoading||user?.role!=='admin'} onClick={loadActions}>{actionLoading?'Checking…':'Preview owner actions (no email)'}</Button>
            {actionError&&<p role="alert" className="text-sm text-muted-foreground">Action evidence unavailable. Try again.</p>}
            {actionPreview&&<div className="space-y-2 text-sm"><p className="font-semibold">Current action preview</p>{actionPreview.actions.length===0?<p className="text-muted-foreground">No matching actions returned.</p>:<ul className="space-y-2">{actionPreview.actions.map(a=><li className="rounded-md border border-border p-2" key={a.id}><span className="font-semibold">{a.priority==='high'?'Priority review: ':'Review: '}</span>{a.text}</li>)}</ul>}<p className="text-xs text-muted-foreground">Source coverage: {Object.entries(actionPreview.sources).map(([k,v])=>k+' — '+v).join('; ')}. Unavailable evidence is not zero.</p></div>}
          </div>
          {freqRow('weekly', 'Weekly digest', 'The last complete week, delivered on your chosen day.', (
            <select
              value={prefs.weekly.dayOfWeekLocal}
              onChange={(e) => save({ weekly: { ...prefs.weekly, dayOfWeekLocal: Number(e.target.value) } })}
              disabled={saving || !prefs.weekly.enabled}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-50"
              aria-label="Weekly send day (shop-local)"
            >
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          ))}
          {freqRow('monthly', 'Monthly digest', 'The last complete month, delivered on your chosen day.', (
            <select
              value={prefs.monthly.dayOfMonthLocal}
              onChange={(e) => save({ monthly: { ...prefs.monthly, dayOfMonthLocal: Number(e.target.value) } })}
              disabled={saving || !prefs.monthly.enabled}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-50"
              aria-label="Monthly send day (shop-local)"
            >
              {Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </select>
          ))}

          <div className="flex items-center justify-between p-4 rounded-lg border">
            <div>
              <Label className="text-sm font-semibold">Shop-local timezone</Label>
              <p className="text-xs text-muted-foreground mt-1">
                Day boundaries and send times follow this zone (IANA name).
              </p>
            </div>
            <Input
              value={timezoneDraft}
              onChange={(e) => setTimezoneDraft(e.target.value)}
              onBlur={() => {if(timezoneDraft.trim()!==prefs.timezone)save({timezone:timezoneDraft.trim()});}}
              disabled={saving}
              className="w-44"
              aria-label="Shop timezone (IANA)"
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <select
              value={previewFrequency}
              onChange={(e) => setPreviewFrequency(e.target.value as any)}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              aria-label="Preview frequency"
            >
              <option value="daily">Preview daily</option>
              <option value="weekly">Preview weekly</option>
              <option value="monthly">Preview monthly</option>
            </select>
            <Button variant="outline" size="sm" onClick={loadPreview} disabled={previewLoading}>
              {previewLoading ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Mail className="h-3 w-3 mr-1" />}
              Preview (no send)
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => save({ paused: true })}
              disabled={saving || prefs.paused}
            >
              <Pause className="h-3 w-3 mr-1" /> Pause all
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-red-600 hover:text-red-700"
              onClick={() => {
                if (window.confirm('Unsubscribe from ALL optional business reports? Security and payment emails are unaffected.')) {
                  setSaving(true);
                  fetch(config.apiUrl+'/reports/preferences/unsubscribe',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({reason:'owner request (settings UI)'})})
                    .then(async r=>{if(!r.ok)throw Error();const p=await fetch(config.apiUrl+'/reports/preferences',{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!p.ok)throw Error();const data=await p.json();if(sessionRef.current===token){setPrefs(data);toast({type:'info',title:'Unsubscribed',message:'Optional reports unsubscribed.'});}})
                    .catch(()=>toast({type:'error',title:'Unable to confirm unsubscribe',message:'Reload preferences and try again.'})).finally(()=>setSaving(false));
                }
              }}
              disabled={saving}
            >
              Unsubscribe from reports
            </Button>
          </div>
        </CardContent>
      </Card>

      {previewHtml ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Preview — {previewFrequency} digest (nothing was sent)</CardTitle>
            <CardDescription>
              Preview of the latest completed reporting period using the scheduled report builder. Live records may change before delivery.{' '}
              <button type="button" className="text-primary hover:underline inline-flex items-center" onClick={async()=>{
                try{const r=await fetch(config.apiUrl+'/reports/preview?frequency='+previewFrequency+'&format=pdf',{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!r.ok||!r.headers.get('content-type')?.includes('application/pdf'))throw Error();const b=await r.blob();if(sessionRef.current!==token)return;const url=URL.createObjectURL(b);const a=document.createElement('a');a.href=url;a.download='smartduka-preview.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{toast({type:'error',title:'PDF preview failed',message:'Try again.'});}
              }}>Download PDF preview <ExternalLink className="h-3 w-3 ml-1"/></button>
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0 overflow-hidden rounded-b-lg">
            <iframe
              title="Report email preview"
              srcDoc={previewHtml}
              className="w-full h-[520px] border-0 bg-white"
              sandbox=""
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
