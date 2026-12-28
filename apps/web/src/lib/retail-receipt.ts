import bwipjs from 'bwip-js/browser';
import { formatMoney } from './currency';
import type { ReceiptData } from './receipt-generator';

export type ReceiptPaper = '58mm' | '80mm' | 'a4' | 'letter';
export type ReceiptStyle = {
  paperWidth?: 32 | 42 | 48;
  printerType?: 'thermal' | 'dot_matrix' | 'inkjet' | 'laser';
  showLogo?: boolean;
  logoUrl?: string;
  customHeader?: string;
  showCashierName?: boolean;
  showItemSku?: boolean;
  showBarcode?: boolean;
  barcodeType?: 'none' | 'qr_code' | 'code128';
  showFooter?: boolean;
  footerMessage?: string;
  showReturnPolicy?: boolean;
  returnPolicyText?: string;
  showShopAddress?: boolean;
  showShopPhone?: boolean;
  showShopEmail?: boolean;
  showTaxPin?: boolean;
};

export const RECEIPT_STYLE_ENDPOINT = '/receipt-settings';
export const RECEIPT_STYLE_UPDATED = 'smartduka:receipt-style-updated';

export function defaultReceiptPaper(style?: ReceiptStyle): ReceiptPaper {
  if (style?.printerType === 'laser' || style?.printerType === 'inkjet') return 'a4';
  return style?.paperWidth === 32 ? '58mm' : '80mm';
}

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g,
  (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export function receiptLogoUrl(value?: string): string | undefined {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048) return url.href;
  } catch { /* no valid logo */ }
  return undefined;
}

const block = (value?: string) => value ? `<p class="rd-copy">${escape(value)}</p>` : '';
const row = (label: string, value: string, cls = '') =>
  `<div class="rd-row ${cls}"><span>${escape(label)}</span><b>${escape(value)}</b></div>`;

function codeMarkup(ref: string, style?: ReceiptStyle): string {
  if (style?.showBarcode === false || style?.barcodeType === 'none' ||
      !/^[A-Za-z0-9-]{3,64}$/.test(ref) || /^(N-A|unknown)$/i.test(ref)) return '';
  const linear = style?.barcodeType === 'code128';
  // On 58mm rolls, long Code 128 symbols would shrink below a readable
  // module width. Use the same lookup reference in a QR for longer IDs.
  const useLinear = linear && ref.length <= 15;
  try {
    const svg = bwipjs.toSVG({
      bcid: useLinear ? 'code128' : 'qrcode',
      text: ref,
      scale: 3,
      ...(useLinear ? { height: 10, paddingwidth: 10 } : { eclevel: 'M', padding: 4 }),
    });
    return `<div class="rd-code ${useLinear ? 'rd-linear' : ''}">${svg}<p>Receipt lookup · ${escape(ref)}</p></div>`;
  } catch { return ''; } // The human-readable receipt number always remains available.
}

export function retailReceiptMarkup(receipt: ReceiptData): string {
  const style = receipt.style;
  const paperLogo = style?.showLogo ? receiptLogoUrl(style.logoUrl) : undefined;
  const ref = receipt.orderNumber;
  const fmt = (n: number) => formatMoney(n, receipt.currency);
  const date = new Date(receipt.date);
  const when = Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date);
  const method = ({
    cash: 'Cash', mpesa: 'M-Pesa', airtel_money: 'Airtel Money', pochi_la_biashara:'Pochi la Biashara', card: 'Card',
    qr: 'QR payment', mixed: 'Mixed payment', send_money: 'Send Money',
  } as Record<string, string>)[receipt.paymentMethod ?? ''] || receipt.paymentMethod || 'Not recorded';
  const footer = style?.showFooter === false ? '' :
    style?.footerMessage ?? receipt.footerMessage ?? 'Thank you for your purchase!';
  return `<article class="rd-sheet" aria-label="Sales receipt">
    <header class="rd-header">
      ${paperLogo ? `<img class="rd-logo" src="${escape(paperLogo)}" alt="" referrerpolicy="no-referrer" />` : ''}
      <p class="rd-kicker">Sales receipt</p>
      <h2>${escape(receipt.shopName || 'SmartDuka')}</h2>
      ${block(receipt.branchName)}
      ${block(style?.showShopAddress !== false ? receipt.shopAddress : undefined)}
      ${block(style?.showShopPhone !== false ? receipt.shopPhone : undefined)}
      ${block(style?.showShopEmail !== false ? receipt.shopEmail : undefined)}
      ${block(style?.showTaxPin !== false && receipt.shopTaxPin ? `Tax ID: ${receipt.shopTaxPin}` : undefined)}
      ${block(style?.customHeader)}
    </header>
    <section class="rd-meta">
      ${receipt.receiptNumber && receipt.receiptNumber !== ref ? row('Receipt', receipt.receiptNumber) : ''}
      ${row('Sale reference', ref)}
      ${when ? row('Date', when) : ''}
      ${receipt.cashierName && style?.showCashierName !== false ? row('Served by', receipt.cashierName) : ''}
    </section>
    <section class="rd-items">
      ${row('Item', 'Amount', 'rd-label')}
      ${receipt.items.map(item => `<div class="rd-item">
        <strong>${escape(item.name)}</strong>
        ${row(`${item.quantity} × ${fmt(item.unitPrice)}`, fmt(item.lineTotal ?? item.quantity * item.unitPrice))}
        ${style?.showItemSku && item.sku ? block(`SKU: ${item.sku}`) : ''}
      </div>`).join('')}
    </section>
    <section class="rd-totals">
      ${row('Subtotal', fmt(receipt.subtotal))}
      ${receipt.discount && receipt.discount > 0 ? row('Discount', `−${fmt(receipt.discount)}`) : ''}
      ${row(receipt.taxInclusive ? 'Tax included' : 'Tax', fmt(receipt.tax))}
      ${row('Total', fmt(receipt.total), 'rd-total')}
    </section>
    <section class="rd-payment">
      ${row('Payment method', method)}
      ${receipt.paymentMethod==='pochi_la_biashara'?row('Evidence',receipt.pochiVerification==='merchant_confirmed'?'Merchant-confirmed':'Confirmation unavailable'):''}
      ${receipt.paymentReference || receipt.mpesaReceiptNumber ? row('Payment ref.', (receipt.paymentReference || receipt.mpesaReceiptNumber)!) : ''}
      ${receipt.amountTendered !== undefined && receipt.paymentMethod === 'cash' ? row('Cash received', fmt(receipt.amountTendered)) : ''}
      ${receipt.change !== undefined && receipt.paymentMethod === 'cash' ? row('Change', fmt(receipt.change)) : ''}
      ${receipt.loyaltyPointsEarned ? row('Points earned', String(receipt.loyaltyPointsEarned)) : ''}
      ${receipt.loyaltyPointsRedeemed ? row('Points redeemed', String(receipt.loyaltyPointsRedeemed)) : ''}
    </section>
    <footer class="rd-footer">
      ${codeMarkup(ref, style)}
      ${block(footer)}
      ${style?.showReturnPolicy && receipt.style?.returnPolicyText ? `<b>Returns</b>${block(receipt.style.returnPolicyText)}` : ''}
    </footer>
  </article>`;
}

