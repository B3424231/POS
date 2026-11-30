// Extracts the real renderer queue, transaction loader and correction submit.
// Every DOM and database call is an in-memory stub; no browser or DB is opened.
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
const listeners = {}, notices = [], metrics = { ipcCalls: 0, databaseReads: 0, finished: false };
const nodes = new Map();
function node(id) {
  if (!nodes.has(id)) nodes.set(id, {
    id, value: id === 'sale-date-value' ? '2026-09-02' : id === 'sale-date-reason' ? 'Review reason' : '',
    dataset: { transactionId: 'aaaaaaaaaaaaaaa' }, disabled: false,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(event, handler) { listeners[id + ':' + event] = handler; },
  });
  return nodes.get(id);
}
const context = vm.createContext({
  console, Date, Promise, setTimeout,
  document: { getElementById: node },
  syncPosSaleDate() {}, updateTotals() {}, renderCart() {}, renderPosProducts() {},
  beginDataWorkflow: () => () => { metrics.finished = true; },
  saleDates: { validateSaleDate: value => value },
  window: { electronAPI: { correctSaleDate: async () => { metrics.ipcCalls++; return { transaction: { id: 'aaaaaaaaaaaaaaa', transactionNo: 'TRX-2026-QUEUE', occurredAt: '2026-09-01T16:00:00Z', items: [{ saleDate: '2026-09-02' }] } }; } } },
  db: { getAuthToken: () => 'memory-token', getTransactions: async () => { metrics.databaseReads++; return { items: [] }; } },
  rebuildTransactionIndex() {}, syncCustomersFromTransactions() {}, soloPos: {},
  refreshAfterSale() {}, renderSalesListingTable() {}, renderAccountsReceivableTable() {},
  showNotice: (...args) => notices.push(args),
});
vm.runInContext([
  'let inventoryWriteQueue=Promise.resolve(); let transactionsList=[]; let transactionsHydrated=false;',
  section('async function runSerializedInventoryWorkflow(', 'function getBusinessDataVersionSignature('),
  section('async function loadTransactionsFromDB(', 'function updateSalesListingStats('),
  section('function setupSaleDateControls(', 'function openSaleDateCorrection('),
  'setupSaleDateControls();',
].join('\n'), context);
(async () => {
  const operation = listeners['sale-date-form:submit']({ preventDefault() {} });
  const outcome = await Promise.race([operation.then(() => 'completed'), new Promise(resolve => setTimeout(() => resolve('pending-after-100ms'), 100))]);
  const results = { outcome, ...metrics, saveDisabled: node('sale-date-save').disabled, notices, noExternalIO: true };
  if (process.env.POS_TEST_EVIDENCE) {
    fs.mkdirSync(process.env.POS_TEST_EVIDENCE, { recursive: true });
    fs.writeFileSync(path.join(process.env.POS_TEST_EVIDENCE, 'correction-queue-results.json'), JSON.stringify(results, null, 2));
  }
  console.log(JSON.stringify(results, null, 2));
  assert.equal(outcome, 'completed', 'Correction must finish before the loader re-enters the write queue');
  assert.equal(metrics.ipcCalls, 1); assert.equal(metrics.databaseReads, 1);
  assert.equal(metrics.finished, true); assert.equal(node('sale-date-save').disabled, false);
  assert.equal(notices.at(-1)?.[1], 'success');
})().catch(error => { console.error(error); process.exitCode = 1; });
