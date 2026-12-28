import { formatMoney } from './currency';
import { defaultReceiptPaper, retailPrintDocument, type ReceiptPaper, type ReceiptStyle } from './retail-receipt';

export interface ReceiptItem {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal?: number;
  sku?: string;
  barcode?: string;
}

export interface ReceiptData {
  orderNumber: string;
  style?: ReceiptStyle;
  branchName?: string;
  taxInclusive?: boolean;
  paymentReference?: string;
  pochiVerification?: 'merchant_confirmed';
  receiptNumber?: string;
  date: Date;
  items: ReceiptItem[];
  subtotal: number;
  tax: number;
  taxRate?: number;
  discount?: number;
  total: number;
  customerName?: string;
  customerPhone?: string;
  cashierName?: string;
  paymentMethod?: string;
  notes?: string;
  amountTendered?: number;
  change?: number;
  mpesaReceiptNumber?: string;
  shopName?: string;
  shopAddress?: string;
  shopPhone?: string;
  shopEmail?: string;
  shopTaxPin?: string;
  footerMessage?: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyPointsBalance?: number;
  loyaltyDiscount?: number;
  currency?: string;
}

// Standard thermal printer widths
export type ReceiptWidth = 32 | 42 | 48; // 58mm = 32 chars, 80mm = 42-48 chars

export function formatCurrency(value: number, currency?: string): string {
  return formatMoney(value, currency);
}

// Helper functions for receipt formatting
function centerText(text: string, width: number): string {
  if (text.length >= width) return text;
  const padding = Math.floor((width - text.length) / 2);
  return ' '.repeat(padding) + text;
}

function formatLine(label: string, value: string, width: number): string {
  const space = width - label.length - value.length;
  return space > 0 ? label + ' '.repeat(space) + value : `${label}\n${value.padStart(width)}`;
}

function getPaymentMethodLabel(method?: string): string {
  const labels: Record<string, string> = {
    cash: 'Cash',
    mpesa: 'M-Pesa',
    airtel_money: 'Airtel Money',
    pochi_la_biashara: 'Pochi la Biashara',
    card: 'Card',
    qr: 'QR Pay',
    mixed: 'Mixed',
    other: 'Other',
  };
  return labels[method || ''] || method || 'Cash';
}

/**
 * Generate receipt text for thermal printers
 * @param receipt - Receipt data
 * @param width - Character width (32 for 58mm, 42 for 80mm)
 */
