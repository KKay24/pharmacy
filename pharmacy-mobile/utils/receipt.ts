export interface ReceiptLineItem {
  name: string;
  quantity: number;
  price: number;
  total: number;
}

export interface ReceiptPaymentAllocation {
  method: string;
  amount: number;
  status?: string;
}

export interface ConfirmedSaleReceipt {
  saleId: number | null;
  receiptNo: string;
  date: string;
  cashierName: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  items: ReceiptLineItem[];
  subTotal: number;
  discount: number;
  totalToPay: number;
  paymentMethod: string;
  payments: ReceiptPaymentAllocation[];
  saleStatus: string;
}

export interface PharmacyReceiptHeader {
  name: string;
  address: string;
  phone: string;
}

export const PHARMACY_RECEIPT_HEADER: PharmacyReceiptHeader = {
  name: 'MediQuick Pharmacy',
  address: '25147, Nationalist Rd, Lusaka',
  phone: '+260 97 439 2925',
};

interface RawSaleRow {
  id?: number;
  saleId?: number;
  name?: string;
  quantity?: number | string;
  pricePerUnit?: number | string;
  totalPrice?: number | string;
  discount?: number | string;
  paymentMethod?: string;
  payments?: ReceiptPaymentAllocation[];
  soldBy?: string;
  date?: string;
  receiptNumber?: string;
  saleStatus?: string;
}

export interface CheckoutReceiptContext {
  receiptNo: string;
  date: string;
  cashierName: string;
  customerName?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  paymentMethod: string;
  payments?: ReceiptPaymentAllocation[];
}

export function buildConfirmedReceipt(
  confirmedSales: RawSaleRow | RawSaleRow[],
  checkout: CheckoutReceiptContext
): ConfirmedSaleReceipt {
  const rows = (Array.isArray(confirmedSales) ? confirmedSales : [confirmedSales]).filter(
    (row): row is RawSaleRow => Boolean(row)
  );

  const items: ReceiptLineItem[] = rows.map((sale) => {
    const quantity = Number(sale.quantity || 0);
    const total = Number(sale.totalPrice || 0);
    const computedPrice =
      sale.pricePerUnit !== undefined && sale.pricePerUnit !== null
        ? Number(sale.pricePerUnit)
        : quantity > 0
          ? total / quantity
          : 0;
    return {
      name: sale.name || 'Product',
      quantity,
      price: Number.isFinite(computedPrice) ? computedPrice : 0,
      total: Number.isFinite(total) ? total : 0,
    };
  });

  const discount = rows.reduce((sum, sale) => sum + Number(sale.discount || 0), 0);
  const totalToPay = rows.reduce((sum, sale) => sum + Number(sale.totalPrice || 0), 0);
  const subTotal = totalToPay + discount;

  const rawDate = rows[0]?.date || checkout.date;
  const parsedDate = rawDate ? new Date(rawDate) : new Date();
  const formattedDate = Number.isNaN(parsedDate.getTime())
    ? String(rawDate || new Date().toLocaleString())
    : parsedDate.toLocaleString();

  const payments =
    Array.isArray(rows[0]?.payments) && rows[0].payments.length > 0
      ? rows[0].payments
      : Array.isArray(checkout.payments) && checkout.payments.length > 0
        ? checkout.payments
        : [{ method: rows[0]?.paymentMethod || checkout.paymentMethod, amount: totalToPay }];

  return {
    saleId: rows[0]?.saleId ?? rows[0]?.id ?? null,
    receiptNo: rows[0]?.receiptNumber || checkout.receiptNo,
    date: formattedDate,
    cashierName: rows[0]?.soldBy || checkout.cashierName || 'Not recorded',
    customerName: checkout.customerName?.trim() || 'Walking Customer',
    customerPhone: checkout.customerPhone?.trim() || '',
    customerEmail: checkout.customerEmail?.trim() || '',
    items,
    subTotal,
    discount,
    totalToPay,
    paymentMethod: rows[0]?.paymentMethod || checkout.paymentMethod,
    payments,
    saleStatus: rows[0]?.saleStatus || 'COMPLETED',
  };
}

