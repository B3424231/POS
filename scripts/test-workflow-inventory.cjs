const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const project = process.env.POS_TEST_PROJECT || require('node:path').resolve(__dirname, '..');
const renderer = fs.readFileSync(path.join(project, 'src/renderer.js'), 'utf8');
const solo = fs.readFileSync(path.join(project, 'src/services/soloPosExpansion.js'), 'utf8');
function extract(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return text.slice(a, b).replace(/^export /gm, '');
}
const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const quietConsole = { log() {}, warn() {}, error() {} };
const product = { id: 'aaaaaaaaaaaaaaa', _pbId: 'aaaaaaaaaaaaaaa', name: 'Audit Bolts', code: 'QA-BOLT', category: 'Hardware', stock: 2, unit: 'piece', price: 100, wholesalePrice: 50 };
function receivingPlan(oldQty, nextQty, stock = 2) {
  const context = vm.createContext({ products: [{ ...product, stock }], inventoryMeta: {}, stockMovements: [], currentUser: { username: 'QA' }, console: quietConsole, window: { globalLowStockThreshold: 2 },
    normalizeLookup: v => String(v || '').trim().toLowerCase(), getProductCodeKey: v => String(v || '').trim().toLowerCase(),
    calculateProductMetrics: () => ({ markup: 100, profit: 50 }), normalizeProductUnit: v => v,
  });
  vm.runInContext(extract(renderer, 'function buildReceivingProductBatchPlan(', 'function openReceivingDeleteModal(') + '\nglobalThis.plan=buildReceivingProductBatchPlan;', context);
  const item = { productId: product.id, product: product.name, code: product.code, qty: 10, unit: 'piece', salesPrice: 100, wholesalePrice: 50 };
  const plan = context.plan(oldQty ? [{ ...item, qty: oldQty }] : [], nextQty ? [{ ...item, qty: nextQty }] : [], { reference: 'RECV-QA' });
  return { context, plan, stock: plan.requests.find(r => r.method === 'PATCH' && r.url.endsWith(product.id))?.body.stock ?? stock };
}
for (const [qty, stock] of [[10, 2], [12, 4], [9, 1]]) test(`Receipt edit 10 -> ${qty} preserves previously consumed stock`, () => assert.equal(receivingPlan(10, qty).stock, stock));
test('Unchanged receipt creates no stock movement', () => assert.equal(receivingPlan(10, 10).plan.requests.filter(r => r.url.includes('stock_movements')).length, 0));
test('Receipt increase records only the signed net stock change in its batch', () => {
  const { plan } = receivingPlan(10, 12);
  const movement = plan.requests.find(r => r.url.includes('stock_movements'))?.body;
  assert.ok(movement, 'Durable movement must share the product batch'); assert.equal(movement.type, 'in'); assert.equal(movement.qty, 2);
});
test('Receipt decrease records a stock-out rather than another full receipt', () => {
  const { plan } = receivingPlan(10, 9);
  const movement = plan.requests.find(r => r.url.includes('stock_movements'))?.body;
  assert.ok(movement); assert.equal(movement.type, 'out'); assert.equal(movement.qty, 1);
});
test('Deleting consumed receipt logs only stock actually removed', () => {
  const { plan, stock } = receivingPlan(10, 0);
  assert.equal(stock, 0); assert.equal(plan.requests.find(r => r.url.includes('stock_movements'))?.body.qty, 2);
});

