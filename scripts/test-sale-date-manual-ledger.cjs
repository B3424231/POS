// Real renderer handlers with in-memory DOM/database adapters. No app or user DB.
process.env.TZ = 'Asia/Manila';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const project = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(project, 'src/renderer.js'), 'utf8');
const saleDates = require(path.join(project, 'src/services/saleDates.js'));
const section = (from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
};
const now = '2026-10-29T02:13:14.000Z';
class TestDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return new Date(now).getTime(); }
}
const actor = { id: 'admin-review-id', role: 'Admin', fullname: 'Review Admin', username: 'review' };
const base = {
  id: 'TRX-MANUAL-1780000000000', transactionNo: 'TRX-MANUAL-1780000000000', _pbId: 'aaaaaaaaaaaaaaa',
  occurredAt: '2026-09-01T02:00:00.000Z', createdAt: '2026-09-01T02:00:00.000Z',
  total: 100, payment: 100, paymentStatus: 'Paid', customer: 'Review Customer', method: 'Cash',
  items: [{ id: 'manual-item', name: 'Review service', qty: 1, price: 100 }],
};
function harness(transaction, selectedDate = '2026-09-02T10:00') {
  const state = structuredClone(transaction), nodes = new Map(), listeners = {}, notices = [], requests = [];
  let finished = false, reloads = 0;
  const values = {
    'sale-input-edit-id': state.id, 'sale-input-date': selectedDate, 'sale-input-product': 'Review service',
    'sale-input-price': '100', 'sale-input-qty': '1', 'sale-input-discount': '0', 'sale-input-status': state.paymentStatus,
  };
  const button = { disabled: false, textContent: '' };
  const getNode = id => {
    if (!nodes.has(id)) nodes.set(id, {
      value: values[id] || '', textContent: '', classList: { add() {}, remove() {} },
      reset() {}, querySelector: () => button,
      addEventListener: (event, handler) => { listeners[id + ':' + event] = handler; },
    });
    return nodes.get(id);
  };
  const context = vm.createContext({
    console, Date: TestDate, Promise, saleDates, currentUser: actor,
    document: { getElementById: getNode },
    db: { getAuthUser: () => actor },
    beginDataWorkflow: () => () => { finished = true; },
    assertBusinessDatasetsWritable() {},
    BUSINESS_DATASET_KEYS: { REPORT_MOVEMENTS: 'reports' },
    cloneJsonValue: value => structuredClone(value),
    executeSerializedBusinessBatch: async batch => { requests.push(...structuredClone(batch)); return [{ body: { id: state._pbId } }]; },
    makeBusinessDataBatchRequest: (key, value) => ({ method: 'PATCH', url: '/memory/reports', body: { key, value } }),
    acceptBatchSavedBusinessDataset() {}, loadTransactionsFromDB: async () => { reloads++; },
    updateSalesListingStats() {}, renderSalesListingTable() {}, updateDashboardStats() {}, refreshReportsView() {},
    normalizeReportMovement: value => value, formatCurrency: value => String(value),
    showNotice: (...args) => notices.push(args), normalizeLookup: value => String(value || '').trim().toLowerCase(),
    readAccountsReceivableOverrides: () => ({}),
    REPORT_MOVEMENT_TYPES: { RECEIVABLE: 'Accounts Receivable', PAYABLE: 'Accounts Payable' },
  });
  context.state = state;
  vm.runInContext([
    'let inventoryWriteQueue=Promise.resolve(); let transactionsList=[state]; let reportMovementRecords=[]; let salesListingCurrentPage=1;',
    section('async function runSerializedInventoryWorkflow(', 'function getBusinessDataVersionSignature('),
    section('function parseAppDate(', 'function getLocalDayRange('),
    section('function getTransactionDate(', 'function getTransactionDateTimeText('),
    section('function getInvoiceNo(', 'function formatPeso('),
    section('function getAccountsReceivableMeta(', 'function getAccountsReceivableRow('),
    section('function setupManualSaleEvents(', 'function openSalesListingEditModal('),
    section('function getReportMovementDate(', 'function getReportMovementsByType('),
    'globalThis.getMovementDate=getReportMovementDate; setupManualSaleEvents();',
  ].join('\n'), context);
  return { state, context, requests, notices, button,
    async submit(expectedError = null) {
      await listeners['sale-input-form:submit']({ preventDefault() {} });
      assert.equal(finished, true); assert.equal(button.disabled, false);
      if (expectedError) {
        assert.equal(requests.length, 0); assert.equal(reloads, 0);
        assert.equal(notices.at(-1)?.[1], 'error'); assert.match(notices.at(-1)?.[0] || '', expectedError);
      } else { assert.equal(reloads, 1); assert.equal(notices.at(-1)?.[1], 'success'); }
    },
  };
}
const results = [];
function check(name) { results.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
(async () => {
  const priorAudit = { oldDate: '2026-08-31', newDate: '2026-09-01', reason: 'Previous correction' };
  const corrected = harness({ ...base, recordedAt: '2026-10-28T01:00:00.000Z', paymentReceivedAt: '2026-09-01T03:00:00.000Z',
    items: [{ ...base.items[0], saleDate: '2026-09-01', dateCorrectionHistory: [priorAudit], stockDeducted: false }] });
  await corrected.submit();
  assert.equal(corrected.state.items[0].saleDate, '2026-09-02');
  assert.equal(corrected.state.occurredAt, '2026-09-02T02:00:00.000Z');
  assert.equal(corrected.state.recordedAt, '2026-10-28T01:00:00.000Z');
  assert.equal(corrected.state.paymentReceivedAt, '2026-09-01T03:00:00.000Z');
  assert.equal(corrected.state.items[0].paymentReceivedAt, corrected.state.paymentReceivedAt);
  assert.equal(corrected.state.items[0].dateCorrectionHistory.length, 2);
  assert.deepEqual(corrected.state.items[0].dateCorrectionHistory[0], priorAudit);
  const audit = corrected.state.items[0].dateCorrectionHistory[1];
  assert.equal(audit.changedById, actor.id); assert.equal(audit.changedBy, actor.fullname);
  assert.equal(audit.oldDate, '2026-09-01'); assert.equal(audit.newDate, '2026-09-02'); assert.equal(audit.changedAt, now);
  assert.equal(corrected.state.total, base.total); assert.equal(corrected.state.payment, base.payment);
  assert.equal(corrected.state.items[0].stockDeducted, false); assert.equal(corrected.state.receiptHtml, '');
  assert.equal(corrected.requests.length, 2); assert.ok(!corrected.requests.some(request => /products|stock_movements|cash|drawer/.test(request.url)));
  check('manual editor keeps sale metadata and audit in sync, preserves entry/payment time, money and stock');

  const legacy = harness(base); await legacy.submit();
  assert.equal(legacy.state.paymentReceivedAt, base.occurredAt);
  assert.ok(!legacy.state.recordedAt); assert.ok(!legacy.state.items[0].recordedAt);
  check('legacy paid manual edit snapshots old initial payment date without inventing entry date');

  const sameDay = harness({ ...base, items: [{ ...base.items[0], saleDate: '2026-09-01', dateCorrectionHistory: [priorAudit] }] }, '2026-09-01T11:00');
  await sameDay.submit();
  assert.equal(sameDay.state.items[0].dateCorrectionHistory.length, 1);
  assert.equal(sameDay.state.paymentReceivedAt, base.occurredAt);
  check('same-day manual edits preserve payment time and do not append a false date correction');

  const unpaid = harness({ ...base, payment: 0, paymentStatus: 'Unpaid' }); await unpaid.submit();
  assert.ok(!unpaid.state.paymentReceivedAt); assert.ok(!unpaid.state.items[0].paymentReceivedAt);
  check('unpaid manual date edits do not invent a payment timestamp');

  const partial = harness({ ...base, payment: 35, paymentStatus: 'Unpaid' }); await partial.submit();
  assert.equal(partial.state.payment, 35); assert.equal(partial.state.paymentStatus, 'Unpaid');
  assert.equal(partial.state.total, 100); assert.equal(partial.state.paymentReceivedAt, base.occurredAt);
  assert.equal(partial.state.total - partial.state.payment, 65);
  check('partially paid manual date edit preserves the collected payment and remaining balance');

  const paidLater = harness({ ...base, items: [{ ...base.items[0], initialPayment: 0, paymentReceivedAt: '' }] });
  await paidLater.submit();
  assert.equal(paidLater.state.payment, 100); assert.equal(paidLater.state.items[0].initialPayment, 0);
  assert.ok(!paidLater.state.paymentReceivedAt); assert.ok(!paidLater.state.items[0].paymentReceivedAt);
  check('initially unpaid manual sale collected later keeps its initial payment date empty during a date edit');

  for (const dueField of ['record', 'legacy item']) {
    const dueDate = '2026-09-01T16:00:00.000Z'; // September 2 in store time.
    const invoice = { ...base, payment: 0, paymentStatus: 'Unpaid',
      ...(dueField === 'record' ? { dueDate } : { items: [{ ...base.items[0], dueDate }] }) };
    const afterDue = harness(invoice, '2026-09-03T10:00');
    await afterDue.submit(/due date/i);
    assert.equal(afterDue.state.occurredAt, '2026-09-01T02:00:00.000Z');
    assert.ok(!afterDue.state.items[0].dateCorrectionHistory);
    check('manual date edit rejects a sale after its ' + dueField + ' due date without saving');
  }
  const onDueDate = harness({ ...base, dueDate: '2026-09-01T16:00:00.000Z' }, '2026-09-02T23:59');
  await onDueDate.submit();
  assert.equal(onDueDate.state.items[0].saleDate, '2026-09-02');
  check('manual date edit allows the invoice due date in store time');

  const credit = { type: 'Accounts Receivable', action: 'Credit Sale', reference: 'INV-MANUAL-1780000000000', date: '2026-09-01T02:00:00.000Z' };
  const savedCredit = structuredClone(credit);
  assert.equal(corrected.context.getMovementDate(credit).toISOString(), corrected.state.occurredAt);
  assert.equal(corrected.context.getMovementDate({ ...credit, reference: corrected.state.id }).toISOString(), corrected.state.occurredAt);
  assert.equal(corrected.context.getMovementDate({ ...credit, reference: '', relatedReference: corrected.state._pbId }).toISOString(), corrected.state.occurredAt);
  assert.equal(corrected.context.getMovementDate({ ...credit, action: 'Customer Payment' }).toISOString(), credit.date);
  assert.equal(corrected.context.getMovementDate({ ...credit, type: 'Accounts Payable' }).toISOString(), credit.date);
  assert.equal(corrected.context.getMovementDate({ ...credit, reference: 'unmatched' }).toISOString(), credit.date);
  assert.deepEqual(credit, savedCredit);
  check('AR Credit Sale uses corrected linked sale date while payments, payables and stored records retain original dates');

  const soloSource = fs.readFileSync(path.join(project, 'src/services/soloPosExpansion.js'), 'utf8');
  const voidStart = soloSource.indexOf('export function openVoidTransactionModal(');
  const voidEnd = soloSource.indexOf('export function closeVoidTransactionModal(', voidStart);
  assert.ok(voidStart >= 0 && voidEnd > voidStart);
  const voidNodes = new Map();
  const voidContext = vm.createContext({
    document: { getElementById: id => {
      if (!voidNodes.has(id)) voidNodes.set(id, { textContent: '', value: '', reset() {}, classList: { remove() {} } });
      return voidNodes.get(id);
    } }, ctx: { formatCurrency: value => String(value) },
  });
  vm.runInContext('let pendingVoidTransaction=null;\n' + soloSource.slice(voidStart, voidEnd).replace('export function', 'function') + '\nglobalThis.openVoid=openVoidTransactionModal;', voidContext);
  voidContext.openVoid({ ...base, items: [{ ...base.items[0], stockDeducted: false }] });
  assert.match(voidNodes.get('void-stock-note').textContent, /Inventory stays unchanged/);
  voidContext.openVoid(base);
  assert.match(voidNodes.get('void-stock-note').textContent, /returned to stock/);
  check('void modal accurately describes stock behavior for historical adjusted and regular sales');

  if (process.env.POS_TEST_EVIDENCE) {
    fs.mkdirSync(process.env.POS_TEST_EVIDENCE, { recursive: true });
    fs.writeFileSync(path.join(process.env.POS_TEST_EVIDENCE, 'manual-date-regression-results.json'), JSON.stringify({ noExternalIO: true, results }, null, 2));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