export const retailReceiptCss = `
.rd-sheet { box-sizing:border-box; background:#fff; color:#141414; font:400 13px/1.42 system-ui,sans-serif; padding:17px; min-width:0; overflow-wrap:anywhere; }
.rd-sheet p,.rd-sheet h2 {margin:0;}
.rd-sheet .rd-header,.rd-sheet .rd-footer {text-align:center;}
.rd-sheet .rd-header h2 {font-size:1.55em; line-height:1.18; font-weight:800; margin:4px 0 6px;}
.rd-sheet .rd-kicker,.rd-sheet .rd-label {text-transform:uppercase; font-size:.83em; letter-spacing:.09em; font-weight:700;}
.rd-sheet .rd-logo {display:block; max-width:66%; height:auto; max-height:50px; object-fit:contain; margin:0 auto 7px; filter:grayscale(1);}
.rd-sheet section,.rd-sheet footer {border-top:1px solid #a3a3a3; margin-top:9px; padding-top:7px;}
.rd-sheet .rd-copy {white-space:pre-wrap; margin:2px 0;}
.rd-sheet .rd-row {display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; align-items:baseline; margin:2px 0;}
.rd-sheet .rd-row b {text-align:right; font-variant-numeric:tabular-nums; font-weight:650; max-width:100%;}
.rd-sheet .rd-meta .rd-row,.rd-sheet .rd-payment .rd-row {grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);}
.rd-sheet .rd-item {margin:6px 0; break-inside:avoid;}
.rd-sheet .rd-item > strong {display:block;}
.rd-sheet .rd-total {font-size:1.26em; font-weight:800; border-top:1px solid; margin-top:6px; padding-top:4px;}
.rd-sheet .rd-total b {font-weight:800;}
.rd-sheet .rd-code {margin:0 auto 7px; break-inside:avoid; font-size:.81em;}
.rd-sheet .rd-code svg {display:block; width:25mm; max-width:100%; height:auto; margin:0 auto;}
.rd-sheet .rd-linear svg {width:100%; max-width:65mm; margin:2px auto 5px;}
.rd-sheet .rd-totals,.rd-sheet .rd-payment {break-inside:avoid;}
`;

export function retailPrintDocument(receipt: ReceiptData, paper: ReceiptPaper): string {
  // The printer driver sets continuous roll length. CSS sizes content to
  // the printable area; "58mm auto" is not a valid @page size.
  const page = { '58mm': 'auto', '80mm': 'auto', a4: 'A4', letter: 'letter' }[paper];
  const roll = paper === '58mm' || paper === '80mm';
  const width = paper === '58mm' ? '48mm' : paper === '80mm' ? '72mm' : '145mm';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Receipt ${escape(receipt.orderNumber)}</title><style>
    @page {size:${page};margin:${roll ? '0' : '14mm'};}
    html,body {margin:0;background:#fff;}
    ${retailReceiptCss}
    .rd-sheet {width:100%;max-width:${width};margin:${roll ? '0' : '0 auto'};padding:${roll ? '2mm 1mm' : '4mm 5mm'};font-size:${roll ? '10pt' : '11pt'};}
    @media screen {body {padding:12px;background:#eee;} .rd-sheet{margin:auto;}}
    </style></head><body>${retailReceiptMarkup(receipt)}</body></html>`;
}
