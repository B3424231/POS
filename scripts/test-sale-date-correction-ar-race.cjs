// Actual correction-submit, renderer queue, loader and payment-status handlers.
// An in-memory DB gate reproduces an AR action queued while correction saves.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const project = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(project, 'src/renderer.js'), 'utf8');
const section = (from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
};
const local = {
  _pbId: 'aaaaaaaaaaaaaaa', id: 'TRX-2026-REVIEW', transactionNo: 'TRX-2026-REVIEW',
  status: 'Completed', paymentStatus: 'Unpaid', total: 100, payment: 0, method: 'Cash',
  occurredAt: '2026-08-31T16:00:00.000Z', createdAt: '2026-08-31T16:00:00.000Z',
  items: [{ id: 'bbbbbbbbbbbbbbb', qty: 1, price: 100, saleDate: '2026-09-01', dateCorrectionHistory: [] }],
};
const audit = { oldDate: '2026-09-01', newDate: '2026-09-02', changedById: 'review-admin', reason: 'Review date' };
let server = { ...structuredClone(local), id: local._pbId };
const nodes = new Map(), listeners = {}, notices = [], writes = [];
let signalIpc, releaseIpc;
const ipcStarted = new Promise(resolve => { signalIpc = resolve; });
const ipcReleased = new Promise(resolve => { releaseIpc = resolve; });
const getNode = id => {
  if (!nodes.has(id)) nodes.set(id, {
    value: id === 'sale-date-value' ? '2026-09-02' : id === 'sale-date-reason' ? 'Review date' : '',
    dataset: { transactionId: local._pbId }, disabled: false,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener: (event, handler) => { listeners[id + ':' + event] = handler; },
  });
  return nodes.get(id);
};
const context = vm.createContext({
  console, Date, Promise, setTimeout, local,
  document: { getElementById: getNode },
  db: {
    getAuthToken: () => 'memory-token', isAuthenticated: () => true,
    getTransactions: async () => ({ items: [structuredClone(server)] }),
  },
  window: { electronAPI: { correctSaleDate: async () => {
    server.occurredAt = '2026-09-01T16:00:00.000Z';
    server.items[0].saleDate = '2026-09-02'; server.items[0].dateCorrectionHistory.push(audit);
    signalIpc(); await ipcReleased; return { transaction: structuredClone(server) };
  } } },
  saleDates: { validateSaleDate: value => value },
  beginDataWorkflow: () => () => {}, syncPosSaleDate() {}, updateTotals() {}, renderCart() {}, renderPosProducts() {},
  rebuildTransactionIndex() {}, syncCustomersFromTransactions() {}, soloPos: {},
  refreshAfterSale() {}, renderSalesListingTable() {}, renderAccountsReceivableTable() {}, refreshReportsView() {},
  showNotice: (...args) => notices.push(args),
  parseTransactionItems: value => Array.isArray(value) ? value : JSON.parse(value || '[]'),
  parseAppDate: value => value ? new Date(value) : null,
  getTransactionDate: transaction => new Date(transaction.occurredAt || transaction.createdAt),
  getTransactionDateTimeText: transaction => new Date(transaction.occurredAt || transaction.createdAt).toISOString(),
  assertBusinessDatasetsWritable() {}, buildAccountsReceivableStatusMovement: () => null,
  cloneJsonValue: value => structuredClone(value),
  BUSINESS_DATASET_KEYS: { REPORT_MOVEMENTS: 'reports' },
  makeBusinessDataBatchRequest: (key, value) => ({ method: 'PATCH', url: '/memory/reports', body: { key, value } }),
  executeSerializedBusinessBatch: async requests => {
    writes.push(...structuredClone(requests));
    for (const request of requests) if (request.url.includes('/transactions/records/')) Object.assign(server, structuredClone(request.body));
    return [{ body: structuredClone(server) }];
  },
  acceptBatchSavedBusinessDataset() {}, transactionIndex: { rebuild() {} },
});
vm.runInContext([
  'let inventoryWriteQueue=Promise.resolve(); let transactionsList=[local]; let transactionsHydrated=false; let dbReady=true; let reportMovementRecords=[];',
  section('async function runSerializedInventoryWorkflow(', 'function getBusinessDataVersionSignature('),
  section('async function loadTransactionsFromDB(', 'function updateSalesListingStats('),
  section('function buildLocalTransaction(', 'function refreshAfterSale('),
  section('function setupSaleDateControls(', 'function openSaleDateCorrection('),
  section('async function saveTransactionPaymentStatus(', 'function addReportMovement('),
  'setupSaleDateControls(); globalThis.saveStatus=saveTransactionPaymentStatus;',
].join('\n'), context);
(async () => {
  const correction = listeners['sale-date-form:submit']({ preventDefault() {} });
  await ipcStarted;
  const status = context.saveStatus(local, 'Paid');
  releaseIpc();
  const outcome = await Promise.race([Promise.all([correction, status]).then(() => 'completed'), new Promise(resolve => setTimeout(() => resolve('pending'), 100))]);
  const results = { noExternalIO: true, outcome, savedSaleDate: server.items[0].saleDate,
    auditEntries: server.items[0].dateCorrectionHistory.length, payment: server.payment,
    paymentStatus: server.paymentStatus, notices, transactionWrites: writes.filter(request => request.url.includes('/transactions/records/')).length };
  if (process.env.POS_TEST_EVIDENCE) {
    fs.mkdirSync(process.env.POS_TEST_EVIDENCE, { recursive: true });
    fs.writeFileSync(path.join(process.env.POS_TEST_EVIDENCE, 'correction-ar-race-results.json'), JSON.stringify(results, null, 2));
  }
  console.log(JSON.stringify(results, null, 2));
  assert.equal(outcome, 'completed'); assert.equal(server.items[0].saleDate, '2026-09-02');
  assert.equal(server.items[0].dateCorrectionHistory.length, 1);
  assert.equal(server.payment, 100); assert.equal(server.paymentStatus, 'Paid');
})().catch(error => { console.error(error); process.exitCode = 1; });
