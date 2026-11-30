const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const acorn = require(path.join(root, 'node_modules/acorn'));
const source = fs.readFileSync(process.env.POS_TEST_RENDERER_SOURCE || path.join(root, 'src/renderer.js'), 'utf8');
const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  for (const [key, value] of Object.entries(node)) {
    if (['start', 'end'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(n => walk(n, fn));
    else if (value && typeof value === 'object') walk(value, fn);
  }
}
function func(name) { return ast.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name); }
function fnSource(name) { const n = func(name); assert.ok(n, name); return source.slice(n.start, n.end); }
function submit(name, object) {
  let callback;
  walk(func(name), n => {
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression'
      && n.callee.object.name === object && n.callee.property.name === 'addEventListener'
      && n.arguments[0]?.value === 'submit') callback = n.arguments[1];
  });
  assert.ok(callback, name + ' ' + object);
  return source.slice(callback.start, callback.end);
}
const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const clone = value => JSON.parse(JSON.stringify(value));
const keys = { CUSTOMERS: 'customers', EXPENSES: 'expenses', REPORT_MOVEMENTS: 'movements',
  RECEIVABLE_META: 'arMeta', DRAWER_EVENTS: 'drawer', CASH_SHIFTS: 'shifts' };
const helpers = ['normalizeExpenseRecord', 'getExpensePaidCashAmount', 'planExpenseCashAdjustment',
  'findAccountsReceivableCustomer', 'getAccountsReceivablePaymentEntries', 'planAccountsReceivablePaymentChange',
  'planAccountsReceivableCashAdjustment', 'normalizeReportMovement'];