export function formatReceiptMoney(amount: number): string {
  return `K ${Number(amount || 0).toFixed(2)}`;
}

export function buildReceiptPdfFileName(receiptNo?: string | null): string {
  const safeRef = String(receiptNo || 'Receipt')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `MediQuick-Receipt-${safeRef || 'Sale'}.pdf`;
}

export function createReceiptWhatsAppUrl(
  receipt: ConfirmedSaleReceipt,
  phone?: string | null
): string {
  const digits = String(phone ?? receipt.customerPhone ?? '').replace(/\D/g, '');
  const itemLines = receipt.items
    .map(
      (item) =>
        `${item.name} x${item.quantity} — K${Number(item.total).toFixed(2)}`
    )
    .join('\n');
  const paymentLines = (receipt.payments || []).map(
    (payment) => `Paid via ${payment.method}: K${Number(payment.amount || 0).toFixed(2)}`
  );
  const text = [
    `${PHARMACY_RECEIPT_HEADER.name} receipt`,
    `Receipt: ${receipt.receiptNo}`,
    `Date: ${receipt.date}`,
    `Sold by: ${receipt.cashierName}`,
    itemLines,
    ...paymentLines,
    `Total: K${Number(receipt.totalToPay || 0).toFixed(2)}`,
    'This message is a receipt summary. Attach the PDF manually after saving it.',
  ]
    .filter(Boolean)
    .join('\n');

  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function formatReceiptPlainText(
  receipt: ConfirmedSaleReceipt,
  pharmacy: PharmacyReceiptHeader = PHARMACY_RECEIPT_HEADER
): string {
  const lines = [
    pharmacy.name,
    pharmacy.address,
    `Tel: ${pharmacy.phone}`,
    '--------------------------------',
    `Date: ${receipt.date}`,
    `Receipt #: ${receipt.receiptNo || 'N/A'}`,
    `Sold By: ${receipt.cashierName || 'Not recorded'}`,
    receipt.customerName ? `Customer: ${receipt.customerName}` : '',
    receipt.customerPhone ? `Phone: ${receipt.customerPhone}` : '',
    receipt.customerEmail ? `Email: ${receipt.customerEmail}` : '',
    '--------------------------------',
    ...receipt.items.map(
      (item) =>
        `${item.name} | ${item.quantity} x ${Number(item.price || 0).toFixed(2)} = K ${Number(item.total || 0).toFixed(2)}`
    ),
    '--------------------------------',
    `Subtotal: ${formatReceiptMoney(receipt.subTotal)}`,
    `Discount: ${formatReceiptMoney(receipt.discount)}`,
    `Total: ${formatReceiptMoney(receipt.totalToPay)}`,
    '--------------------------------',
    ...(receipt.payments.length > 0
      ? receipt.payments.map(
          (payment) =>
            `Paid via ${payment.method}: ${formatReceiptMoney(payment.amount)}${
              payment.status === 'CASHIER_CONFIRMED' ? ' (cashier-confirmed)' : ''
            }`
        )
      : [
          `Paid via: ${receipt.paymentMethod}`,
          `Payment amount: ${formatReceiptMoney(receipt.totalToPay)}`,
        ]),
    'Thank you for shopping with us!',
  ];

  return lines.filter(Boolean).join('\n');
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates printable thermal receipt HTML matching pharmacy-inventory/src/components/Receipt.js
 * and pharmacy-inventory/src/styles/Receipt.module.css (72mm thermal paper layout).
 */
export function buildReceiptPrintHtml(
  receipt: ConfirmedSaleReceipt,
  pharmacy: PharmacyReceiptHeader = PHARMACY_RECEIPT_HEADER
): string {
  const itemRows = receipt.items
    .map(
      (item) => `
        <tr>
          <td>${escapeHtml(item.name)}</td>
          <td class="num">${escapeHtml(String(item.quantity))}</td>
          <td class="num">${Number(item.price || 0).toFixed(2)}</td>
          <td class="num">${Number(item.total).toFixed(2)}</td>
        </tr>`
    )
    .join('');

  const paymentRows =
    receipt.payments.length > 0
      ? receipt.payments
          .map(
            (payment) =>
              `<p>Paid via ${escapeHtml(payment.method)}: K ${Number(payment.amount || 0).toFixed(2)}${
                payment.status === 'CASHIER_CONFIRMED' ? ' (cashier-confirmed)' : ''
              }</p>`
          )
          .join('')
      : `<p>Paid via: ${escapeHtml(receipt.paymentMethod)}</p>
         <p>Payment amount: K ${Number(receipt.totalToPay || 0).toFixed(2)}</p>`;

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Receipt ${escapeHtml(receipt.receiptNo || 'N/A')}</title>
    <style>
      @page { margin: 6mm; }
      body {
        margin: 0;
        padding: 12px;
        background: #ffffff;
        font-family: 'Courier New', Courier, monospace;
        font-size: 12px;
        color: #111827;
      }
      .receipt {
        width: 100%;
        max-width: 72mm;
        margin: 0 auto;
        box-sizing: border-box;
      }
      .header, .footer { text-align: center; }
      .header h3 { margin: 0 0 4px; font-size: 15px; }
      .header p, .footer p { margin: 2px 0; }
      .divider {
        border-bottom: 1px dashed #111827;
        margin: 8px 0;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      th {
        text-align: left;
        border-bottom: 1px solid #111827;
        padding: 4px 2px;
        font-size: 11px;
      }
      td {
        padding: 4px 2px;
        vertical-align: top;
        word-wrap: break-word;
        font-size: 11px;
      }
      th.num, td.num { text-align: right; }
      .col-item { width: 44%; }
      .col-qty { width: 12%; }
      .col-price { width: 22%; }
      .col-total { width: 22%; }
      .row {
        display: flex;
        justify-content: space-between;
        margin: 3px 0;
      }
      .bold { font-weight: 700; font-size: 13px; }
      .footer { margin-top: 10px; font-size: 10px; }
    </style>
  </head>
  <body>
    <div class="receipt">
      <div class="header">
        <h3>${escapeHtml(pharmacy.name)}</h3>
        <p>${escapeHtml(pharmacy.address)}</p>
        <p>Tel: ${escapeHtml(pharmacy.phone)}</p>
        <div class="divider"></div>
        <p>Date: ${escapeHtml(receipt.date)}</p>
        <p>Receipt #: ${escapeHtml(receipt.receiptNo || 'N/A')}</p>
        <p>Sold By: ${escapeHtml(receipt.cashierName || 'Not recorded')}</p>
        ${receipt.customerName ? `<p>Customer: ${escapeHtml(receipt.customerName)}</p>` : ''}
        ${receipt.customerPhone ? `<p>Phone: ${escapeHtml(receipt.customerPhone)}</p>` : ''}
        ${receipt.customerEmail ? `<p>Email: ${escapeHtml(receipt.customerEmail)}</p>` : ''}
      </div>
      <table>
        <thead>
          <tr>
            <th class="col-item">Item</th>
            <th class="col-qty num">Qty</th>
            <th class="col-price num">Price</th>
            <th class="col-total num">Total</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>
      <div class="divider"></div>
      <div class="row"><span>Subtotal:</span><span>K ${Number(receipt.subTotal || 0).toFixed(2)}</span></div>
      <div class="row"><span>Discount:</span><span>K ${Number(receipt.discount || 0).toFixed(2)}</span></div>
      <div class="row bold"><span>Total:</span><span>K ${Number(receipt.totalToPay || 0).toFixed(2)}</span></div>
      <div class="divider"></div>
      <div class="footer">
        ${paymentRows}
        <p>Thank you for shopping with us!</p>
      </div>
    </div>
  </body>
</html>`;
}
