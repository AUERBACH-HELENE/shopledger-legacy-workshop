'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var orders = require('../lib/orders');
var dates = require('../lib/dates');
var ledger = require('../lib/ledger');

function makeOrdersDb() {
  return {
    orders: [
      { id: 1, date: '15/03/2022' },
      { id: 2, date: '30/01/2022' },
      { id: 3, date: '28/12/2021' }
    ]
  };
}

function orderIds(list) {
  return list.map(function (order) { return order.id; });
}

function makeMeeraDb() {
  return {
    customers: [{
      id: 7,
      name: 'Meera',
      openingBalance: 0,
      totalBilled: 2432.01,
      totalSettled: 1200,
      balance: 1232.01
    }],
    nextSettlementId: 501,
    settlements: []
  };
}

test('FIXED BEHAVIOUR: orders.list sorts mixed calendar dates newest first', function () {
  assert.deepEqual(orderIds(orders.list(makeOrdersDb())), [1, 2, 3]);
});

test('FIXED BEHAVIOUR: from date-picker filter is inclusive and chronological', function () {
  assert.deepEqual(orderIds(orders.list(makeOrdersDb(), { from: '2022-01-30' })), [1, 2]);
});

test('FIXED BEHAVIOUR: to date-picker filter is inclusive and chronological', function () {
  assert.deepEqual(orderIds(orders.list(makeOrdersDb(), { to: '2022-01-30' })), [2, 3]);
});

test('FIXED BEHAVIOUR: date-picker range returns all dates inside the calendar range', function () {
  assert.deepEqual(orderIds(orders.list(makeOrdersDb(), {
    from: '2021-12-28',
    to: '2022-03-15'
  })), [1, 2, 3]);
});

test('CURRENT BEHAVIOUR: dates.normalizeDateKey converts HTML date strings to DD/MM/YYYY', function () {
  assert.equal(dates.normalizeDateKey('2022-03-15'), '15/03/2022');
  assert.equal(dates.normalizeDateKey('30/01/2022'), '30/01/2022');
  assert.equal(dates.normalizeDateKey(''), '');
});

test('CURRENT BEHAVIOUR: numeric settlement amount 500 updates Meera to a balance of 732.01', function () {
  var db = makeMeeraDb();
  var result = ledger.recordSettlement(db, 7, 500, 'upi', 'part payment');

  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
});

test('FIXED BEHAVIOUR: string settlement amount 500 is treated as a number', function () {
  var db = makeMeeraDb();
  var result = ledger.recordSettlement(db, 7, '500', 'upi', 'part payment');

  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
});

test('CURRENT BEHAVIOUR: zero settlement amount is rejected without a ledger entry', function () {
  var db = makeMeeraDb();
  var result = ledger.recordSettlement(db, 7, 0, 'cash', '');

  assert.equal(result.ok, false);
  assert.equal(result.error, 'Settlement amount must be greater than zero');
  assert.equal(db.customers[0].totalSettled, 1200);
  assert.equal(db.settlements.length, 0);
});

test('CURRENT BEHAVIOUR: negative settlement amount is rejected without a ledger entry', function () {
  var db = makeMeeraDb();
  var result = ledger.recordSettlement(db, 7, -500, 'cash', '');

  assert.equal(result.ok, false);
  assert.equal(result.error, 'Settlement amount must be greater than zero');
  assert.equal(db.customers[0].totalSettled, 1200);
  assert.equal(db.settlements.length, 0);
});

test('FIXED BEHAVIOUR: non-numeric settlement string is rejected without changing the ledger', function () {
  var db = makeMeeraDb();
  var result = ledger.recordSettlement(db, 7, 'abc', 'upi', 'invalid');

  assert.equal(result.ok, false);
  assert.equal(result.error, 'Settlement amount must be greater than zero');
  assert.equal(db.customers[0].totalSettled, 1200);
  assert.equal(db.customers[0].balance, 1232.01);
  assert.equal(db.settlements.length, 0);
});