function customerFixture(records, transactions = [], failSave = false) {
  let customerRecords = structuredClone(records), savedCustomers = structuredClone(records), queue = Promise.resolve();
  const notices = [], savedTransactions = structuredClone(transactions), state = { failSave, commits: 0 };
  const context = vm.createContext({ customerRecords, transactionsList: transactions, roundMoney, console: quietConsole,
    document: { getElementById: () => null }, confirm: () => true, BUSINESS_DATASET_KEYS: { CUSTOMERS: 'customers' }, soloPos: {},
    renderCustomersTable() {}, populatePosCustomerDatalist() {}, closeCustomerModal() {},
    saveBusinessDatasetsAtomically: async () => {},
  });
  context.ctx = {
    getCustomerRecords: () => customerRecords,
    setCustomerRecords: value => { customerRecords = value; context.customerRecords = value; },
    getTransactions: () => transactions,
    runSerializedInventoryWorkflow: work => { const operation = queue.catch(() => {}).then(work); queue = operation; return operation; },
    commitBusinessWorkflow: async ({ requests = [], datasets = [] }) => {
      state.commits++; if (state.failSave) throw new Error('Injected database failure');
      const staged = structuredClone(savedTransactions);
      for (const request of requests) { const tx = staged.find(t => request.url.endsWith(t._pbId)); assert.ok(tx, 'Rename must target the persisted invoice'); Object.assign(tx, request.body); }
      savedTransactions.splice(0, savedTransactions.length, ...staged);
      for (const [key, value] of datasets) if (key === 'customers') savedCustomers = structuredClone(value);
      return requests.map(request => ({ body: request.body }));
    },
    saveBusinessDatasetsAtomically: async entries => {
      if (state.failSave) throw new Error('Injected database failure');
      for (const [key, value] of entries) if (key === 'customers') savedCustomers = structuredClone(value);
    },
    BUSINESS_DATASET_KEYS: { CUSTOMERS: 'customers' }, showNotice: (message, type) => notices.push({ message, type }), formatCurrency: String,
  };
  vm.runInContext(extract(solo, 'export async function saveCustomerRecord(', 'let posCustomerDropdownEventsAttached') + '\n' + extract(renderer, 'function syncCustomersFromTransactions(', 'function applyHydratedBusinessDataState(') + '\nglobalThis.save=saveCustomerRecord; globalThis.remove=deleteCustomerRecord; globalThis.sync=syncCustomersFromTransactions;', context);
  return { context, state, notices, transactions, savedTransactions, records: () => customerRecords, saved: () => savedCustomers };
}
const originalCustomer = { id: 'c1', name: 'Original Name', phone: '09123456789', currentBalance: 200, creditLimit: 1000, loyaltyPoints: 5 };
test('Failed customer create leaves no phantom profile or success notice', async () => {
  const f = customerFixture([], [], true); await assert.rejects(f.context.save({ name: 'Unsaved Customer' }), /Injected database failure/);
  assert.equal(f.records().length, 0); assert.equal(f.notices.some(n => n.type === 'success'), false);
});
test('Failed customer edit preserves the original profile', async () => {
  const f = customerFixture([originalCustomer], [], true); await assert.rejects(f.context.save({ id: 'c1', name: 'Changed Name', creditLimit: 500 }), /Injected database failure/);
  assert.equal(f.records()[0].name, 'Original Name'); assert.equal(f.records()[0].creditLimit, 1000);
});
test('Failed customer delete preserves the active profile', async () => {
  const f = customerFixture([{ ...originalCustomer, currentBalance: 0 }], [], true); await assert.rejects(f.context.remove('c1'), /Injected database failure/);
  assert.equal(f.records().length, 1);
  assert.equal(f.records()[0].name, 'Original Name'); assert.equal(f.records()[0].deletedAt, undefined);
});
test('Customer rename atomically updates invoice identity and retains one debt owner', async () => {
  const f = customerFixture([originalCustomer], [{ _pbId: 'bbbbbbbbbbbbbbb', customer: 'Original Name', total: 250, payment: 50, paymentStatus: 'Unpaid' }]);
  await f.context.save({ id: 'c1', name: 'Changed Name', creditLimit: 1000, loyaltyPoints: 5 }); f.context.sync();
  assert.equal(f.records().length, 1); assert.equal(f.records()[0].currentBalance, 200); assert.equal(f.savedTransactions[0].customer, 'Changed Name'); assert.equal(f.transactions[0].customer, 'Changed Name');
  assert.equal(f.saved()[0].name, 'Changed Name'); assert.ok(f.records()[0].aliases.includes('Original Name'));
});
test('Rejected rename changes neither persisted invoices nor local customer identity', async () => {
  const f = customerFixture([originalCustomer], [{ _pbId: 'bbbbbbbbbbbbbbb', customer: 'Original Name', total: 250, payment: 50 }], true);
  await assert.rejects(f.context.save({ id: 'c1', name: 'Changed Name' }), /Injected database failure/);
  assert.equal(f.transactions[0].customer, 'Original Name'); assert.equal(f.savedTransactions[0].customer, 'Original Name'); assert.equal(f.records()[0].name, 'Original Name');
});
test('Customer aliases suppress duplicate hydration of legacy invoices', () => {
  const f = customerFixture([{ ...originalCustomer, name: 'Changed Name', previousNames: ['Original Name'] }], [{ customer: 'Original Name', total: 250, payment: 50 }]); f.context.sync();
  assert.equal(f.records().length, 1);
});
test('Customer deletion retains credit settings and cannot resurrect from paid history', async () => {
  const f = customerFixture([{ ...originalCustomer, currentBalance: 0 }], [{ customer: 'Original Name', total: 250, payment: 250 }]);
  await f.context.remove('c1'); f.context.sync();
  assert.equal(f.records().length, 1); assert.ok(f.records()[0].deletedAt); assert.equal(f.records()[0].creditLimit, 1000); assert.equal(f.records().filter(c => !c.deletedAt).length, 0);
});
test('Deleting the selected customer clears its checkout name to avoid accidental recreation', async () => {
  const f = customerFixture([{ ...originalCustomer, currentBalance: 0 }]);
  const input = { value: 'Original Name' };
  f.context.document.getElementById = id => id === 'cart-customer-name' ? input : null;
  f.context.handlePosCustomerChange = () => {};
  await f.context.remove('c1'); assert.equal(input.value, '');
});
test('Concurrent customer creates preserve both durable records', async () => {
  const f = customerFixture([]); await Promise.all([f.context.save({ name: 'First' }), f.context.save({ name: 'Second' })]);
  assert.equal(f.records().length, 2); assert.equal(f.saved().length, 2);
});
test('Deleted profiles are absent from the directory and customer statistics', () => {
  const body = { innerHTML: '', rows: [], appendChild(row) { this.rows.push(row); }, querySelectorAll: () => [] }, count = {};
  const context = vm.createContext({ customersCurrentPage: 1, CUSTOMERS_PAGE_SIZE: 20,
    document: { getElementById: id => id === 'cust-table-body' ? body : id === 'cust-total-count' ? count : null, createElement: () => ({}) }, renderCustomerPagination() {},
    ctx: { getCustomerRecords: () => [{ id: 'active', name: 'Active Customer' }, { id: 'deleted', name: 'Deleted Customer', deletedAt: '2026-10-27' }], formatCurrency: String, escapeHtml: String },
  });
  vm.runInContext(extract(solo, 'export function renderCustomersTable(', 'function renderCustomerPagination(') + '\nrenderCustomersTable();', context);
  assert.equal(count.textContent, 1); assert.equal(body.rows.length, 1); assert.ok(body.rows[0].innerHTML.includes('Active Customer'));
});
test('Deleted profiles are absent from the POS customer datalist', () => {
  const datalist = { innerHTML: '', options: [], appendChild(option) { this.options.push(option); } };
  const context = vm.createContext({ setupPosCustomerDropdownEvents() {},
    document: { getElementById: id => id === 'pos-customer-datalist' ? datalist : null, createElement: () => ({}) },
    ctx: { getCustomerRecords: () => [{ name: 'Active Customer' }, { name: 'Deleted Customer', deletedAt: '2026-10-27' }] },
  });
  vm.runInContext(extract(solo, 'export function populatePosCustomerDatalist(', 'export function handlePosCustomerChange(') + '\npopulatePosCustomerDatalist();', context);
  assert.deepEqual(datalist.options.map(option => option.value), ['Walk-in Customer', 'Active Customer']);
});
test('Deleted profiles cannot match by name or phone for loyalty redemption', () => {
  let matched;
  const context = vm.createContext({ document: { getElementById: () => null }, ctx: {
    getCustomerRecords: () => [{ id: 'deleted', name: 'Deleted Customer', phone: '09123456789', deletedAt: '2026-10-27', loyaltyPoints: 500 }],
    setPosMatchedCustomer: customer => { matched = customer; }, setPosRedeemedLoyalty() {}, updateTotals() {},
  } });
  vm.runInContext(extract(solo, 'export function handlePosCustomerChange(', 'function setupCustomerDirectoryEvents(') + '\nglobalThis.change=handlePosCustomerChange;', context);
  context.change('Deleted Customer'); assert.equal(matched, null); context.change('09123456789'); assert.equal(matched, null);
});

