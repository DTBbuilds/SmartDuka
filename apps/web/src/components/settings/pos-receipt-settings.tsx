'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Textarea } from '@smartduka/ui';
import { api } from '@/lib/api-client';
import { printReceipt, type ReceiptData } from '@/lib/receipt-generator';
import { defaultReceiptPaper, receiptLogoUrl, RECEIPT_STYLE_ENDPOINT, RECEIPT_STYLE_UPDATED, type ReceiptStyle } from '@/lib/retail-receipt';
import { RetailReceiptPreview } from '@/components/retail-receipt-preview';

const defaults: ReceiptStyle = {
  paperWidth: 42, printerType: 'thermal', barcodeType: 'qr_code',
  showBarcode: true, showCashierName: true, showItemSku: false, showFooter: true,
  showShopAddress: true, showShopPhone: true, showShopEmail: true, showTaxPin: true,
  footerMessage: 'Thank you for your purchase!',
};

type Props = { shopId: string; name: string; address?: string; phone?: string; email?: string; currency?: string };

export function PosReceiptSettings({ shopId, name, address, phone, email, currency }: Props) {
  const [style, setStyle] = useState<ReceiptStyle>(defaults);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    setReady(false);
    setNotice(undefined);
    void api.get<ReceiptStyle>(RECEIPT_STYLE_ENDPOINT, undefined, { signal: controller.signal, cache: 'no-store' })
      .then(data => { if (!controller.signal.aborted && data) { setStyle({ ...defaults, ...data }); setReady(true); } })
      .catch(() => { if (!controller.signal.aborted) setNotice({ text: 'Receipt settings could not load. Try again.', error: true }); });
    return () => controller.abort();
  }, [shopId, attempt]);

  function patch(values: Partial<ReceiptStyle>) {
    setStyle(prev => ({ ...prev, ...values }));
    setNotice(undefined);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const logo = style.logoUrl?.trim();
    if (logo && !receiptLogoUrl(logo)) {
      setNotice({ text: 'Enter an HTTPS image URL for the logo, or leave it blank.', error: true });
      return;
    }
    setSaving(true);
    setNotice(undefined);
    try {
      // Send only the supported presentation fields, never shop identity,
      // currency, tax, sale amounts or fiscal validation options.
      const fields = {
        paperWidth: style.paperWidth, printerType: style.printerType,
        showLogo: Boolean(logo) && style.showLogo !== false, logoUrl: logo || '',
        customHeader: style.customHeader ?? '',
        showBarcode: style.showBarcode !== false && style.barcodeType !== 'none',
        barcodeType: style.barcodeType === 'code128' || style.barcodeType === 'none' ? style.barcodeType : 'qr_code',
        barcodeContent: 'receipt_number',
        showCashierName: style.showCashierName !== false, showItemSku: style.showItemSku === true,
        showShopAddress: style.showShopAddress !== false, showShopPhone: style.showShopPhone !== false, showShopEmail: style.showShopEmail !== false,
        showFooter: style.showFooter !== false, footerMessage: style.footerMessage ?? '',
        showReturnPolicy: Boolean(style.returnPolicyText?.trim()), returnPolicyText: style.returnPolicyText ?? '',
      };
      const saved = await api.put<ReceiptStyle>(RECEIPT_STYLE_ENDPOINT, fields);
      if (!saved || !saved.paperWidth) throw new Error('Settings were not confirmed');
      setStyle({ ...defaults, ...saved });
      window.dispatchEvent(new Event(RECEIPT_STYLE_UPDATED));
      setNotice({ text: 'Saved. New POS receipts use these settings.' });
    } catch {
      setNotice({ text: 'Could not save the receipt settings. Nothing was confirmed. Try again.', error: true });
    } finally {
      setSaving(false);
    }
  }

  const preview: ReceiptData = {
    orderNumber: 'SAMPLE-2026-01', date: new Date(2026, 11, 26, 14, 28),
    shopName: name, shopAddress: address, shopPhone: phone, shopEmail: email,
    branchName: 'Sample branch', cashierName: 'Sample cashier', currency,
    items: [
      { name: 'House Blend Tea, Large Pack', quantity: 2, unitPrice: 12.50, sku: 'TEA-001' },
      { name: 'Reusable Shopping Bag', quantity: 1, unitPrice: 3, sku: 'BAG-001' },
    ],
    subtotal: 28, tax: 0, total: 28, paymentMethod: 'cash', amountTendered: 30, change: 2, style,
  };
  const paper = defaultReceiptPaper(style);

  return (
    <Card>
      <CardHeader><CardTitle><h2>POS receipts</h2></CardTitle><p className="text-sm text-muted-foreground">Choose what prints on new receipts for this shop. Sale details and totals always stay visible.</p></CardHeader>
      <CardContent>
        {notice && <p className={`mb-4 text-sm ${notice.error ? 'text-destructive' : 'text-muted-foreground'}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
        {!ready ? (notice ? <Button variant="outline" onClick={() => setAttempt(n => n + 1)}>Retry</Button> : <p role="status">Loading receipt settings…</p>) :
          <div className="grid gap-6 xl:grid-cols-[1fr_minmax(240px,360px)]">
            <form onSubmit={save} className="min-w-0">
              <fieldset disabled={saving} className="space-y-4">
                <label className="grid gap-1 text-sm font-medium">Default paper
                  <select className="min-h-11 rounded-md border bg-background px-3" value={paper} onChange={e =>
                    patch(e.target.value === 'a4' ? { printerType: 'laser' } : { printerType: 'thermal', paperWidth: e.target.value === '58mm' ? 32 : 42 })}>
                    <option value="58mm">58 mm thermal</option><option value="80mm">80 mm thermal</option><option value="a4">A4 / PDF</option>
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium">Receipt lookup code
                  <select className="min-h-11 rounded-md border bg-background px-3" value={style.showBarcode === false ? 'none' : style.barcodeType === 'code128' ? 'code128' : style.barcodeType === 'none' ? 'none' : 'qr_code'}
                    onChange={e => patch({ barcodeType: e.target.value as ReceiptStyle['barcodeType'], showBarcode: e.target.value !== 'none' })}>
                    <option value="qr_code">QR code</option><option value="code128">Code 128 barcode</option><option value="none">No scan code</option>
                  </select>
                  <span className="text-xs font-normal text-muted-foreground">Encodes the sale reference for staff lookup, not a payment or tax verification link.</span>
                </label>
                <label className="grid gap-1 text-sm font-medium">Logo image URL
                  <Input type="url" maxLength={2048} value={style.logoUrl ?? ''} placeholder="https://…/logo.png"
                    onChange={e => patch({ logoUrl: e.target.value, showLogo: Boolean(e.target.value.trim()) })} />
                </label>
                <label className="grid gap-1 text-sm font-medium">Header message
                  <Input maxLength={140} value={style.customHeader ?? ''} placeholder="Optional"
                    onChange={e => patch({ customHeader: e.target.value })} />
                </label>
                <label className="grid gap-1 text-sm font-medium">Thank-you message
                  <Textarea maxLength={300} rows={2} value={style.showFooter === false ? '' : style.footerMessage ?? ''} onChange={e => patch({ footerMessage: e.target.value, showFooter: true })} />
                </label>
                <label className="grid gap-1 text-sm font-medium">Returns information
                  <Textarea maxLength={600} rows={3} placeholder="Optional return instructions or a link to your policy"
                    value={style.showReturnPolicy === false ? '' : style.returnPolicyText ?? ''} onChange={e => patch({ returnPolicyText: e.target.value, showReturnPolicy: true })} />
                </label>
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                  {([
                    ['showCashierName', 'Cashier name'], ['showItemSku', 'Item SKUs'], ['showShopAddress', 'Shop address'],
                    ['showShopPhone', 'Shop phone'], ['showShopEmail', 'Shop email'],
                  ] as const).map(([key, label]) => <label key={key} className="inline-flex min-h-9 items-center gap-2"><input type="checkbox" checked={style[key] !== false} onChange={e => patch({ [key]: e.target.checked })} />{label}</label>)}
                </div>
                <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save receipt settings'}</Button>
              </fieldset>
            </form>
            <div className="min-w-0 space-y-3">
              <h3 className="font-semibold">Sample receipt</h3>
              <RetailReceiptPreview receipt={preview} />
              <Button variant="outline" onClick={() => {
                if (!printReceipt(preview, paper)) setNotice({ text: 'Allow pop-ups for SmartDuka to test printing.', error: true });
              }}>Print sample / Save as PDF</Button>
            </div>
          </div>}
      </CardContent>
    </Card>
  );
}
