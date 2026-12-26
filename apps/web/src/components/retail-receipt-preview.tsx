'use client';

import { useMemo } from 'react';
import type { ReceiptData } from '@/lib/receipt-generator';
import { retailReceiptCss, retailReceiptMarkup, type ReceiptPaper } from '@/lib/retail-receipt';

export function RetailReceiptPreview({ receipt }: { receipt: ReceiptData }) {
  const markup = useMemo(() => retailReceiptMarkup(receipt), [receipt]);
  return (
    <div className="min-w-0 rounded-xl border bg-zinc-100 p-2 sm:p-3">
      <style>{retailReceiptCss}</style>
      <div className="mx-auto max-w-sm overflow-hidden rounded-md border border-zinc-200 shadow-sm"
        // All receipt fields are escaped by retailReceiptMarkup. The only
        // generated SVG is an internal order-reference barcode.
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    </div>
  );
}

export function ReceiptPaperSelect({ paper, onChange }: { paper: ReceiptPaper; onChange: (paper: ReceiptPaper) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs font-medium sm:text-sm">
      Print format
      <select className="min-h-10 max-w-[68%] rounded-md border bg-background px-2" value={paper}
        onChange={event => onChange(event.target.value as ReceiptPaper)}>
        <option value="58mm">58 mm thermal</option>
        <option value="80mm">80 mm thermal</option>
        <option value="a4">A4 / PDF</option>
        <option value="letter">Letter / PDF</option>
      </select>
    </label>
  );
}
