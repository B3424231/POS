// Run with: node scripts/test-decimal-inventory-quantities.cjs
// Uses a disposable database, random loopback port, and generated test accounts.
// Never opens the installed application's database or sends requests to :8090.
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
const migrationName = '1784782500_allow_decimal_inventory_quantities.js';
const migrationFile = process.env.POS_TEST_MIGRATION
  || path.join(project, 'pb_migrations', migrationName);
const executable = path.join(project, 'pocketbase', 'pocketbase.exe');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-decimal-regression-'));
const dataDir = path.join(root, 'data');
const migrationsDir = path.join(root, 'migrations');
const password = crypto.randomBytes(24).toString('hex');
const email = 'decimal-regression@example.test';
let child;
let childLogs = '';
let base;
let authorization;
let appAuthorization;
let passed = 0;

function cli(args) {
  const result = spawnSync(executable, [
    ...args, `--dir=${dataDir}`, `--migrationsDir=${migrationsDir}`,
  ], { windowsHide: true, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
}

async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'exit');
  child.kill();
  await closed;
}

async function start(port) {
  childLogs = '';
  child = spawn(executable, [
    'serve', `--http=127.0.0.1:${port}`, `--dir=${dataDir}`,
    `--migrationsDir=${migrationsDir}`,
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { childLogs += data; });
  child.stderr.on('data', data => { childLogs += data; });
  base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(childLogs);
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return;
    } catch (_) { /* Wait only for the isolated service. */ }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Test database did not start: ${childLogs}`);
}

async function request(method, route, body, token = authorization) {
  assert.ok(route.startsWith('/api/'));
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(JSON.stringify(result));
    error.status = response.status;
    throw error;
  }
  return result;
}

async function login() {
  const result = await request('POST', '/api/collections/_superusers/auth-with-password', {
    identity: email, password,
  }, '');
  authorization = result.token;
}

async function schema() {
  const result = {};
  for (const name of ['products', 'stock_movements', 'transaction_items', 'transactions']) {
    result[name] = await request('GET', `/api/collections/${name}`);
  }
  return result;
}

async function counts() {
  const result = {};
  for (const name of ['stock_movements', 'transactions']) {
    result[name] = (await request('GET', `/api/collections/${name}/records?perPage=1`)).totalItems;
  }
  return result;
}

function check(message) {
  passed += 1;
  console.log(`PASS ${passed}: ${message}`);
}

function loadSaleHandler(port) {
  // Execute the actual checkout calculation and batch handler from main.js.
  // Replace only Electron/service ownership and authentication plumbing.
  const source = fs.readFileSync(path.join(project, 'src', 'main.js'), 'utf8');
  const helperStart = source.indexOf('async function readPocketBaseResponse(');
  const helperEnd = source.indexOf('async function registerLocalAppUser(', helperStart);
  const saleStart = source.indexOf('function escapePocketBaseFilterString(');
  const saleEnd = source.indexOf('async function deletePosTransaction(', saleStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart && saleStart >= 0 && saleEnd > saleStart);
  const context = vm.createContext({
    console, URL, AbortSignal,
    POCKETBASE_HOST: '127.0.0.1', POCKETBASE_PORT: String(port),
    fetch: (url, options) => {
      assert.equal(new URL(url).origin, base, 'Checkout must only use the isolated database');
      return fetch(url, options);
    },
    assertOwnedPocketBaseService: async () => {},
    requireActiveAppUser: async token => {
      assert.equal(token, appAuthorization);
      const result = await request('POST', '/api/collections/app_users/auth-refresh', {}, token);
      assert.equal(result.record.status, 'Active');
      return result.record;
    },
    getInternalSuperuserAuthorization: async () => authorization,
    fetchPocketBaseJson: route => request('GET', route),
  });
  vm.runInContext(
    source.slice(helperStart, helperEnd) + '\n' + source.slice(saleStart, saleEnd)
      + '\nglobalThis.sale = completePosSale;', context,
    { filename: 'main.js:isolated-checkout' },
  );
  return transaction => context.sale({ authToken: appAuthorization, transaction });
}

async function main() {
  fs.mkdirSync(migrationsDir, { recursive: true });
  const bootstrapMigrations = [
    '1781237000_init_pos_schema.js',
    '1781238000_create_transaction_items.js',
    '1784780100_add_product_and_transaction_fields.js',
    '1784780200_enable_atomic_batches.js',
    '1784781100_add_stock_movement_timestamp.js',
    '1784781200_add_dual_unit_pricing.js',
    '1784781300_allow_zero_product_stock.js',
    '1784781500_add_transaction_discount_fields.js',
    '1784781600_add_transaction_delivery_fee.js',
  ];
  for (const name of bootstrapMigrations) {
    fs.copyFileSync(path.join(project, 'pb_migrations', name), path.join(migrationsDir, name));
  }
  // Reproduce the integer-only flags observed on existing installations.
  fs.writeFileSync(path.join(migrationsDir, '1784782450_legacy_integer_fixture.js'), `
migrate((app) => {
  for (const [name, fields] of Object.entries({
    products: ['stock', 'reorderLevel'], stock_movements: ['qty'], transaction_items: ['qty'],
  })) {
    const collection = app.findCollectionByNameOrId(name);
    for (const field of fields) collection.fields.getByName(field).onlyInt = true;
    app.save(collection);
  }
}, (app) => {});
`);
  cli(['migrate', 'up']);
  cli(['superuser', 'upsert', email, password]);
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  assert.notEqual(port, 8090);
  await start(port);
  await login();
  await request('POST', '/api/collections/app_users/records', {
    email: 'test-cashier@example.test', password, passwordConfirm: password,
    fullname: 'Regression Cashier', role: 'Cashier', status: 'Active',
  });
  appAuthorization = (await request('POST', '/api/collections/app_users/auth-with-password', {
    identity: 'test-cashier@example.test', password,
  }, '')).token;
  const methods = await request('GET', '/api/collections/payment_methods/records');
  const method = methods.items[0]?.name || (await request('POST', '/api/collections/payment_methods/records', {
    name: 'Cash Payment',
  })).name;
  const product = await request('POST', '/api/collections/products/records', {
    name: 'Welding Rod Regression', price: 185, unit: 'kg', stock: 1,
  });
  const initialSchema = await schema();
  const beforeCounts = await counts();
  const fractionalProduct = {
    name: 'Fractional Box Regression', price: 200, piecePrice: 2,
    kgPerPiece: 0.01, unit: 'Box', stock: 0.112, reorderLevel: 0.05,
  };
  await assert.rejects(request('POST', '/api/collections/products/records', fractionalProduct),
    error => error.status === 400 && /Decimal numbers are not allowed/i.test(error.message));
  check('Reproduced decimal stock rejection for 0.112 Box');
  const sale = loadSaleHandler(port);
  const halfKg = {
    transactionNo: 'TRX-2026-DECIMAL-00001', method,
    payment: 92.5, items: [{ id: product.id, qty: 0.5, price: 185, unit: 'kg' }],
  };
  await assert.rejects(sale(halfKg), /Batch transaction failed/i);
  assert.equal((await request('GET', `/api/collections/products/records/${product.id}`)).stock, 1);
  assert.deepEqual(await counts(), beforeCounts);
  check('Reproduced 0.5 kg checkout failure with no partial stock or sale writes');
  await stop();
  fs.copyFileSync(migrationFile, path.join(migrationsDir, migrationName));
  cli(['migrate', 'up']);
  await start(port);
  await login();
  const updatedSchema = await schema();
  const changedFields = { products: ['stock', 'reorderLevel'], stock_movements: ['qty'], transaction_items: ['qty'] };
  for (const name of Object.keys(initialSchema)) {
    const expected = structuredClone(initialSchema[name]);
    for (const field of expected.fields) {
      if (changedFields[name]?.includes(field.name)) field.onlyInt = false;
    }
    delete expected.updated;
    const actual = structuredClone(updatedSchema[name]);
    delete actual.updated;
    assert.deepEqual(actual, expected, `Unexpected schema change in ${name}`);
  }
  assert.equal((await request('GET', `/api/collections/products/records/${product.id}`)).stock, 1);
  assert.deepEqual(await counts(), beforeCounts);
  check('Migration changes only quantity integer flags and preserves existing data and rules');
  const box = await request('POST', '/api/collections/products/records', fractionalProduct);
  assert.equal(box.stock, 0.112);
  assert.equal(box.reorderLevel, 0.05);
  check('0.112 Box product and fractional reorder threshold save successfully');
  const completed = await sale(halfKg);
  assert.equal(completed.transaction.total, 92.5);
  assert.equal(completed.transaction.itemsCount, 1);
  assert.equal(completed.transaction.items[0].qty, 0.5);
  assert.equal(completed.stockResults[0].stock, 0.5);
  const movement = await request('GET', '/api/collections/stock_movements/records');
  assert.equal(movement.items[0].qty, 0.5);
  check('Actual checkout saves 0.5 kg at PHP185 as PHP92.50 with a fractional stock movement');
  const afterSaleCounts = await counts();
  const retry = await sale(halfKg);
  assert.equal(retry.transaction.id, completed.transaction.id);
  assert.deepEqual(await counts(), afterSaleCounts);
  assert.equal((await request('GET', `/api/collections/products/records/${product.id}`)).stock, 0.5);
  check('Retrying the same checkout does not duplicate the sale or decrement stock twice');
  const looseSale = await sale({
    transactionNo: 'TRX-2026-DECIMAL-00002', method, payment: 6,
    items: [{ id: box.id, qty: 3, price: 2, unit: 'piece' }],
  });
  assert.equal(looseSale.transaction.items[0].stockQty, 0.03);
  assert.equal(looseSale.stockResults[0].stock, 0.082);
  check('Three loose pieces deduct 0.03 Box from 0.112 Box, leaving 0.082 Box');
  await sale({ ...halfKg, transactionNo: 'TRX-2026-DECIMAL-00003' });
  assert.equal((await request('GET', `/api/collections/products/records/${product.id}`)).stock, 0);
  const beforeFailure = await counts();
  await assert.rejects(sale({ ...halfKg, transactionNo: 'TRX-2026-DECIMAL-00004' }), /Insufficient stock/i);
  assert.deepEqual(await counts(), beforeFailure);
  check('Exact depletion reaches zero; insufficient stock still rejects checkout without writes');
  await assert.rejects(request('PATCH', `/api/collections/products/records/${box.id}`, { stock: -0.001 }),
    error => error.status === 400);
  const whole = await request('POST', '/api/collections/products/records', {
    name: 'Whole Piece Regression', stock: 2, price: 10, unit: 'piece',
  });
  const wholeSale = await sale({
    transactionNo: 'TRX-2026-DECIMAL-00005', method, payment: 10,
    items: [{ id: whole.id, qty: 1, price: 10, unit: 'piece' }],
  });
  assert.equal(wholeSale.stockResults[0].stock, 1);
  check('Negative inventory remains invalid and whole-piece sales continue working');
  const item = await request('POST', '/api/collections/transaction_items/records', {
    transactionId: completed.transaction.id, productId: product.id,
    productName: product.name, qty: 0.125, price: 185, subtotal: 23.13,
  });
  assert.equal(item.qty, 0.125);
  check('Legacy transaction-item records accept fractional quantities');
  const finalCounts = await counts();
  await stop();
  cli(['migrate', 'up']);
  await start(port);
  await login();
  assert.deepEqual(await counts(), finalCounts);
  assert.equal((await request('GET', `/api/collections/products/records/${box.id}`)).stock, 0.082);
  assert.equal((await request('GET', '/api/collections/transactions')).fields.find(f => f.name === 'itemsCount').onlyInt, true);
  check('Restart and repeated migration preserve fractional balances, sales, and integer line counts');
  const dbSource = fs.readFileSync(path.join(project, 'src/db.js'), 'utf8');
  const batchStart = dbSource.indexOf('export async function executeBatch(');
  const batchEnd = dbSource.indexOf('// ─── TRANSACTIONS', batchStart);
  const batchContext = vm.createContext({ api: request });
  vm.runInContext(dbSource.slice(batchStart, batchEnd).replace('export ', '') + '\nglobalThis.execute = executeBatch;', batchContext);
  const productsBeforeBatch = (await request('GET', '/api/collections/products/records?perPage=1')).totalItems;
  const requests = Array.from({ length: 26 }, (_, index) => ({
    method: 'POST', url: '/api/collections/products/records',
    body: { name: 'Atomic inventory batch ' + index, price: 10, stock: index === 25 ? -1 : 1, unit: 'piece' },
  }));
  await assert.rejects(batchContext.execute(requests));
  assert.equal((await request('GET', '/api/collections/products/records?perPage=1')).totalItems, productsBeforeBatch,
    'A later failed request must roll back the entire inventory batch');
  check('A failure after 25 inventory writes rolls back the entire batch');
  requests[25].body.stock = 1;
  const savedBatch = await batchContext.execute(requests);
  assert.equal(savedBatch.length, 26);
  assert.equal((await request('GET', '/api/collections/products/records?perPage=1')).totalItems, productsBeforeBatch + 26);
  check('A valid 26-request batch commits all records together');
  await assert.rejects(batchContext.execute(Array.from({length: 251}, () => requests[0])), /250 database operations/);
  assert.equal((await request('GET', '/api/collections/products/records?perPage=1')).totalItems, productsBeforeBatch + 26);
  check('Oversized batches reject before any writes occur');

  console.log(`Verified ${passed} checks against PocketBase using an isolated database.`);
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  await stop();
  // root comes directly from mkdtemp under the OS temp directory.
  const relative = path.relative(os.tmpdir(), root);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  fs.rmSync(root, { recursive: true, force: true });
});