function context(extra = {}) {
  const notices = [], commits = [], values = {};
  const c = vm.createContext({ Date, Math, Number, console: { error() {}, warn() {} },
    ...require('../src/services/paymentMethods'),
    document: { getElementById: id => ({ value: values[id], focus() {} }) },
    roundMoney, formatCurrency: String, parseAppDate: s => new Date(s),
    formatDateInputValue: d => d.toISOString().slice(0, 10),
    normalizeLookup: s => String(s || '').trim().toLowerCase(), cloneJsonValue: clone,
    currentUser: { id: 'admin', username: 'admin', fullname: 'Admin', role: 'admin' },
    BUSINESS_DATASET_KEYS: keys, REPORT_MOVEMENT_TYPES: { RECEIVABLE: 'AR' },
    showNotice: (message, type) => notices.push({ message, type }),
    beginDataWorkflow: () => () => {}, runSerializedInventoryWorkflow: async fn => fn(),
    assertBusinessDatasetsWritable() {}, dbReady: true,
    db: { isAuthenticated: () => true, updateTransaction: async () => {} },
    commitBusinessWorkflow: async plan => { commits.push(clone(plan)); },
    saveBusinessDatasetsAtomically: async datasets => { commits.push(clone({ datasets })); },
    readAccountsReceivableOverrides: () => clone(c.overrides),
    writeAccountsReceivableOverrides: value => { c.overrides = clone(value); }, overrides: {},
    expensesList: [], customerRecords: [], transactionsList: [], reportMovementRecords: [],
    activeCashierShift: null, cashShiftRecords: [], cashDrawerEvents: [], cashDrawerEventRecords: [],
    soloPos: {}, getInvoiceNo: tx => tx.invoiceNo || tx.id,
    renderAccountsReceivableTable() {}, closeArCollectionModal() {},
    closeArEditModal() { c.closed = true; },
    renderExpensesTable() {}, updateExpensesStats() {}, updateVoidedExpensesBadge() {},
    closeExpenseModal() { c.closed = true; }, confirm: () => true,
    ...extra,
  });
  c.notices = notices; c.commits = commits; c.values = values;
  c.soloPos.planDrawerFloatEvent = (type, amount, reason, authorizedBy, notes, metadata) => {
    const event = { id: 'E-' + c.cashDrawerEvents.length, type, amount, reason, authorizedBy, notes,
      shiftId: c.activeCashierShift?.id, ...metadata };
    const events = [event, ...c.cashDrawerEvents];
    const shift = clone(c.activeCashierShift);
    const field = type === 'Pay In' ? 'payInTotal' : 'payOutTotal';
    shift[field] = roundMoney(Number(shift[field] || 0) + amount);
    shift.expectedCash = roundMoney(shift.startingFloat + (shift.cashSalesTotal || 0) + (shift.payInTotal || 0) - (shift.payOutTotal || 0));
    return { event, events, shifts: [shift], nextActiveShift: shift,
      datasets: [[keys.DRAWER_EVENTS, events], [keys.CASH_SHIFTS, [shift]]] };
  };
  c.soloPos.applyDrawerFloatPlan = plan => {
    c.cashDrawerEvents = plan.events; c.cashShiftRecords = plan.shifts; c.activeCashierShift = plan.nextActiveShift;
    c.cashDrawerEventRecords = plan.events;
  };
  c.soloPos.recordDrawerFloatEvent = async (...args) => {
    const plan = c.soloPos.planDrawerFloatEvent(...args); c.soloPos.applyDrawerFloatPlan(plan); return plan.event;
  };
  c.addReportMovement = movement => c.reportMovementRecords.push(movement);
  vm.runInContext(helpers.filter(func).map(fnSource).join('\n'), c);
  return c;
}
const tests = [];
function test(name, run) { tests.push({ name, run }); }
function expenseContext() {
  const c = context({ form: { querySelector: () => ({ disabled: false }) }, expenseSaveInProgress: false,
    currentExpenseCategories: ['Utilities'], activeCashierShift: { id: 'S1', status: 'Open', startingFloat: 500, expectedCash: 500 } });
  Object.assign(c.values, { 'expense-edit-id': '', 'expense-modal-date': '2026-01-01', 'expense-modal-amount': '100',
    'expense-modal-category': 'Utilities', 'expense-modal-payment': 'Cash', 'expense-modal-description': 'Power',
    'expense-modal-reference': 'REF', 'expense-modal-notes': '', 'expense-modal-status': 'Unpaid' });
  c.save = vm.runInContext('(' + submit('setupExpensesEvents', 'form') + ')', c);
  vm.runInContext(fnSource('deleteExpense'), c);
  return c;
}
test('Unpaid cash expense never pays out cash', async () => {
  const c = expenseContext(); await c.save({ preventDefault() {} });
  assert.equal(c.expensesList[0].status, 'Unpaid'); assert.equal(c.cashDrawerEvents.length, 0);
});
test('Paid expense edit and void produce linked cash adjustments atomically', async () => {
  const c = expenseContext(); c.values['expense-modal-status'] = 'Paid';
  await c.save({ preventDefault() {} });
  assert.equal(c.cashDrawerEvents.length, 1); assert.equal(c.cashDrawerEvents[0].amount, 100);
  assert.ok(c.commits[0].datasets.some(([key]) => key === keys.DRAWER_EVENTS));
  c.values['expense-edit-id'] = c.expensesList[0].id; c.values['expense-modal-amount'] = '60';
  await c.save({ preventDefault() {} });
  assert.equal(c.cashDrawerEvents[0].type, 'Pay In'); assert.equal(c.cashDrawerEvents[0].amount, 40);
  await c.deleteExpense(c.expensesList[0].id);
  assert.equal(c.expensesList[0].status, 'Voided'); assert.equal(c.cashDrawerEvents[0].amount, 60);
  assert.equal(c.cashDrawerEvents[0].expenseId, c.expensesList[0].id);
  assert.equal(c.activeCashierShift.expectedCash, 500);
});
test('Cash Payment expense add, repeat save, edit and void keep the drawer in balance', async () => {
  const c = expenseContext();
  c.values['expense-modal-payment'] = 'Cash Payment'; c.values['expense-modal-status'] = 'Paid';
  await c.save({ preventDefault() {} });
  assert.equal(c.activeCashierShift.payOutTotal, 100);
  c.values['expense-edit-id'] = c.expensesList[0].id;
  await c.save({ preventDefault() {} });
  assert.equal(c.cashDrawerEvents.length, 1);
  c.values['expense-modal-amount'] = '150';
  await c.save({ preventDefault() {} });
  assert.equal(c.activeCashierShift.payOutTotal, 150);
  await c.deleteExpense(c.expensesList[0].id);
  assert.equal(c.activeCashierShift.expectedCash, 500);
});
test('Explicitly saving a previously missed Cash Payment expense deducts it only once', async () => {
  const c = expenseContext();
  c.expensesList = [{ id: 'OLD-CASH', amount: 200, paymentMethod: 'Cash Payment', status: 'Paid', description: 'Power' }];
  Object.assign(c.values, { 'expense-edit-id': 'OLD-CASH', 'expense-modal-amount': '200',
    'expense-modal-payment': 'Cash Payment', 'expense-modal-status': 'Paid' });
  await c.save({ preventDefault() {} });
  assert.equal(c.activeCashierShift.payOutTotal, 200);
  assert.equal(c.activeCashierShift.expectedCash, 300);
  await c.save({ preventDefault() {} });
  assert.equal(c.cashDrawerEvents.length, 1);
});
test('Voiding a previously missed Cash Payment expense never creates a phantom refund', async () => {
  const c = expenseContext();
  c.expensesList = [{ id: 'OLD-CASH', amount: 200, paymentMethod: 'Cash Payment', status: 'Paid', description: 'Power' }];
  await c.deleteExpense('OLD-CASH');
  assert.equal(c.cashDrawerEvents.length, 0);
  assert.equal(c.activeCashierShift.expectedCash, 500);
});
test('Rejected expense batch preserves expense and drawer state and draft', async () => {
  const c = expenseContext(); c.values['expense-modal-status'] = 'Paid';
  c.commitBusinessWorkflow = async () => { throw new Error('Rejected batch'); };
  c.saveBusinessDatasetsAtomically = async () => { throw new Error('Rejected batch'); };
  await c.save({ preventDefault() {} });
  assert.equal(c.expensesList.length, 0); assert.equal(c.cashDrawerEvents.length, 0); assert.equal(c.closed, undefined);
  assert.equal(c.notices.some(n => n.type === 'success'), false);
});
test('Voiding a linked expense after shift close reverses its original drawer payout', async () => {
  const c = expenseContext(); c.values['expense-modal-status'] = 'Paid';
  await c.save({ preventDefault() {} });
  c.cashDrawerEventRecords = c.cashDrawerEvents;
  c.cashShiftRecords[0].status = 'Closed'; c.activeCashierShift = null;
  await c.deleteExpense(c.expensesList[0].id);
  assert.equal(c.expensesList[0].status, 'Voided');
  assert.equal(c.cashDrawerEvents[0].type, 'Pay In'); assert.equal(c.cashDrawerEvents[0].amount, 100);
  assert.equal(c.cashDrawerEvents[0].shiftId, 'S1'); assert.equal(c.cashShiftRecords[0].expectedCash, 500);
  assert.equal(c.activeCashierShift, null);
});
function arContext() {
  const c = context();
  c.transactionsList = [{ id: 'QA-AR', _pbId: 'aaaaaaaaaaaaaaa', total: 100, payment: 40,
    paymentStatus: 'Unpaid', customer: 'Alpha', method: 'Cash', items: [] }];
  c.customerRecords = [{ id: 'a', name: 'Alpha', currentBalance: 60 }, { id: 'b', name: 'Bravo', currentBalance: 0 }];
  Object.assign(c.values, { 'ar-edit-tx-id': 'QA-AR', 'ar-edit-customer': 'Bravo', 'ar-edit-due-date': '2026-11-01',
    'ar-edit-method': 'GCash', 'ar-edit-notes': 'Corrected', 'ar-edit-payment': '65' });
  c.editForm = { querySelector: () => ({ disabled: false }) };
  return c;
}
test('Rejected AR Edit batch preserves invoice, balances and visible draft', async () => {
  const c = arContext(); const before = clone([c.transactionsList, c.customerRecords]);
  c.commitBusinessWorkflow = async () => { throw Error('Rejected batch'); };
  c.db.updateTransaction = async () => { throw Error('Rejected invoice'); };
  const edit = vm.runInContext('(' + submit('setupAccountsReceivableEvents', 'editForm') + ')', c);
  await edit({ preventDefault() {} });
  assert.deepEqual(clone([c.transactionsList, c.customerRecords]), before);
  assert.equal(c.closed, undefined); assert.equal(c.notices.some(n => n.type === 'success'), false);
});
test('AR collection commits invoice, customer and method ledger together', async () => {
  const c = arContext(); vm.runInContext(fnSource('collectAccountsReceivablePayment') + '\n' + fnSource('buildReportPaymentRows'), c);
  await c.collectAccountsReceivablePayment('QA-AR', 25, 'GCash', 'Transfer');
  assert.equal(c.transactionsList[0].payment, 65); assert.equal(c.customerRecords[0].currentBalance, 35);
  assert.equal(c.reportMovementRecords[0].method, 'GCash');
  assert.equal(c.commits.length, 1); assert.equal(c.commits[0].requests[0].method, 'PATCH');
  const rows = c.buildReportPaymentRows(c.transactionsList);
  assert.equal(rows.find(row => row.method === 'Cash').sales, 40);
  assert.equal(rows.find(row => row.method === 'GCash').sales, 25);
  assert.equal(rows.find(row => row.method === 'Charged to Accounts Receivable').sales, 35);
});
test('Rejected AR collection batch preserves all local financial state', async () => {
  const c = arContext(); const before = clone([c.transactionsList, c.customerRecords]);
  c.commitBusinessWorkflow = async () => { throw Error('Rejected batch'); };
  c.db.updateTransaction = async () => { throw Error('Rejected invoice'); };
  vm.runInContext(fnSource('collectAccountsReceivablePayment'), c);
  await assert.rejects(c.collectAccountsReceivablePayment('QA-AR', 25, 'GCash', 'Transfer'), /Rejected/);
  assert.deepEqual(clone([c.transactionsList, c.customerRecords]), before); assert.equal(c.reportMovementRecords.length, 0);
});
test('AR customer lookup honors stable item customer IDs and ignores deleted profiles', () => {
  const c = arContext();
  c.customerRecords = [{ id: 'deleted', name: 'Old Name', deletedAt: '2026-01-01', currentBalance: 0 },
    { id: 'a', name: 'Renamed Customer', previousNames: ['Earlier Name'], currentBalance: 60 }];
  const found = c.findAccountsReceivableCustomer(c.customerRecords, { customer: 'Old Name', items: [{ customerId: 'a' }] });
  assert.equal(found?.id, 'a');
  assert.equal(c.findAccountsReceivableCustomer(c.customerRecords, { customer: 'Earlier Name' })?.id, 'a');
});
test('AR Edit persists reassigned stable customer ID and preserves checkout tender snapshot', async () => {
  const c = arContext();
  c.transactionsList[0].items = [{ name: 'Test Item', customerId: 'a', initialPayment: 40, initialMethod: 'Cash' }];
  const edit = vm.runInContext('(' + submit('setupAccountsReceivableEvents', 'editForm') + ')', c);
  await edit({ preventDefault() {} });
  assert.equal(c.transactionsList[0].items[0].customerId, 'b');
  assert.equal(c.transactionsList[0].items[0].initialMethod, 'Cash');
  assert.equal(c.transactionsList[0].method, 'GCash');
  assert.equal(c.transactionsList[0].items[0].initialPayment, 40);
  assert.equal(c.commits[0].requests[0].body.items[0].customerId, 'b');
  assert.equal(c.customerRecords[0].currentBalance, 0); assert.equal(c.customerRecords[1].currentBalance, 35);
});
test('AR payment correction reverses actual methods and associated cash without reclassifying collections', async () => {
  const c = arContext(); c.activeCashierShift = { id: 'S1', status: 'Open', startingFloat: 500, expectedCash: 500 };
  vm.runInContext(fnSource('collectAccountsReceivablePayment') + '\n' + fnSource('buildReportPaymentRows'), c);
  await c.collectAccountsReceivablePayment('QA-AR', 25, 'GCash', 'Transfer');
  await c.collectAccountsReceivablePayment('QA-AR', 10, 'Cash', 'Cash');
  c.values['ar-edit-customer'] = 'Alpha'; c.values['ar-edit-method'] = 'Cash'; c.values['ar-edit-payment'] = '50';
  const edit = vm.runInContext('(' + submit('setupAccountsReceivableEvents', 'editForm') + ')', c);
  await edit({ preventDefault() {} });
  const rows = c.buildReportPaymentRows(c.transactionsList);
  assert.equal(rows.find(row => row.method === 'Cash').sales, 40);
  assert.equal(rows.find(row => row.method === 'GCash').sales, 10);
  assert.equal(c.activeCashierShift.expectedCash, 500);
  assert.equal(c.cashDrawerEvents[0].type, 'Pay Out'); assert.equal(c.cashDrawerEvents[0].amount, 10);
});
test('Cash AR collection links drawer movement for later sale void', async () => {
  const c = arContext(); c.activeCashierShift = { id: 'S1', status: 'Open', startingFloat: 500, expectedCash: 500 };
  vm.runInContext(fnSource('collectAccountsReceivablePayment'), c);
  await c.collectAccountsReceivablePayment('QA-AR', 25, 'Cash', 'Cash payment');
  assert.equal(c.cashDrawerEvents[0].transactionId, 'QA-AR'); assert.equal(c.cashDrawerEvents[0].source, 'AR Collection');
  assert.equal(c.cashDrawerEvents[0].invoiceNo, 'QA-AR');
  assert.ok(c.commits[0].datasets.some(([key]) => key === keys.DRAWER_EVENTS));
});
test('Category reports apply canonical line discounts and proportionate order discounts', () => {
  const tx = { id: 'T1', total: 135, deliveryFee: 0, items: [
    { category: 'Tools', price: 100, qty: 1, lineDiscountTotal: 50 },
    { category: 'Paint', price: 100, qty: 1, lineDiscountTotal: 0 }] };
  const c = context({ resolveTransactionItemCategory: item => item.category });
  vm.runInContext(['filterTransactionsByCategory', 'getReportItemNetSales', 'getTransactionDeliveryFee',
    'getTransactionMerchandiseNet', 'buildCategorySalesRows'].map(fnSource).join('\n'), c);
  assert.equal(c.filterTransactionsByCategory([tx], 'Tools')[0].total, 45);
  const rows = c.buildCategorySalesRows([tx]);
  assert.equal(rows.find(r => r.category === 'Tools').sales, 45); assert.equal(rows.find(r => r.category === 'Paint').sales, 90);
  assert.equal(c.getReportItemNetSales({ price: 100, qty: 1, discount: 10 }), 90);
});
test('Admin Edit User sends a replacement password and matching confirmation', async () => {
  const c = context({ mockUsers: [{ id: '1', _pbId: 'bbbbbbbbbbbbbbb', username: 'staff', email: 'staff@example.test', role: 'Cashier', status: 'Active' }],
    normalizeUserRecord: u => u, syncUsersDirectoryView() {}, renderUsersTable() {}, closeUserModal() {}, deriveAvailableUsername: () => 'staff' });
  Object.assign(c.values, { 'user-edit-id': '1', 'user-modal-fullname': 'Staff', 'user-modal-username': 'staff@example.test',
    'user-modal-role': 'Cashier', 'user-modal-contact': '09123456789', 'user-modal-status': 'Active', 'user-modal-password': 'NewPassword123' });
  let payload; c.db.adminUpdateUser = async (_id, body) => { payload = body; return body; };
  const save = vm.runInContext('(' + submit('setupUsersEvents', 'modalForm') + ')', c);
  await save({ preventDefault() {} });
  assert.equal(payload.password, 'NewPassword123'); assert.equal(payload.passwordConfirm, 'NewPassword123');
  c.values['user-modal-password'] = 'short'; payload = undefined;
  await save({ preventDefault() {} }); assert.equal(payload, undefined);
});
test('Backend Admin update validates and forwards optional replacement password', async () => {
  const mainSource = fs.readFileSync(process.env.POS_TEST_MAIN_SOURCE || path.join(root, 'src/main.js'), 'utf8');
  const tree = acorn.parse(mainSource, { ecmaVersion: 'latest', sourceType: 'module' });
  const node = tree.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === 'manageAppUser');
  let sent;
  const c = vm.createContext({ AbortSignal, requireActiveAppUser: async () => ({ id: 'admin' }),
    getInternalSuperuserAuthorization: async () => 'synthetic-token',
    listAllAppUsers: async () => [{ id: 'bbbbbbbbbbbbbbb', username: 'staff', email: 'staff@example.test', fullname: 'Staff', role: 'Cashier', status: 'Active' }],
    POCKETBASE_HOST: '127.0.0.1', POCKETBASE_PORT: 0,
    fetch: async (_url, options) => { sent = JSON.parse(options.body); return {}; }, readPocketBaseResponse: async () => ({}) });
  vm.runInContext(mainSource.slice(node.start, node.end), c);
  await c.manageAppUser({ action: 'update', userId: 'bbbbbbbbbbbbbbb', data: { password: 'NewPassword123', passwordConfirm: 'NewPassword123' } });
  assert.equal(sent.password, 'NewPassword123'); assert.equal(sent.passwordConfirm, 'NewPassword123');
  await assert.rejects(c.manageAppUser({ action: 'update', userId: 'bbbbbbbbbbbbbbb', data: { password: 'short', passwordConfirm: 'short' } }), /8 characters/);
  await assert.rejects(c.manageAppUser({ action: 'update', userId: 'bbbbbbbbbbbbbbb', data: { password: 'NewPassword123', passwordConfirm: 'Different123' } }), /match/);
});
test('Expense and AR Edit backdrop clicks preserve the form', () => {
  for (const [name, object] of [['setupExpensesEvents', 'modal'], ['setupAccountsReceivableEvents', 'editModal']]) {
    let closes = false;
    walk(func(name), n => {
      if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression'
        && n.callee.object.name === object && n.callee.property.name === 'addEventListener'
        && n.arguments[0]?.value === 'click') {
        const body = source.slice(n.arguments[1].start, n.arguments[1].end);
        closes = /closeExpenseModal\(|closeArEditModal\(/.test(body);
      }
    });
    assert.equal(closes, false, name + ' backdrop must not dismiss draft');
  }
});
(async () => {
  let failed = 0;
  for (const { name, run } of tests) {
    try { await run(); console.log('PASS ' + name); }
    catch (error) { failed++; console.log('FAIL ' + name + '\n' + error.stack); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exitCode = failed ? 1 : 0;
})();
