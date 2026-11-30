const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const acorn = require('acorn');
const root = path.resolve(__dirname, '..');
const { isCashPaymentMethod } = require('../src/services/paymentMethods');
const source = fs.readFileSync(path.join(root, 'src/renderer.js'), 'utf8');
const tree = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
function functions(names, globals) {
  const context = vm.createContext(globals);
  for (const name of names) {
    const node = tree.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name);
    assert.ok(node, name);
    vm.runInContext(source.slice(node.start, node.end), context);
  }
  return context;
}
const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

test('Actual checkout shift update credits Cash Payment to expected cash, not non-cash', () => {
  let shiftUpdate;
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'IfStatement' && source.slice(node.test.start, node.test.end).startsWith('activeCashierShift &&')) {
      if (source.slice(node.start, node.end).includes('const isCash =')) shiftUpdate = node;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(tree.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === 'persistCompletedSale'));
  assert.ok(shiftUpdate);
  const activeCashierShift = { id: 'S1', status: 'Open', startingFloat: 1000, cashSalesTotal: 0,
    nonCashSalesTotal: 0, payInTotal: 0, payOutTotal: 200, expectedCash: 800 };
  const c = vm.createContext({ activeCashierShift, cashShiftRecords: [activeCashierShift], isCashPaymentMethod,
    roundMoney, localTransaction: { method: 'Cash Payment', payment: 3000, items: [{}] }, saleTotal: 2878,
    BUSINESS_DATASET_KEYS: { CASH_SHIFTS: 'shifts' }, saveBusinessDatasetsAtomically: async () => {}, soloPos: {}, console });
  const code = source.slice(shiftUpdate.start, shiftUpdate.end);
  vm.runInContext(code, c);
  assert.equal(activeCashierShift.cashSalesTotal, 2878);
  assert.equal(activeCashierShift.expectedCash, 3678);
  assert.equal(activeCashierShift.nonCashSalesTotal, 0);
  c.localTransaction = { method: 'GCash', payment: 100, items: [{}] }; c.saleTotal = 100;
  vm.runInContext(code, c);
  assert.equal(activeCashierShift.nonCashSalesTotal, 100);
  assert.equal(activeCashierShift.expectedCash, 3678);
  c.localTransaction = { method: 'Cash Payment', payment: 100, items: [{ paymentReceivedToday: false }] };
  vm.runInContext(code, c);
  assert.equal(activeCashierShift.expectedCash, 3678);
});

test('Cash and Cash Payment classify equally without confusing GCash', () => {
  const c = functions(['getExpensePaidCashAmount'], { roundMoney, isCashPaymentMethod });
  for (const paymentMethod of ['Cash', 'Cash Payment', ' CASH PAYMENT ', 'cash  payment']) {
    assert.equal(c.getExpensePaidCashAmount({ paymentMethod, status: 'Paid', amount: 200 }), 200);
    assert.equal(c.getExpensePaidCashAmount({ paymentMethod, status: 'Unpaid', amount: 200 }), 0);
  }
  for (const paymentMethod of ['GCash', 'Bank Transfer', 'Term', 'Cashback']) {
    assert.equal(c.getExpensePaidCashAmount({ paymentMethod, status: 'Paid', amount: 200 }), 0);
  }
});

test('Expense cards show the exact screenshot total including cents', () => {
  const elements = {};
  const today = new Date();
  const c = functions(['getCurrencySymbol', 'formatCurrency', 'formatCurrencyCompact', 'updateExpensesStats'], {
    currentCurrencySymbol: '₱', Date,
    document: { getElementById: id => elements[id] ||= {} },
    parseAppDate: value => new Date(value),
    getDateKey: d => d.toDateString(), getMonthKey: d => `${d.getFullYear()}-${d.getMonth()}`,
    updateVoidedExpensesBadge() {},
  });
  c.updateExpensesStats([75, 750, 1500, 200, 50].map(amount => ({ amount, date: today, category: 'General' })));
  assert.equal(elements['expenses-month-total'].textContent, '₱ 2,575.00');
  assert.equal(elements['expenses-today-total'].textContent, '₱ 2,575.00');
  assert.equal(elements['expenses-entry-count'].textContent, 5);
});

