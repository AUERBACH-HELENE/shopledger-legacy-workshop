'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const coupons = require('./lib/coupons');
const config = require('./config');
const invoice = require('./lib/invoice');
const pricing = require('./lib/pricing');
const reports = require('./lib/reports');

// All fixtures are in memory. These tests deliberately do not load lib/store or data/db.json.
function mixedCart() {
  return [
    { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', price: 100, qty: 1 },
    { id: 2, sku: 'TEA', name: 'Tea', hsn: '0902', price: 100, qty: 1 }
  ];
}

function invoiceOrder(items, coupon, totals) {
  return {
    id: 42,
    date: '14/12/2026',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    status: 'completed',
    coupon,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total,
    items
  };
}

test('CURRENT BEHAVIOUR: checkout applies HSN GST after apportioning the coupon discount', () => {
  const totals = pricing.computeTotals(mixedCart(), 'WELCOME');

  assert.equal(totals.subtotal, 200);
  assert.equal(totals.discount, 10);
  assert.equal(totals.taxable, 190);
  assert.equal(totals.lines[0].gstPercent, 5);
  assert.equal(totals.lines[0].tax, 4.75);
  assert.equal(totals.lines[1].gstPercent, 18);
  assert.equal(totals.lines[1].tax, 17.1);
  assert.equal(totals.tax, 21.85);
  assert.equal(totals.cgst, 10.93);
  assert.equal(totals.sgst, 10.92);
  assert.equal(totals.total, 211.85);
});

test('FIXED BEHAVIOUR: invoice matches checkout totals and HSN GST line breakdown', () => {
  const items = mixedCart();
  const checkout = pricing.computeTotals(items, 'WELCOME');
  const figures = invoice.computeInvoiceFigures(invoiceOrder(items, 'WELCOME', checkout));

  assert.deepEqual(
    {
      subtotal: figures.subtotal,
      discount: figures.discount,
      tax: figures.tax,
      total: figures.total,
      gstPercent: figures.rows.map((row) => row.gstPercent),
      lineTax: figures.rows.map((row) => row.lineTax)
    },
    {
      subtotal: checkout.subtotal,
      discount: checkout.discount,
      tax: checkout.tax,
      total: checkout.total,
      gstPercent: checkout.lines.map((line) => line.gstPercent),
      lineTax: checkout.lines.map((line) => line.tax)
    }
  );
});

test('FIXED BEHAVIOUR: invoice uses the checkout SAVE10 cap and post-discount GST', () => {
  const items = [
    { id: 3, sku: 'TEA-BULK', name: 'Bulk tea', hsn: '0902', price: 2000, qty: 1 }
  ];
  const checkout = pricing.computeTotals(items, 'SAVE10');
  const figures = invoice.computeInvoiceFigures(invoiceOrder(items, 'SAVE10', checkout));

  assert.equal(checkout.discount, 150);
  assert.equal(checkout.tax, 333);
  assert.equal(checkout.total, 2183);
  assert.equal(figures.discount, checkout.discount);
  assert.equal(figures.tax, checkout.tax);
  assert.equal(figures.total, checkout.total);
  assert.equal(figures.rows[0].lineTax, checkout.lines[0].tax);
});

test('FIXED BEHAVIOUR: historical invoice keeps its checkout amounts after coupon rules change', () => {
  const items = [
    { id: 3, sku: 'TEA-BULK', name: 'Bulk tea', hsn: '0902', price: 2000, qty: 1 }
  ];
  const checkout = pricing.computeTotals(items, 'SAVE10');
  const order = invoiceOrder(items, 'SAVE10', checkout);
  const originalActive = config.coupons.SAVE10.active;

  config.coupons.SAVE10.active = false;
  try {
    const figures = invoice.computeInvoiceFigures(order);
    const html = invoice.render(order);
    const reconciliation = reports.getGstReconciliation({ orders: [order] });

    assert.equal(figures.subtotal, checkout.subtotal);
    assert.equal(figures.discount, checkout.discount);
    assert.equal(figures.tax, checkout.tax);
    assert.equal(figures.total, checkout.total);
    assert.equal(figures.rows[0].lineTax, checkout.lines[0].tax);
    assert.match(html, /Coupon Discount \(SAVE10\)<\/td><td class="r"[^>]*>-₹150\.00/);
    assert.match(html, /Invoice Total<\/td><td class="r">₹2183\.00/);
    assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
    assert.equal(reconciliation.mismatchCount, 0);
  } finally {
    config.coupons.SAVE10.active = originalActive;
  }
});

test('FIXED BEHAVIOUR: invoice uses shared coupon validation below the checkout minimum', () => {
  const items = [
    { id: 4, sku: 'RICE-SMALL', name: 'Rice', hsn: '1006', price: 100, qty: 1 }
  ];
  const validation = coupons.validate('SAVE10', pricing.subtotal(items));
  const billedTotals = pricing.computeTotals(items, '');
  const figures = invoice.computeInvoiceFigures(invoiceOrder(items, 'SAVE10', billedTotals));

  assert.equal(validation.valid, false);
  assert.equal(figures.discount, 0);
  assert.equal(figures.tax, billedTotals.tax);
  assert.equal(figures.total, billedTotals.total);
});

test('FIXED BEHAVIOUR: printable invoice shows billed totals without a false reconciliation warning', () => {
  const items = mixedCart();
  const checkout = pricing.computeTotals(items, 'WELCOME');
  const html = invoice.render(invoiceOrder(items, 'WELCOME', checkout));

  assert.match(html, /<td class="r">5%<\/td>/);
  assert.match(html, /<td class="r">18%<\/td>/);
  assert.match(html, /₹21\.85/);
  assert.match(html, /₹211\.85/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});
test('RECONCILIATION: invoice still warns when the saved ledger total differs', () => {
  const items = mixedCart();
  const checkout = pricing.computeTotals(items, 'WELCOME');
  const order = invoiceOrder(items, 'WELCOME', checkout);
  order.total += 1;
  const html = invoice.render(order);

  assert.match(html, /Invoice computed total \(₹211\.85\)/);
  assert.match(html, /Order Ledger recorded total \(₹212\.85\)/);
  assert.match(html, /-₹1\.00/);
});
