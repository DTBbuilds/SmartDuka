import { defaultReceiptPaper, retailPrintDocument, retailReceiptMarkup, receiptLogoUrl } from './retail-receipt';
import { generateReceiptText, generateWhatsAppMessage, type ReceiptData } from './receipt-generator';

const sale: ReceiptData = {
  orderNumber: 'STK-2026-DEMO01', shopName: 'Kip Stores', branchName: 'Sydney',
  date: new Date('2026-12-26T03:28:00Z'), currency: 'AUD', subtotal: 2460,
  items: [{ name: 'Very long product name: House Blend Loose Leaf Tea with gift packaging', unitPrice: 1230, quantity: 2, lineTotal: 2460 }],
  tax: 393.60, total: 2853.60, paymentMethod: 'cash', amountTendered: 3000, change: 146.40,
  customerName: 'Private customer', customerPhone: '0400123456', notes: 'Staff only',
  footerMessage: 'Thank you for shopping at our store and supporting local business.',
};

it('prints the full item and footer with the canonical sale amounts and a lookup code', () => {
  const html = retailReceiptMarkup(sale);
  for (const text of [sale.items[0].name, sale.footerMessage, '2,853.60', '146.40', sale.orderNumber, '<svg']) {
    expect(html).toContain(text);
  }
  expect(html).not.toMatch(/Private customer|0400123456|Staff only|Tax Invoice/);
});

it('honours shop settings and limits Code 128 to supported references', () => {
  const html = retailReceiptMarkup({ ...sale, style: {
    footerMessage: 'Come back soon', returnPolicyText: 'Bring your receipt.', showReturnPolicy: true,
    showCashierName: false, barcodeType: 'code128',
  }, cashierName: 'Test cashier' });
  expect(html).toContain('rd-linear');
  expect(html).toContain('Bring your receipt.');
  expect(html).toContain('Come back soon');
  expect(html).not.toContain('Test cashier');
  expect(retailReceiptMarkup({ ...sale, style: { showBarcode: false } })).not.toContain('<svg');
  expect(retailReceiptMarkup({ ...sale, orderNumber: 'N/A' })).not.toContain('<svg');
});

it('escapes user content, rejects unsafe logo URLs, and does not guess tax rates', () => {
  const html = retailPrintDocument({ ...sale, shopName: '</title><script>alert(1)</script>',
    style: { showLogo: true, logoUrl: 'javascript:alert(1)' } }, 'letter');
  expect(html).not.toMatch(/<script>|javascript:/);
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('size:letter');
  expect(retailPrintDocument(sale, '58mm')).toContain('max-width:48mm');
  expect(retailPrintDocument(sale, '80mm')).toContain('max-width:72mm');
  expect(defaultReceiptPaper({ printerType: 'laser' })).toBe('a4');
  expect(receiptLogoUrl('https://user:pass@www.example.test/brand.png')).toBeUndefined();
  expect(generateReceiptText(sale)).not.toContain('Tax (16%)');
  expect(generateReceiptText(sale)).toContain(sale.footerMessage);
  expect(generateWhatsAppMessage({ ...sale, taxInclusive: true })).toContain('Tax included');
});