test('Transactions search product names across dates and retains other filters', () => {
  const controls = { 'transactions-search': { value: ' hinges ' }, 'transactions-method-filter': { value: '' },
    'trans-start-date': { value: '' }, 'trans-end-date': { value: '' } };
  const transactionsList = [
    { id: 'TRX-1', customer: 'Ana', cashier: 'Leah', method: 'Cash Payment', date: '2026-11-01', items: [{ name: 'Steel Door Hinges' }] },
    { id: 'TRX-2', customer: 'Ben', method: 'GCash', date: '2026-11-15', items: [{ productName: 'Brass Hinges' }] },
    { id: 'TRX-3', customer: 'Carlo', method: 'Cash Payment', date: '2026-11-15', items: [{ name: 'Cement' }] },
    { id: 'TRX-4', customer: 'Eve', method: 'Cash', date: '2026-11-15' },
  ];
  const c = functions(['getFilteredTransactionsFromControls'], { transactionsList,
    document: { getElementById: id => controls[id] },
    getInvoiceNo: t => t.id.replace('TRX', 'INV'), getTransactionDate: t => new Date(t.date + 'T12:00:00'),
    transactionIndex: { getGroup: (key, value) => transactionsList.filter(t => t[key] === value) },
  });
  const ids = () => Array.from(c.getFilteredTransactionsFromControls(), t => t.id);
  assert.deepEqual(ids(), ['TRX-1', 'TRX-2']);
  controls['trans-start-date'].value = '2026-11-10';
  assert.deepEqual(ids(), ['TRX-2']);
  controls['trans-start-date'].value = '';
  controls['transactions-method-filter'].value = 'Cash Payment';
  assert.deepEqual(ids(), ['TRX-1']);
  controls['transactions-method-filter'].value = '';
  for (const query of ['TRX-1', 'INV-1', 'ana', 'leah']) {
    controls['transactions-search'].value = query;
    assert.deepEqual(ids(), ['TRX-1']);
  }
  controls['transactions-search'].value = 'missing';
  assert.deepEqual(ids(), []);
});

test('Daily items combine sales by product and unit, allocate discounts and exclude other dates and voids', () => {
  const c = functions(['getDateKey', 'isCompletedReportTransaction', 'getReportItemNetSales',
    'getTransactionDeliveryFee', 'getTransactionMerchandiseNet', 'buildDailySoldItems'], {
    roundMoney, getTransactionDate: t => t.date ? new Date(t.date + 'T12:00:00') : null,
  });
  const a = { id: 'hinge', name: 'Door Hinges', qty: 2, price: 75, unit: 'piece' };
  const tx = (date, items, total, extra = {}) => ({ date, items, total, ...extra });
  const result = c.buildDailySoldItems([
    tx('2026-11-16', [a], 150),
    tx('2026-11-16', [{ ...a, qty: 1 }, { id: 'nail', name: 'Nails', qty: 0.25, price: 100, unit: 'kg' }], 100, { deliveryFee: 10 }),
    tx('2026-11-16', [{ ...a, qty: 1, unit: 'box', price: 500 }], 500),
    tx('2026-11-15', [a], 150),
    tx('2026-11-16', [a], 150, { status: 'Voided' }),
    tx('', [a], 150),
  ], '2026-11-16');
  assert.equal(result.transactionCount, 3);
  assert.equal(result.totalSales, 750);
  assert.equal(result.deliveryTotal, 10);
  assert.equal(result.rows.find(r => r.name === 'Door Hinges' && r.unit === 'piece').quantity, 3);
  assert.equal(result.rows.find(r => r.unit === 'kg').quantity, 0.25);
  assert.equal(result.rows.find(r => r.unit === 'kg').amount, 22.5);
  assert.equal(result.rows.reduce((sum, row) => sum + row.amount, 0), 740);
  assert.equal(c.buildDailySoldItems([], '2026-11-16').rows.length, 0);
});
