import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PHARMACY_RECEIPT_HEADER,
  buildConfirmedReceipt,
  buildReceiptPdfFileName,
  buildReceiptPrintHtml,
  createReceiptWhatsAppUrl,
  formatReceiptPlainText,
} from './receipt.ts';

describe('mobile POS receipt parity with web receipt', () => {
  const sampleSales = [
    {
      id: 42,
      name: 'Amoxicillin 500mg',
      quantity: 2,
      pricePerUnit: 35,
      totalPrice: 70,
      discount: 0,
      paymentMethod: 'Cash',
      soldBy: 'alick',
      date: '2026-11-30T10:15:00.000Z',
      receiptNumber: 'MQ-ABCDEF12345678',
      saleStatus: 'COMPLETED',
    },
    {
      id: 43,
      name: 'Paracetamol 500mg',
      quantity: 1,
      pricePerUnit: 15,
      totalPrice: 15,
      discount: 5,
      paymentMethod: 'Cash',
      soldBy: 'alick',
      date: '2026-11-30T10:15:00.000Z',
      receiptNumber: 'MQ-ABCDEF12345678',
      saleStatus: 'COMPLETED',
    },
  ];

  test('buildConfirmedReceipt matches web subtotal, discount, total, payments, and customer fields', () => {
    const receipt = buildConfirmedReceipt(sampleSales, {
      receiptNo: 'MQ-FALLBACK',
      date: '2026-11-30T10:15:00.000Z',
      cashierName: 'alick',
      customerName: 'Chanda Banda',
      customerPhone: '+260 97 112 2334',
      customerEmail: 'chanda@example.com',
      paymentMethod: 'Cash',
      payments: [{ method: 'Cash', amount: 85, status: 'CASHIER_CONFIRMED' }],
    });

    assert.equal(receipt.saleId, 42);
    assert.equal(receipt.receiptNo, 'MQ-ABCDEF12345678');
    assert.equal(receipt.cashierName, 'alick');
    assert.equal(receipt.customerName, 'Chanda Banda');
    assert.equal(receipt.customerPhone, '+260 97 112 2334');
    assert.equal(receipt.customerEmail, 'chanda@example.com');
    assert.equal(receipt.subTotal, 90);
    assert.equal(receipt.discount, 5);
    assert.equal(receipt.totalToPay, 85);
    assert.equal(receipt.items.length, 2);
    assert.deepEqual(receipt.items[0], {
      name: 'Amoxicillin 500mg',
      quantity: 2,
      price: 35,
      total: 70,
    });
  });

  test('createReceiptWhatsAppUrl matches web format and strips non-digits from phone', () => {
    const receipt = buildConfirmedReceipt(sampleSales, {
      receiptNo: 'MQ-ABCDEF12345678',
      date: '2026-11-30T10:15:00.000Z',
      cashierName: 'alick',
      customerPhone: '+260 97 112-2334',
      paymentMethod: 'Cash',
    });

    const url = createReceiptWhatsAppUrl(receipt);
    assert.ok(url.startsWith('https://wa.me/260971122334?text='));
    const decoded = decodeURIComponent(url.split('?text=')[1]);
    assert.ok(decoded.includes('MediQuick Pharmacy receipt'));
    assert.ok(decoded.includes('Receipt: MQ-ABCDEF12345678'));
    assert.ok(decoded.includes('Amoxicillin 500mg x2 — K70.00'));
    assert.ok(decoded.includes('Total: K85.00'));
  });

  test('buildReceiptPrintHtml renders 72mm web receipt layout and escapes HTML', () => {
    const receipt = buildConfirmedReceipt(
      [{ ...sampleSales[0], name: 'Vitamin <C> & Zinc' }],
      {
        receiptNo: 'MQ-SAFE01',
        date: '2026-11-30T10:15:00.000Z',
        cashierName: 'alick',
        customerName: 'Walking Customer',
        paymentMethod: 'Cash',
      }
    );

    const html = buildReceiptPrintHtml(receipt);
    assert.ok(html.includes(PHARMACY_RECEIPT_HEADER.name));
    assert.ok(html.includes(PHARMACY_RECEIPT_HEADER.address));
    assert.ok(html.includes(PHARMACY_RECEIPT_HEADER.phone));
    assert.ok(html.includes('Vitamin &lt;C&gt; &amp; Zinc'));
    assert.ok(html.includes('<th>') || html.includes('<th class="col-item">Item</th>'));
    assert.ok(html.includes('Thank you for shopping with us!'));
  });

  test('formatReceiptPlainText includes pharmacy header, itemized lines, totals, and footer', () => {
    const receipt = buildConfirmedReceipt(sampleSales, {
      receiptNo: 'MQ-ABCDEF12345678',
      date: '2026-11-30T10:15:00.000Z',
      cashierName: 'alick',
      paymentMethod: 'Cash',
    });

    const text = formatReceiptPlainText(receipt);
    assert.ok(text.includes('MediQuick Pharmacy'));
    assert.ok(text.includes('Subtotal: K 90.00'));
    assert.ok(text.includes('Discount: K 5.00'));
    assert.ok(text.includes('Total: K 85.00'));
    assert.ok(text.includes('Thank you for shopping with us!'));
  });

  test('buildReceiptPdfFileName generates a filesystem-safe .pdf filename', () => {
    assert.equal(
      buildReceiptPdfFileName('MQ-398Z6WK0SHDU0M'),
      'MediQuick-Receipt-MQ-398Z6WK0SHDU0M.pdf'
    );
    assert.equal(
      buildReceiptPdfFileName('  MQ / 123:456  '),
      'MediQuick-Receipt-MQ-123-456.pdf'
    );
    assert.equal(buildReceiptPdfFileName(''), 'MediQuick-Receipt-Receipt.pdf');
  });
});
