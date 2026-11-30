// Actual main-process checkout/correction handlers against disposable PocketBase.
// Generated credentials, random loopback port, temporary migrations/data; never :8090.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');

const project = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-sale-date-integration-'));
const data = path.join(scratch, 'data');
const migrations = path.join(scratch, 'migrations');
const executable = path.join(project, 'pocketbase', 'pocketbase.exe');
const migration = '1784782800_sale_date_history.js';
const password = crypto.randomBytes(24).toString('hex');
const now = '2026-10-29T02:13:14.000Z';
const today = '2026-10-29';
let child, base, port, superToken, adminToken, cashierToken, admin;
let passed = 0;
const controls = { rejectCorrection: false, loseBatchResponse: false, loseCorrectionResponse: false };
class TestDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return new Date(now).getTime(); }
}
function section(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
function cli(args) {
  const result = spawnSync(executable, [...args, '--dir=' + data, '--migrationsDir=' + migrations], {
    windowsHide: true, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit'); child.kill(); await stopped;
  }
}
async function start() {
  let logs = '';
  child = spawn(executable, ['serve', '--http=127.0.0.1:' + port,
    '--dir=' + data, '--migrationsDir=' + migrations], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', value => { logs += value; });
  child.stderr.on('data', value => { logs += value; });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Error(logs);
    try {
      if ((await fetch(base + '/api/health', { signal: AbortSignal.timeout(500) })).ok) return;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('Disposable PocketBase did not start: ' + logs);
}
async function request(method, route, body, token = superToken) {
  assert.notEqual(new URL(base).port, '8090');
  assert.ok(route.startsWith('/api/'));
  const response = await fetch(base + route, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000),
  });
  const value = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = Error(JSON.stringify(value)); error.status = response.status; throw error;
  }
  return value;
}
async function login() {
  superToken = (await request('POST', '/api/collections/_superusers/auth-with-password', {
    identity: 'sale-date-super@example.test', password,
  }, '')).token;
}
function loadHandlers() {
  const source = fs.readFileSync(path.join(project, 'src/main.js'), 'utf8');
  const calls = [];
  const context = vm.createContext({
    console, Date: TestDate, URL, AbortSignal,
    POCKETBASE_HOST: '127.0.0.1', POCKETBASE_PORT: String(port),
    assertOwnedPocketBaseService: async () => {},
    getInternalSuperuserAuthorization: async () => superToken,
    fetch: async (url, options = {}) => {
      assert.equal(new URL(url).origin, base, 'Only the disposable database is permitted');
      calls.push({ method: options.method || 'GET', url, body: options.body });
      if (controls.rejectCorrection && options.method === 'PATCH'
        && new URL(url).pathname.startsWith('/api/collections/transactions/records/')) {
        options = { ...options, body: JSON.stringify({ ...JSON.parse(options.body), transactionNo: '' }) };
      }
      const response = await fetch(url, options);
      if (controls.loseCorrectionResponse && options.method === 'PATCH'
        && new URL(url).pathname.startsWith('/api/collections/transactions/records/')) {
        controls.loseCorrectionResponse = false;
        assert.ok(response.ok); await response.arrayBuffer(); throw Error('Injected lost correction response');
      }
      if (controls.loseBatchResponse && options.method === 'POST' && new URL(url).pathname === '/api/batch') {
        controls.loseBatchResponse = false;
        assert.ok(response.ok); await response.arrayBuffer(); throw Error('Injected lost committed response');
      }
      return response;
    },
  });
  vm.runInContext([
    section(source, 'async function readPocketBaseResponse(', 'async function registerLocalAppUser('),
    section(source, 'async function requireActiveAppUser(', 'async function listAllPocketBaseRecordIds('),
    section(source, 'function escapePocketBaseFilterString(', 'async function recordAuthenticationEvent('),
    'globalThis.handlers={completePosSale,correctSaleDate,deletePosTransaction,getPosStoreDate,validatePosCalendarDate};',
  ].join('\n'), context, { filename: 'main.js:disposable-sale-dates' });
  return { ...context.handlers, calls };
}
function check(name) { passed++; console.log('PASS ' + passed + ': ' + name); }
async function read(collection, id) { return request('GET', '/api/collections/' + collection + '/records/' + id); }
async function list(collection) { return (await request('GET', '/api/collections/' + collection + '/records?perPage=500&sort=id')).items; }
async function snapshot() {
  return Object.fromEntries(await Promise.all(['products', 'stock_movements', 'transactions', 'business_data']
    .map(async name => [name, await list(name)])));
}
const iso = value => value ? new Date(value).toISOString() : '';

async function main() {
  fs.mkdirSync(migrations, { recursive: true });
  for (const name of fs.readdirSync(path.join(project, 'pb_migrations'))) {
    if (name.endsWith('.js') && name !== migration && name !== '1784781800_seed_admin_credentials.js') {
      fs.copyFileSync(path.join(project, 'pb_migrations', name), path.join(migrations, name));
    }
  }
  cli(['migrate', 'up']); cli(['superuser', 'upsert', 'sale-date-super@example.test', password]);
  const listener = net.createServer(); listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  port = listener.address().port; await new Promise(resolve => listener.close(resolve));
  assert.notEqual(port, 8090); base = 'http://127.0.0.1:' + port;
  await start(); await login();

  const legacyUnknown = await request('POST', '/api/collections/transactions/records', {
    transactionNo: 'TRX-2026-LEGACY-UNKNOWN', occurredAt: '2026-09-01T00:00:00Z',
    items: [{ id: 'aaaaaaaaaaaaaaa', qty: 1, price: 1 }], status: 'Completed',
  });
  const legacySchema = await request('GET', '/api/collections/transactions');
  await request('PATCH', '/api/collections/transactions', {
    fields: [...legacySchema.fields, { name: 'created', type: 'date' }],
  });
  const legacyKnown = await request('POST', '/api/collections/transactions/records', {
    transactionNo: 'TRX-2026-LEGACY-KNOWN', occurredAt: '2026-09-01T00:00:00Z',
    created: '2026-10-01T03:04:05Z', status: 'Completed', total: 10, payment: 7, method: 'Cash',
    items: [{ id: 'aaaaaaaaaaaaaaa', qty: 1, price: 1 }],
  });
  await stop();
  fs.copyFileSync(path.join(project, 'pb_migrations', migration), path.join(migrations, migration));
  cli(['migrate', 'up']); await start(); await login();
  assert.equal((await read('transactions', legacyUnknown.id)).recordedAt, '');
  assert.equal(iso((await read('transactions', legacyKnown.id)).recordedAt), '2026-10-01T03:04:05.000Z');
  const schema = await request('GET', '/api/collections/transactions');
  assert.ok(schema.fields.some(field => field.name === 'recordedAt' && field.type === 'date'));
  assert.ok(schema.fields.some(field => field.name === 'paymentReceivedAt' && field.type === 'date'));
  check('Migration preserves legacy sale dates, backfills only known created timestamps, and leaves unknown entry dates empty');

  admin = await request('POST', '/api/collections/app_users/records', {
    email: 'sale-date-admin@example.test', password, passwordConfirm: password,
    fullname: 'Sale Date Admin', role: 'Admin', status: 'Active',
  });
  const cashier = await request('POST', '/api/collections/app_users/records', {
    email: 'sale-date-cashier@example.test', password, passwordConfirm: password,
    fullname: 'Sale Date Cashier', role: 'Cashier', status: 'Active',
  });
  adminToken = (await request('POST', '/api/collections/app_users/auth-with-password', { identity: admin.email, password }, '')).token;
  cashierToken = (await request('POST', '/api/collections/app_users/auth-with-password', { identity: cashier.email, password }, '')).token;
  await request('POST', '/api/collections/payment_methods/records', { name: 'Historical Cash', normalizedName: 'historical cash' });
  const product = await request('POST', '/api/collections/products/records', { name: 'Historical Product', price: 10, stock: 10, unit: 'piece' });
  await request('POST', '/api/collections/business_data/records', {
    key: 'cashShiftsRecordsV1', value: [{ id: 'SHIFT-TEST', status: 'Open', expectedCash: 777 }], schemaVersion: 1, revision: 1,
  });
  await request('POST', '/api/collections/business_data/records', {
    key: 'cashDrawerEventsV1', value: [{ id: 'DRAWER-TEST', amount: 777 }], schemaVersion: 1, revision: 1,
  });
  const handlers = loadHandlers();
  const { completePosSale: sale, correctSaleDate: correct, deletePosTransaction: remove } = handlers;
  assert.equal(handlers.getPosStoreDate('2026-10-28T16:00:00Z'), today);
  assert.throws(() => handlers.validatePosCalendarDate('2026-02-30'), /calendar date/);
  const baseSale = {
    transactionNo: 'TRX-2026-HISTORICAL-01', customer: 'Date QA', method: 'Historical Cash',
    saleDate: '2026-09-01', payment: 5, dueDate: '2026-09-10', shiftId: 'SHIFT-TEST',
    items: [{ id: product.id, qty: 2, price: 10, unit: 'piece' }],
  };
  const before = await snapshot();
  const historical = (await sale({ authToken: adminToken, transaction: baseSale })).transaction;
  assert.equal(iso(historical.occurredAt), '2026-08-31T16:00:00.000Z');
  assert.equal(iso(historical.recordedAt), now);
  assert.equal(iso(historical.paymentReceivedAt), '2026-08-31T16:00:00.000Z');
  assert.equal(iso(historical.dueDate), '2026-09-09T16:00:00.000Z');
  assert.equal(historical.items[0].saleDate, '2026-09-01');
  assert.equal(historical.items[0].paymentReceivedToday, false);
  assert.equal(historical.items[0].stockDeducted, true);
  assert.ok(!historical.items[0].shiftId && !historical.shiftId);
  assert.equal((await read('products', product.id)).stock, 8);
  assert.equal((await list('stock_movements')).length, before.stock_movements.length + 1);
  assert.deepEqual(await list('business_data'), before.business_data);
  check('Admin historical sale saves separate sale, entry, initial payment and overdue due dates; deducts stock once and excludes today drawer');

  const committed = await snapshot();
  const retry = await sale({ authToken: adminToken, transaction: baseSale });
  assert.equal(retry.transaction.id, historical.id); assert.equal(retry.recovered, true);
  assert.deepEqual(await snapshot(), committed);
  for (const change of [{ saleDate: '2026-09-02' }, { paymentReceivedToday: true }, { stockAlreadyAdjusted: true }]) {
    await assert.rejects(sale({ authToken: adminToken, transaction: { ...baseSale, ...change } }), /different sale/);
  }
  assert.deepEqual(await snapshot(), committed);
  check('Identical retry recovers without writes and changed historical date, payment timing, or stock flag cannot reuse its number');

  for (const change of [{ saleDate: '2026-10-30' }, { saleDate: '2026-02-30' }, { saleDate: '' }, { dueDate: '2026-08-31' }, { dueDate: '2026-02-30' }]) {
    await assert.rejects(sale({ authToken: adminToken, transaction: { ...baseSale, transactionNo: 'TRX-2026-INVALID-DATE', ...change } }));
  }
  await assert.rejects(sale({ authToken: cashierToken, transaction: { ...baseSale, transactionNo: 'TRX-2026-CASHIER-OLD' } }), /Admin/);
  await assert.rejects(sale({ authToken: cashierToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-CASHIER-STOCK', saleDate: today, stockAlreadyAdjusted: true,
  } }), /Admin/);
  assert.deepEqual(await snapshot(), committed);
  check('Cashier backdating, future/malformed dates, due-before-sale dates and unauthorized stock bypasses reject without writes');

  const current = (await sale({ authToken: cashierToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-CASHIER-TODAY', saleDate: today,
    payment: 25, dueDate: '', items: [{ id: product.id, qty: 1, price: 10, unit: 'piece' }],
  } })).transaction;
  assert.equal(iso(current.occurredAt), now); assert.equal(iso(current.recordedAt), now);
  assert.equal(iso(current.paymentReceivedAt), now); assert.equal(current.items[0].initialPayment, 10);
  assert.equal(current.items[0].shiftId, 'SHIFT-TEST');
  check('Cashier today checkout preserves current sale/payment timing and clamps initial cash to actual sale value');

  const pastPaidNow = (await sale({ authToken: adminToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-HISTORICAL-PAIDNOW', paymentReceivedToday: true,
  } })).transaction;
  assert.equal(iso(pastPaidNow.paymentReceivedAt), now); assert.equal(pastPaidNow.items[0].shiftId, 'SHIFT-TEST');
  check('Historical payment explicitly received today retains the current shift and today payment timestamp');

  const beforeAdjusted = await snapshot();
  const alreadyAdjusted = (await sale({ authToken: adminToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-HISTORICAL-ADJUSTED', stockAlreadyAdjusted: true,
    items: [{ id: product.id, qty: 100, price: 10, unit: 'piece' }],
  } })).transaction;
  assert.equal(alreadyAdjusted.items[0].stockDeducted, false);
  assert.deepEqual(await list('products'), beforeAdjusted.products);
  assert.deepEqual(await list('stock_movements'), beforeAdjusted.stock_movements);
  const adjustedRetry = await sale({ authToken: adminToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-HISTORICAL-ADJUSTED', stockAlreadyAdjusted: true,
    items: [{ id: product.id, qty: 100, price: 10, unit: 'piece' }],
  } });
  assert.equal(adjustedRetry.transaction.id, alreadyAdjusted.id);
  await remove({ authToken: adminToken, transactionId: alreadyAdjusted.id });
  assert.deepEqual(await list('products'), beforeAdjusted.products);
  assert.deepEqual(await list('stock_movements'), beforeAdjusted.stock_movements);
  check('Already adjusted historical stock permits older quantities, skips stock/movement writes, retries safely and does not restock on delete');

  await request('PATCH', '/api/collections/transactions/records/' + historical.id, { receiptHtml: '<p>Old date</p>' });
  const beforeCorrection = await snapshot();
  await assert.rejects(correct({ authToken: cashierToken, transactionId: historical.id, saleDate: '2026-09-02', reason: 'No role' }), /Admin/);
  await assert.rejects(correct({ authToken: adminToken, transactionId: historical.id, saleDate: '2026-10-30', reason: 'Future' }), /future/);
  await assert.rejects(correct({ authToken: adminToken, transactionId: historical.id, saleDate: '2026-09-11', reason: 'After due' }), /due date/);
  await assert.rejects(correct({ authToken: adminToken, transactionId: historical.id, saleDate: '2026-09-02', reason: ' ' }), /reason/);
  controls.rejectCorrection = true;
  await assert.rejects(correct({ authToken: adminToken, transactionId: historical.id, saleDate: '2026-09-02', reason: 'Receipt book date' }));
  controls.rejectCorrection = false;
  assert.deepEqual(await snapshot(), beforeCorrection);
  check('Correction authorization/date/reason validation and a real PocketBase rejection preserve both transaction and audit atomically');

  const callStart = handlers.calls.length;
  const corrected = (await correct({ authToken: adminToken, transactionId: historical.id, saleDate: '2026-09-02', reason: 'Receipt book date' })).transaction;
  const original = beforeCorrection.transactions.find(record => record.id === historical.id);
  assert.deepEqual(corrected.items[0].dateCorrectionHistory, [{
    oldDate: '2026-09-01', newDate: '2026-09-02', changedAt: now,
    changedBy: admin.fullname, changedById: admin.id, reason: 'Receipt book date',
  }]);
  assert.equal(iso(corrected.occurredAt), '2026-09-01T16:00:00.000Z');
  assert.equal(iso(corrected.recordedAt), now); assert.equal(iso(corrected.paymentReceivedAt), iso(original.paymentReceivedAt));
  assert.equal(corrected.receiptHtml, '');
  const expected = structuredClone(original);
  Object.assign(expected, { occurredAt: corrected.occurredAt, receiptHtml: '', items: corrected.items });
  assert.deepEqual(JSON.parse(JSON.stringify(corrected)), expected);
  const afterCorrection = await snapshot();
  for (const name of ['products', 'stock_movements', 'business_data']) assert.deepEqual(afterCorrection[name], beforeCorrection[name]);
  const mutations = handlers.calls.slice(callStart).filter(call => ['PATCH', 'POST', 'DELETE'].includes(call.method)
    && !call.url.endsWith('/auth-refresh'));
  assert.equal(mutations.length, 1); assert.equal(mutations[0].method, 'PATCH');
  check('Successful correction changes only sale date, receipt cache and same-record audit; preserves entry/payment dates, all amounts, stock and drawer');

  controls.loseCorrectionResponse = true;
  const beforeLostCorrection = await snapshot();
  const correctionCallStart = handlers.calls.length;
  const correctionRequest = { authToken: adminToken, transactionId: historical.id,
    saleDate: '2026-09-03', reason: 'Verified receipt date after response loss' };
  const recoveredCorrection = await correct(correctionRequest);
  assert.equal(recoveredCorrection.recovered, true);
  assert.equal(recoveredCorrection.transaction.items[0].dateCorrectionHistory.length, 2);
  const afterLostCorrection = await snapshot();
  const retriedCorrection = await correct(correctionRequest);
  assert.equal(retriedCorrection.recovered, true);
  assert.equal(retriedCorrection.transaction.items[0].dateCorrectionHistory.length, 2);
  assert.deepEqual(await snapshot(), afterLostCorrection);
  for (const name of ['products', 'stock_movements', 'business_data']) {
    assert.deepEqual(afterLostCorrection[name], beforeLostCorrection[name]);
  }
  assert.equal(iso(recoveredCorrection.transaction.paymentReceivedAt), iso(original.paymentReceivedAt));
  assert.equal(iso(recoveredCorrection.transaction.recordedAt), iso(original.recordedAt));
  assert.equal(handlers.calls.slice(correctionCallStart).filter(call => call.method === 'PATCH').length, 1);
  await assert.rejects(correct({ ...correctionRequest, reason: 'Unrelated same date correction' }), /different sale date/);
  check('Lost committed correction response recovers exact audit and a repeated identical request succeeds without another PATCH or audit');

  const unknownCorrection = (await correct({ authToken: adminToken, transactionId: legacyUnknown.id,
    saleDate: '2026-09-02', reason: 'Legacy receipt correction' })).transaction;
  assert.equal(unknownCorrection.recordedAt, ''); assert.ok(!unknownCorrection.items[0].recordedAt);
  assert.equal(unknownCorrection.paymentReceivedAt, ''); assert.ok(!unknownCorrection.items[0].paymentReceivedAt);
  check('Correcting a legacy sale with unknown entry date does not fabricate Recorded On');

  const legacyPaidCorrection = (await correct({ authToken: adminToken, transactionId: legacyKnown.id,
    saleDate: '2026-09-02', reason: 'Legacy paid receipt correction' })).transaction;
  assert.equal(iso(legacyPaidCorrection.paymentReceivedAt), iso(legacyKnown.occurredAt));
  assert.equal(legacyPaidCorrection.items[0].paymentReceivedAt, iso(legacyKnown.occurredAt));
  assert.equal(iso(legacyPaidCorrection.recordedAt), '2026-10-01T03:04:05.000Z');
  const secondLegacyCorrection = (await correct({ authToken: adminToken, transactionId: legacyKnown.id,
    saleDate: '2026-09-03', reason: 'Second legacy receipt correction' })).transaction;
  assert.equal(iso(secondLegacyCorrection.paymentReceivedAt), iso(legacyKnown.occurredAt));
  assert.equal(secondLegacyCorrection.items[0].paymentReceivedAt, iso(legacyKnown.occurredAt));
  assert.equal(secondLegacyCorrection.payment, 7); assert.equal(secondLegacyCorrection.total, 10);
  assert.deepEqual(secondLegacyCorrection.items[0].dateCorrectionHistory.map(entry => [entry.oldDate, entry.newDate]),
    [['2026-09-01', '2026-09-02'], ['2026-09-02', '2026-09-03']]);
  check('Legacy initial payment date is snapshotted before correction and remains fixed through successive audited corrections');

  const unpaid = (await sale({ authToken: adminToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-HISTORICAL-UNPAID', payment: 0,
    stockAlreadyAdjusted: true,
  } })).transaction;
  assert.equal(unpaid.paymentReceivedAt, ''); assert.equal(unpaid.items[0].paymentReceivedAt, '');
  const unpaidCorrected = (await correct({ authToken: adminToken, transactionId: unpaid.id,
    saleDate: '2026-09-02', reason: 'Unpaid receipt correction' })).transaction;
  assert.equal(unpaidCorrected.paymentReceivedAt, ''); assert.equal(unpaidCorrected.items[0].paymentReceivedAt, '');
  const paidLater = await request('POST', '/api/collections/transactions/records', {
    transactionNo: 'TRX-2026-LEGACY-PAID-LATER', occurredAt: '2026-09-01T00:00:00Z',
    total: 10, payment: 10, items: [{ id: product.id, qty: 1, price: 10, initialPayment: 0 }],
  });
  const paidLaterCorrected = (await correct({ authToken: adminToken, transactionId: paidLater.id,
    saleDate: '2026-09-02', reason: 'Initially unpaid receipt correction' })).transaction;
  assert.equal(paidLaterCorrected.paymentReceivedAt, ''); assert.ok(!paidLaterCorrected.items[0].paymentReceivedAt);
  const unknownCashDate = await request('POST', '/api/collections/transactions/records', {
    transactionNo: 'TRX-2026-LEGACY-UNKNOWN-CASH', total: 10, payment: 10,
    items: [{ id: product.id, qty: 1, price: 10 }],
  });
  const unknownCashCorrected = (await correct({ authToken: adminToken, transactionId: unknownCashDate.id,
    saleDate: '2026-09-02', reason: 'Manual legacy receipt correction' })).transaction;
  assert.equal(unknownCashCorrected.paymentReceivedAt, ''); assert.ok(!unknownCashCorrected.items[0].paymentReceivedAt);
  check('Unpaid, initially unpaid later-collected, and unknown legacy cash dates stay empty through sale date correction');

  const legacyDue = await request('POST', '/api/collections/transactions/records', {
    transactionNo: 'TRX-2026-LEGACY-ITEM-DUE', occurredAt: '2026-09-01T00:00:00Z',
    total: 10, payment: 0, items: [{ id: product.id, qty: 1, price: 10, dueDate: '2026-09-01T16:00:00Z' }],
  });
  await assert.rejects(correct({ authToken: adminToken, transactionId: legacyDue.id,
    saleDate: '2026-09-03', reason: 'After legacy item due date' }), /due date/);
  assert.deepEqual(await read('transactions', legacyDue.id), legacyDue);
  const onLegacyDue = (await correct({ authToken: adminToken, transactionId: legacyDue.id,
    saleDate: '2026-09-02', reason: 'On legacy item due date' })).transaction;
  assert.equal(onLegacyDue.items[0].saleDate, '2026-09-02');
  check('Legacy item due dates reject a later sale date and allow the due day in store time');

  controls.loseBatchResponse = true;
  const beforeLost = await list('stock_movements');
  const recovered = await sale({ authToken: adminToken, transaction: {
    ...baseSale, transactionNo: 'TRX-2026-HISTORICAL-LOST', items: [{ id: product.id, qty: 1, price: 10, unit: 'piece' }],
  } });
  assert.equal(recovered.recovered, true);
  assert.equal((await list('stock_movements')).length, beforeLost.length + 1);
  check('Lost successful historical batch response recovers the committed sale without duplicate stock deduction');

  const beforeRoleChange = await snapshot();
  await request('PATCH', '/api/collections/app_users/records/' + admin.id, { role: 'Cashier' });
  await assert.rejects(correct({ authToken: adminToken, transactionId: historical.id, saleDate: '2026-09-03', reason: 'Stale role' }), /Admin/);
  await assert.rejects(sale({ authToken: adminToken, transaction: { ...baseSale, transactionNo: 'TRX-2026-STALE-ADMIN' } }), /Admin/);
  assert.deepEqual(await snapshot(), beforeRoleChange);
  check('Refreshed persisted role rejects a stale Admin token after demotion');

  const persisted = await snapshot(); await stop(); cli(['migrate', 'up']); await start(); await login();
  assert.deepEqual(await snapshot(), persisted);
  check('Restart and repeat migration preserve corrected dates, immutable entry/payment timestamps, audit and balances');
  console.log('Verified ' + passed + ' sale date integration checks against disposable PocketBase.');
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; }).finally(async () => {
  await stop();
  const relative = path.relative(os.tmpdir(), scratch);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  fs.rmSync(scratch, { recursive: true, force: true });
});
