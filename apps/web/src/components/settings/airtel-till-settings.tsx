'use client';

import { useEffect, useState } from 'react';
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from '@smartduka/ui';
import { config } from '@/lib/config';

export function AirtelTillSettings({ shopId, token }: { shopId: string; token: string }) {
  const [till, setTill] = useState('');
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const endpoint = `${config.apiUrl}/shop-settings/${encodeURIComponent(shopId)}`;

  useEffect(() => {
    const abort = new AbortController();
    setReady(false);
    setTill('');
    setMessage('');
    fetch(endpoint, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]) })
      .then(async (response) => {
        if (!response.ok) throw new Error('Settings unavailable');
        const data = await response.json();
        if (abort.signal.aborted) return;
        setTill(typeof data.airtelMoneyTill === 'string' ? data.airtelMoneyTill : '');
        setReady(true);
      }).catch(() => {
        if (!abort.signal.aborted) setMessage('Could not load shop settings. Check your connection and try again.');
      });
    return () => abort.abort();
  }, [endpoint, token, retry]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = till.trim();
    if (!ready || saving || !/^(?:[0-9]{5,12})?$/.test(value)) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ airtelMoneyTill: value }),
      });
      const data = await response.json();
      if (!response.ok || data.airtelMoneyTill !== value) throw new Error('Till not saved');
      setTill(value);
      setMessage(value ? 'Shop Till saved. Return to POS and select Refresh payment options.' : 'Manual Airtel payments disabled.');
    } catch {
      setMessage('Could not save the Airtel Till. Check the connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle>Airtel Money Till</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-3">
          <label htmlFor="shop-airtel-till" className="block text-sm font-medium">Shop-owned Airtel Till number</label>
          <Input id="shop-airtel-till" inputMode="numeric" value={till} maxLength={12}
            onChange={(event) => setTill(event.target.value)}
            disabled={!ready || saving} />
          <p className="text-sm text-muted-foreground">Use only an Airtel Till your shop controls. Cashiers must confirm receipts in the shop’s account. Leave blank to disable.</p>
          {till.trim() && !/^[0-9]{5,12}$/.test(till.trim()) && <p role="alert" className="text-sm text-destructive">Enter 5 to 12 digits.</p>}
          <Button type="submit" disabled={!ready || saving || !/^(?:[0-9]{5,12})?$/.test(till.trim())}>{saving ? 'Saving Till…' : 'Save Till'}</Button>
          <p role="status" className="text-sm">{message || (!ready ? 'Loading Airtel settings…' : '')}</p>
          {!ready && message && <Button type="button" variant="outline" onClick={() => setRetry(n => n + 1)}>Retry</Button>}
        </form>
      </CardContent>
    </Card>
  );
}