export function generateReceiptText(receipt: ReceiptData, width: ReceiptWidth = 32): string {
  const fmt = (v: number) => formatCurrency(v, receipt.currency);
  const lines: string[] = [];
  const shopName = receipt.shopName || 'SmartDuka';
  const divider = '='.repeat(width);
  const thinDivider = '-'.repeat(width);
  
  // Header
  lines.push(divider);
  lines.push(centerText(shopName.toUpperCase(), width));
  if (receipt.shopAddress && receipt.style?.showShopAddress !== false) {
    lines.push(centerText(receipt.shopAddress, width));
  }
  if (receipt.shopPhone && receipt.style?.showShopPhone !== false) {
    lines.push(centerText(`Tel: ${receipt.shopPhone}`, width));
  }
  if (receipt.shopEmail && receipt.style?.showShopEmail !== false) lines.push(centerText(receipt.shopEmail, width));
  if (receipt.shopTaxPin && receipt.style?.showTaxPin !== false) {
    lines.push(centerText(`Tax ID: ${receipt.shopTaxPin}`, width));
  }
  if (receipt.branchName) lines.push(centerText(receipt.branchName, width));
  if (receipt.style?.customHeader) lines.push(receipt.style.customHeader);
  lines.push(divider);
  
  // Receipt info
  if (receipt.receiptNumber) {
    lines.push(`Receipt: ${receipt.receiptNumber}`);
  }
  lines.push(`Order: ${receipt.orderNumber}`);
  lines.push(`Date: ${new Date(receipt.date).toLocaleString("en-KE")}`);
  
  if (receipt.cashierName && receipt.style?.showCashierName !== false) {
    lines.push(`Cashier: ${receipt.cashierName}`);
  }
  
  if (receipt.customerName) {
    lines.push(`Customer: ${receipt.customerName}`);
  }
  
  // Items
  lines.push(thinDivider);
  lines.push("ITEMS");
  lines.push(thinDivider);
  
  receipt.items.forEach((item) => {
    const itemTotal = item.lineTotal ?? item.quantity * item.unitPrice;
    lines.push(item.name);
    if (receipt.style?.showItemSku && item.sku) lines.push(`SKU: ${item.sku}`);
    // Second line: quantity x price = total (indented)
    const qtyPrice = `  ${item.quantity}x ${fmt(item.unitPrice)}`;
    const total = fmt(itemTotal);
    lines.push(formatLine(qtyPrice, total, width));
  });
  
  // Totals
  lines.push(thinDivider);
  lines.push(formatLine('Subtotal:', fmt(receipt.subtotal), width));
  
  if (receipt.discount && receipt.discount > 0) {
    lines.push(formatLine('Discount:', `-${fmt(receipt.discount)}`, width));
  }
  
  lines.push(formatLine(receipt.taxInclusive ? 'Tax included:' : 'Tax:', fmt(receipt.tax), width));
  
  lines.push(divider);
  lines.push(formatLine('TOTAL:', fmt(receipt.total), width));
  lines.push(divider);
  
  // Payment info
  const paymentLabel = getPaymentMethodLabel(receipt.paymentMethod);
  lines.push(formatLine('Payment:', paymentLabel, width));
  
  if(receipt.paymentMethod==='pochi_la_biashara')lines.push(receipt.pochiVerification==='merchant_confirmed'?'Merchant-confirmed receipt':'Confirmation evidence unavailable');
  if (receipt.paymentReference || receipt.mpesaReceiptNumber) {
    lines.push(`Payment ref: ${receipt.paymentReference || receipt.mpesaReceiptNumber}`);
  }
  
  if (receipt.amountTendered && receipt.paymentMethod === 'cash') {
    lines.push(formatLine('Tendered:', fmt(receipt.amountTendered), width));
    lines.push(formatLine('Change:', fmt(receipt.change || 0), width));
  }
  
  // Loyalty Points
  if (receipt.loyaltyPointsEarned || receipt.loyaltyPointsRedeemed) {
    lines.push(thinDivider);
    lines.push(centerText('LOYALTY POINTS', width));
    if (receipt.loyaltyPointsEarned && receipt.loyaltyPointsEarned > 0) {
      lines.push(formatLine('Points Earned:', `+${receipt.loyaltyPointsEarned}`, width));
    }
    if (receipt.loyaltyPointsRedeemed && receipt.loyaltyPointsRedeemed > 0) {
      lines.push(formatLine('Points Redeemed:', `-${receipt.loyaltyPointsRedeemed}`, width));
    }
    if (receipt.loyaltyDiscount && receipt.loyaltyDiscount > 0) {
      lines.push(formatLine('Loyalty Discount:', `-${fmt(receipt.loyaltyDiscount)}`, width));
    }
    if (receipt.loyaltyPointsBalance !== undefined) {
      lines.push(formatLine('Points Balance:', `${receipt.loyaltyPointsBalance}`, width));
    }
  }

  // Notes
  if (receipt.notes) {
    lines.push(thinDivider);
    lines.push("Notes:");
    // Word wrap notes
    const words = receipt.notes.split(' ');
    let line = '';
    for (const word of words) {
      if ((line + ' ' + word).trim().length <= width) {
        line = (line + ' ' + word).trim();
      } else {
        if (line) lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }
  
  // Footer
  lines.push(thinDivider);
  const footer = receipt.style?.showFooter === false ? '' : receipt.style?.footerMessage ?? receipt.footerMessage ?? 'Thank you for your purchase!';
  if (footer) lines.push(centerText(footer, width));
  if (receipt.style?.showReturnPolicy && receipt.style.returnPolicyText) lines.push('Returns:', receipt.style.returnPolicyText);
  lines.push(divider);
  
  return lines.join("\n");
}

/**
 * Generate WhatsApp-formatted receipt message
 */
export function generateWhatsAppMessage(receipt: ReceiptData): string {
  const fmt = (v: number) => formatCurrency(v, receipt.currency);
  const shopName = receipt.shopName || 'SmartDuka';
  let message = `🧾 *${shopName} Receipt*\n\n`;
  
  if (receipt.receiptNumber) {
    message += `📋 Receipt: ${receipt.receiptNumber}\n`;
  }
  message += `🔢 Order: #${receipt.orderNumber}\n`;
  message += `📅 Date: ${new Date(receipt.date).toLocaleString("en-KE")}\n`;
  
  if (receipt.customerName) {
    message += `👤 Customer: ${receipt.customerName}\n`;
  }
  
  message += "\n*━━━ Items ━━━*\n";
  receipt.items.forEach((item) => {
    const itemTotal = item.lineTotal ?? item.quantity * item.unitPrice;
    message += `• ${item.name}\n`;
    message += `  ${item.quantity} × ${fmt(item.unitPrice)} = *${fmt(itemTotal)}*\n`;
  });
  
  message += "\n*━━━ Summary ━━━*\n";
  message += `Subtotal: ${fmt(receipt.subtotal)}\n`;
  
  if (receipt.discount && receipt.discount > 0) {
    message += `Discount: -${fmt(receipt.discount)}\n`;
  }
  
  message += `${receipt.taxInclusive ? 'Tax included' : 'Tax'}: ${fmt(receipt.tax)}\n`;
  message += `\n💰 *TOTAL: ${fmt(receipt.total)}*\n`;
  
  if (receipt.paymentMethod) {
    const paymentLabel = getPaymentMethodLabel(receipt.paymentMethod);
    message += `\n💳 Payment: ${paymentLabel}`;
    if(receipt.paymentMethod==='pochi_la_biashara')message+='\n'+(receipt.pochiVerification==='merchant_confirmed'?'Merchant-confirmed receipt':'Confirmation evidence unavailable');
    if (receipt.paymentReference || receipt.mpesaReceiptNumber) {
      message += `\nPayment ref: ${receipt.paymentReference || receipt.mpesaReceiptNumber}`;
    }
  }
  
  if (receipt.amountTendered && receipt.paymentMethod === 'cash') {
    message += `\n💵 Tendered: ${fmt(receipt.amountTendered)}`;
    message += `\n🔄 Change: ${fmt(receipt.change || 0)}`;
  }

  if (receipt.loyaltyPointsEarned || receipt.loyaltyPointsRedeemed) {
    message += `\n\n*━━━ Loyalty Points ━━━*`;
    if (receipt.loyaltyPointsEarned && receipt.loyaltyPointsEarned > 0) {
      message += `\n⭐ Points Earned: +${receipt.loyaltyPointsEarned}`;
    }
    if (receipt.loyaltyPointsRedeemed && receipt.loyaltyPointsRedeemed > 0) {
      message += `\n🎁 Points Redeemed: -${receipt.loyaltyPointsRedeemed}`;
    }
    if (receipt.loyaltyDiscount && receipt.loyaltyDiscount > 0) {
      message += `\n💎 Loyalty Discount: -${fmt(receipt.loyaltyDiscount)}`;
    }
    if (receipt.loyaltyPointsBalance !== undefined) {
      message += `\n📊 Points Balance: ${receipt.loyaltyPointsBalance}`;
    }
  }
  
  const footer = receipt.style?.showFooter === false ? '' : receipt.style?.footerMessage ?? receipt.footerMessage ?? `Thank you for shopping at ${shopName}!`;
  if (footer) message += `\n\n${footer}`;
  if (receipt.style?.showReturnPolicy && receipt.style.returnPolicyText) message += `\nReturns: ${receipt.style.returnPolicyText}`;
  
  if (receipt.shopPhone && receipt.style?.showShopPhone !== false) {
    message += `\n📞 ${receipt.shopPhone}`;
  }
  
  return message;
}

/**
 * Share receipt via WhatsApp
 */
export function shareViaWhatsApp(receipt: ReceiptData, phoneNumber?: string): void {
  const message = generateWhatsAppMessage(receipt);
  const encodedMessage = encodeURIComponent(message);
  const phone = phoneNumber || receipt.customerPhone || '';
  const whatsappUrl = phone 
    ? `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodedMessage}`
    : `https://wa.me/?text=${encodedMessage}`;
  window.open(whatsappUrl, "_blank");
}

/**
 * Generate email-formatted receipt
 */
export function generateEmailReceipt(receipt: ReceiptData): { subject: string; body: string; html: string } {
  const fmt = (v: number) => formatCurrency(v, receipt.currency);
  const shopName = receipt.shopName || 'SmartDuka';
  const subject = `Receipt #${receipt.orderNumber} from ${shopName}`;
  
  // Plain text body
  const body = generateReceiptText(receipt, 42);
  
  // HTML body
  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    body { font-family: Arial, sans-serif; max-width: 400px; margin: 0 auto; padding: 20px; }
    .header { text-align: center; border-bottom: 2px solid #333; padding-bottom: 15px; margin-bottom: 15px; }
    .shop-name { font-size: 24px; font-weight: bold; color: #1a1a1a; }
    .shop-info { font-size: 12px; color: #666; margin-top: 5px; }
    .receipt-info { font-size: 13px; margin-bottom: 15px; }
    .items { border-top: 1px solid #ddd; border-bottom: 1px solid #ddd; padding: 10px 0; }
    .item { display: flex; justify-content: space-between; padding: 5px 0; }
    .item-name { font-weight: 500; }
    .item-details { font-size: 12px; color: #666; }
    .totals { margin-top: 15px; }
    .total-row { display: flex; justify-content: space-between; padding: 3px 0; }
    .grand-total { font-size: 18px; font-weight: bold; border-top: 2px solid #333; padding-top: 10px; margin-top: 10px; }
    .payment { background: #f5f5f5; padding: 10px; border-radius: 5px; margin-top: 15px; }
    .footer { text-align: center; margin-top: 20px; color: #666; font-size: 12px; }
  </style>
</head>
<body>
  <div class="header">
    <div class="shop-name">${shopName}</div>
    ${receipt.shopAddress ? `<div class="shop-info">${receipt.shopAddress}</div>` : ''}
    ${receipt.shopPhone ? `<div class="shop-info">Tel: ${receipt.shopPhone}</div>` : ''}
    ${receipt.shopTaxPin ? `<div class="shop-info">PIN: ${receipt.shopTaxPin}</div>` : ''}
  </div>
  
  <div class="receipt-info">
    ${receipt.receiptNumber ? `<div><strong>Receipt:</strong> ${receipt.receiptNumber}</div>` : ''}
    <div><strong>Order:</strong> ${receipt.orderNumber}</div>
    <div><strong>Date:</strong> ${new Date(receipt.date).toLocaleString('en-KE')}</div>
    ${receipt.cashierName ? `<div><strong>Cashier:</strong> ${receipt.cashierName}</div>` : ''}
    ${receipt.customerName ? `<div><strong>Customer:</strong> ${receipt.customerName}</div>` : ''}
  </div>
  
  <div class="items">
    ${receipt.items.map(item => `
      <div class="item">
        <div>
          <div class="item-name">${item.name}</div>
          <div class="item-details">${item.quantity} × ${fmt(item.unitPrice)}</div>
        </div>
        <div style="font-weight: 500;">${fmt(item.quantity * item.unitPrice)}</div>
      </div>
    `).join('')}
  </div>
  
  <div class="totals">
    <div class="total-row">
      <span>Subtotal</span>
      <span>${fmt(receipt.subtotal)}</span>
    </div>
    ${receipt.discount ? `
      <div class="total-row">
        <span>Discount</span>
        <span>-${fmt(receipt.discount)}</span>
      </div>
    ` : ''}
    <div class="total-row">
      <span>${receipt.taxInclusive ? 'Tax included' : 'Tax'}</span>
      <span>${fmt(receipt.tax)}</span>
    </div>
    <div class="total-row grand-total">
      <span>TOTAL</span>
      <span>${fmt(receipt.total)}</span>
    </div>
  </div>
  
  <div class="payment">
    <strong>Payment:</strong> ${getPaymentMethodLabel(receipt.paymentMethod)}
    ${receipt.paymentMethod==='pochi_la_biashara'?`<br>${receipt.pochiVerification==='merchant_confirmed'?'Merchant-confirmed receipt':'Confirmation evidence unavailable'}${receipt.paymentReference&&/^[A-Z0-9]{5,40}$/.test(receipt.paymentReference)?`<br>Payment ref: ${receipt.paymentReference}`:''}`:''}
    ${receipt.mpesaReceiptNumber ? `<br>M-Pesa Ref: ${receipt.mpesaReceiptNumber}` : ''}
    ${receipt.amountTendered && receipt.paymentMethod === 'cash' ? `
      <br>Tendered: ${fmt(receipt.amountTendered)}
      <br>Change: ${fmt(receipt.change || 0)}
    ` : ''}
  </div>
  
  <div class="footer">
    <p>${receipt.footerMessage || 'Thank you for your purchase!'}</p>
  </div>
</body>
</html>
  `;
  
  return { subject, body, html };
}

/**
 * Print receipt with proper thermal printer formatting
 */
export function printReceipt(receipt: ReceiptData, paper: ReceiptPaper = defaultReceiptPaper(receipt.style)): boolean {
  const printWindow = window.open("", "_blank", "height=660,width=600");
  if (!printWindow) return false;

  try {
    printWindow.opener = null;
    printWindow.document.open();
    printWindow.document.write(retailPrintDocument(receipt, paper));
    printWindow.document.close();
    const images = Array.from(printWindow.document.images);
    const imageReady = Promise.allSettled(images.map(image => image.decode()));
    void Promise.race([imageReady, new Promise(resolve => setTimeout(resolve, 1500))]).then(() => {
      if (!printWindow.closed) {
        printWindow.focus();
        printWindow.print();
      }
    });
    return true;
  } catch {
    printWindow.close();
    return false;
  }
}

/**
 * Download receipt as text file
 */
export function downloadReceipt(receipt: ReceiptData, width: ReceiptWidth = 42): void {
  const text = generateReceiptText(receipt, width);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `receipt-${receipt.orderNumber}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