function auditFixture(items, fail = '') {
  const products = items.map(i => ({ id: i.id, _pbId: i.id, stock: i.systemStock }));
  const persisted = new Map(products.map(p => [p.id, p.stock])), movements = [], notices = [], state = { fail, records: [], durableMovements: [], commits: 0 };
  const context = vm.createContext({ auditProductsCache: structuredClone(items), console: quietConsole, confirm: () => true, closeInventoryAuditModal() {}, renderAuditWorksheetTable() {},
    ctx: { getCurrentUser: () => ({ username: 'QA' }), getProducts: () => products, getStockMovements: () => movements, getInventoryAudits: () => state.records, setInventoryAudits: value => { state.records = value; },
      BUSINESS_DATASET_KEYS: { INVENTORY_AUDITS: 'audit' }, roundMoney, showNotice: (message, type) => notices.push({ message, type }),
      updateInventoryStats() {}, renderInventoryTable() {}, renderInventoryMovements() {}, runSerializedInventoryWorkflow: work => work(),
      saveBusinessDatasetsAtomically: async () => { if (state.fail === 'history') throw new Error('Injected history failure'); },
      commitBusinessWorkflow: async ({ requests = [], datasets = [] }) => {
        state.commits++; const staged = new Map(persisted), pendingMovements = [];
        for (const r of requests) {
          if (r.url.includes('products')) { const id = r.url.split('/').at(-1); if (state.fail === id) throw new Error('Injected product failure'); staged.set(id, r.body.stock); }
          if (r.url.includes('stock_movements')) { if (state.fail === 'movement') throw new Error('Injected movement failure'); pendingMovements.push(r.body); }
        }
        if (state.fail === 'history') throw new Error('Injected history failure');
        for (const [id, qty] of staged) persisted.set(id, qty); state.durableMovements.push(...pendingMovements);
        state.savedAudits = structuredClone(datasets.find(([key]) => key === 'audit')?.[1] || []);
        return requests.map(r => ({ body: r.body }));
      },
      db: { updateProduct: async (id, body) => { if (state.fail === id) throw new Error('Injected product failure'); persisted.set(id, body.stock); }, createStockMovement: async body => { if (state.fail === 'movement') throw new Error('Injected movement failure'); state.durableMovements.push(body); } },
    },
  });
  vm.runInContext(extract(solo, 'export async function applyAuditAdjustments(', 'export function openInventoryReturnsModal(') + '\nglobalThis.apply=applyAuditAdjustments;', context);
  return { context, products, persisted, state, movements, notices };
}
const auditItems = [{ id: 'a', _pbId: 'a', name: 'First', systemStock: 10, countedStock: 11, variance: 1 }, { id: 'b', _pbId: 'b', name: 'Second', systemStock: 20, countedStock: 22, variance: 2 }];
for (const failure of ['b', 'movement', 'history']) test(`Audit ${failure} failure leaves stock, movements, and history unchanged`, async () => {
  const f = auditFixture(auditItems, failure); await f.context.apply();
  assert.deepEqual([...f.persisted.values()], [10, 20]); assert.deepEqual(f.products.map(p => p.stock), [10, 20]); assert.equal(f.movements.length, 0); assert.equal(f.state.records.length, 0); assert.equal(f.state.durableMovements.length, 0); assert.equal(f.notices.some(n => n.type === 'success'), false);
  f.state.fail = ''; await f.context.apply(); assert.deepEqual([...f.persisted.values()], [11, 22]); assert.equal(f.state.records.length, 1);
});
test('Successful physical audit cannot apply the same variance twice', async () => {
  const f = auditFixture(auditItems); await f.context.apply(); await f.context.apply(); assert.deepEqual([...f.persisted.values()], [11, 22]); assert.equal(f.state.durableMovements.length, 2); assert.equal(f.state.records.length, 1);
});
test('Fractional physical count preserves six-decimal quantity precision', async () => {
  const f = auditFixture([{ id: 'a', _pbId: 'a', name: 'Fractional', systemStock: 0.112, countedStock: 0.112, variance: 0 }]);
  const start = solo.indexOf('      const pId = e.target.dataset.id;', solo.indexOf('export function renderAuditWorksheetTable('));
  const end = solo.indexOf('      renderAuditWorksheetTable();', start);
  f.context.e = { target: { dataset: { id: 'a' }, value: '0.106' } }; vm.runInContext('(function(){' + solo.slice(start, end) + '})()', f.context);
  await f.context.apply(); assert.equal(f.persisted.get('a'), 0.106); assert.equal(f.context.auditProductsCache[0].variance, 0);
});
test('One-millionth stock variance is not discarded', async () => {
  const f = auditFixture([{ id: 'a', _pbId: 'a', name: 'Tiny', systemStock: 1, countedStock: 1.000001, variance: 0.000001 }]); await f.context.apply(); assert.equal(f.persisted.get('a'), 1.000001);
});
function receivingSaveFixture(fail = '', cash = false) {
  const persisted = new Map([[product.id, 2]]), state = { fail, commits: 0, drawerApplied: 0 }, notices = [];
  const commit = async ({ requests = [] }) => {
    state.commits++; const next = new Map(persisted);
    for (const request of requests) {
      if (request.url.includes('stock_movements') && state.fail === 'movement') throw new Error('Injected movement failure');
      if (request.url.includes('products') && request.method === 'PATCH') next.set(product.id, request.body.stock);
    }
    for (const [key, value] of next) persisted.set(key, value);
    return requests.map(request => ({ body: request.body }));
  };
  const context = vm.createContext({ products: [{ ...product }], inventoryMeta: {}, stockMovements: [], suppliersData: [{ id: 's1', name: 'Supplier' }], receivingInventoryData: [], reportMovementRecords: [], apvRecords: [], currentUser: { username: 'QA' },
    activeCashierShift: cash ? { status: 'Open' } : null, console: quietConsole, window: { globalLowStockThreshold: 2 },
    dbReady: true, db: { isAuthenticated: () => true, getAuthUser: () => ({ username: 'QA' }), createStockMovement: async () => { if (state.fail === 'movement') throw new Error('Injected movement failure'); } },
    BUSINESS_DATASET_KEYS: { SUPPLIERS: 'suppliers', RECEIVING_INVENTORY: 'receiving', REPORT_MOVEMENTS: 'reports' }, REPORT_MOVEMENT_TYPES: { RECEIVING: 'receiving', PAYABLE: 'payable' },
    beginDataWorkflow: () => () => {}, runSerializedInventoryWorkflow: work => work(), assertOperationalDataReady() {}, confirm: () => true,
    normalizeLookup: v => String(v || '').trim().toLowerCase(), getProductCodeKey: v => String(v || '').trim().toLowerCase(),
    calculateProductMetrics: () => ({ markup: 100, profit: 50 }), normalizeProductUnit: v => v, cloneJsonValue: v => structuredClone(v),
    getReceivingItemsValidationError: () => '', getSupplierByName: () => ({ id: 's1' }), ensureSupplierRecord: () => ({ id: 's1', name: 'Supplier' }), getSupplierDisplayName: s => s.name,
    validateReceivingInventoryAdjustment: () => ({ valid: true }), parseAppDate: v => new Date(v), getReceivingMovementDetails: () => 'Fixture receipt', getPurchaseNetDue: r => r.netDue,
    persistReceivingInventoryData() {}, persistSuppliers() {}, persistReportMovementRecords() {}, addReportMovement() {},
    commitBusinessWorkflow: commit, executeSerializedBusinessBatch: requests => commit({ requests }), makeBusinessDataBatchRequest: (key, value) => ({ method: 'PATCH', url: '/business/' + key, body: { value } }), acceptBatchSavedBusinessDataset() {},
    renderProductsList() {}, renderInventoryTable() {}, updateInventoryStats() {}, renderPosProducts() {}, renderInventoryMovements() {}, refreshAccountingViews() {}, clearReceivingInventoryRecord() {},
    showNotice: (message, type) => notices.push({ message, type }), formatCurrency: String,
    soloPos: {
      planDrawerFloatEvent: () => { if (state.fail === 'cash') throw new Error('Insufficient drawer cash'); return { datasets: [['drawer', []], ['shifts', []]] }; },
      applyDrawerFloatPlan: () => { state.drawerApplied++; },
      recordDrawerFloatEvent: async () => { if (state.fail === 'cash') throw new Error('Insufficient drawer cash'); },
    },
  });
  vm.runInContext(extract(renderer, 'function buildReceivingProductBatchPlan(', 'function openReceivingDeleteModal(') + '\n' + extract(renderer, 'async function saveReceivingInventoryRecord(', 'function loadReceivingRecord(') + '\nglobalThis.save=saveReceivingInventoryRecord;', context);
  const submission = { activeCtrlNo: '', supplierName: 'Supplier', purchaseDate: '2026-10-27', paid: cash, dueDate: '2026-10-27', termsDays: 0, ctrlNo: 'RECV-QA', totalDue: 100,
    items: [{ productId: product.id, product: product.name, code: product.code, qty: 10, unit: 'piece', salesPrice: 100, wholesalePrice: 50 }], otherCharges: 0, otherDiscount: 0, remarks: '' };
  return { context, submission, state, notices, persisted };
}
test('Receiving movement failure rolls back its receipt and stock together', async () => {
  const f = receivingSaveFixture('movement'); await assert.rejects(f.context.save(f.submission), /Injected movement failure/);
  assert.equal(f.persisted.get(product.id), 2); assert.equal(f.context.products[0].stock, 2); assert.equal(f.context.receivingInventoryData.length, 0); assert.equal(f.context.stockMovements.length, 0); assert.equal(f.notices.some(n => n.type === 'success'), false);
});
test('Rejected paid-receiving payout prevents the receipt and stock from committing', async () => {
  const f = receivingSaveFixture('cash', true); await assert.rejects(f.context.save(f.submission), /Insufficient drawer cash/);
  assert.equal(f.persisted.get(product.id), 2); assert.equal(f.context.receivingInventoryData.length, 0); assert.equal(f.state.commits, 0);
});
(async () => { let failures = 0; for (const [name, fn] of tests) { try { await fn(); console.log('PASS:', name); } catch (error) { failures++; console.error('FAIL:', name, '\n ', error.message); } } console.log(`${tests.length - failures}/${tests.length} inventory/customer regression cases passed`); if (failures) process.exitCode = 1; })();
