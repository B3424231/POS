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

async function main(){
  fs.mkdirSync(migrationsDir,{recursive:true});
  for(const name of ['1781237000_init_pos_schema.js','1781238000_create_transaction_items.js','1784780100_add_product_and_transaction_fields.js','1784780200_enable_atomic_batches.js','1784781100_add_stock_movement_timestamp.js','1784781200_add_dual_unit_pricing.js','1784781300_allow_zero_product_stock.js','1784781500_add_transaction_discount_fields.js','1784781600_add_transaction_delivery_fee.js','1784782500_allow_decimal_inventory_quantities.js','1784782700_expand_workflow_batch_limit.js']){
    if(fs.existsSync(path.join(project,'pb_migrations',name)))fs.copyFileSync(path.join(project,'pb_migrations',name),path.join(migrationsDir,name));
  }
  cli(['migrate','up']); cli(['superuser','upsert',email,password]);
  const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
  const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));assert.notEqual(port,8090);
  await start(port);await login();
  await request('POST','/api/collections/app_users/records',{email:'batch@example.test',password,passwordConfirm:password,fullname:'Workflow Batch Tester',role:'Admin',status:'Active'});
  appAuthorization=(await request('POST','/api/collections/app_users/auth-with-password',{identity:'batch@example.test',password},'')).token;
  const methods=await request('GET','/api/collections/payment_methods/records');
  const method=methods.items[0]?.name||(await request('POST','/api/collections/payment_methods/records',{name:'Cash Payment'})).name;
  const products=await request('POST','/api/batch',{requests:Array.from({length:100},(_,i)=>({method:'POST',url:'/api/collections/products/records',body:{name:'Large Cart '+i,price:10,stock:3,unit:'piece'}}))});
  const sale=loadSaleHandler(port);
  const cart={transactionNo:'TRX-2026-BATCH-100ITEM',method,payment:1000,items:products.map(r=>({id:r.body.id,qty:1,price:10,unit:'piece'}))};
  const result=await sale(cart);
  assert.equal(result.transaction.itemsCount,100);assert.equal(result.stockResults.length,100);assert.ok(result.stockResults.every(p=>p.stock===2));
  check('100 distinct products commit all 201 checkout requests atomically');
  const retry=await sale(cart);assert.equal(retry.transaction.id,result.transaction.id);assert.ok(retry.stockResults.every(p=>p.stock===2));
  check('100-product checkout retry does not deduct stock twice');
  const loyalty=await sale({transactionNo:'TRX-2026-LOYALTY-SAVED',method,payment:50,discountAmount:5,loyaltyRedeemed:5,items:[{id:products[0].body.id,qty:1,price:10,unit:'piece'}]});
  assert.equal(loyalty.transaction.items[0].loyaltyRedeemed,5);assert.equal(loyalty.transaction.items[0].initialPayment,5);assert.equal(loyalty.transaction.items[0].initialMethod,method);
  check('Loyalty redemption and actual initial payment survive canonical checkout persistence');
  await assert.rejects(sale({transactionNo:'TRX-2026-LOYALTY-INVALID',method,payment:10,discountAmount:2,loyaltyRedeemed:5,items:[{id:products[1].body.id,qty:1,price:10,unit:'piece'}]}),/loyalty/i);
  assert.equal((await request('GET','/api/collections/products/records/'+products[1].body.id)).stock,2);
  check('Invalid redemption rejects before any inventory writes');
  const adminAuthorization = appAuthorization;
  const cashier = await request('POST','/api/collections/app_users/records', {
    email:'override-cashier@example.test', password, passwordConfirm:password,
    fullname:'Override Cashier', role:'Cashier', status:'Active',
  });
  appAuthorization = (await request('POST','/api/collections/app_users/auth-with-password', {
    identity:cashier.email, password,
  }, '')).token;
  const overrideItem = { id:products[99].body.id, qty:1, price:8, unit:'piece',
    isPriceOverridden:true, originalPrice:999, authorizedBy:'Forged Admin' };
  await assert.rejects(sale({ transactionNo:'TRX-2026-OVERRIDE-NOREASON', method, payment:8,
    items:[{ ...overrideItem, overrideReason:'  ' }] }), /reason/i);
  assert.equal((await request('GET','/api/collections/products/records/'+overrideItem.id)).stock,2);
  check('Cashier override without a reason is rejected before database writes');
  const override = await sale({ transactionNo:'TRX-2026-CASHIER-OVERRIDE', method, payment:8,
    items:[{ ...overrideItem, overrideReason:'Price match' }] });
  const auditedItem = override.transaction.items[0];
  assert.equal(auditedItem.price,8); assert.equal(auditedItem.originalPrice,10);
  assert.equal(auditedItem.overrideReason,'Price match');
  assert.equal(auditedItem.overriddenById,cashier.id);
  assert.equal(auditedItem.overriddenByRole,'Cashier');
  assert.equal(auditedItem.authorizedBy,'Cashier: Override Cashier');
  assert.ok(!Number.isNaN(Date.parse(auditedItem.overriddenAt)));
  const savedOverride = await request('GET','/api/collections/transactions/records/'+override.transaction.id);
  const savedItems = typeof savedOverride.items === 'string' ? JSON.parse(savedOverride.items) : savedOverride.items;
  assert.equal(savedItems[0].overriddenById,cashier.id);
  assert.equal(savedItems[0].overrideReason,'Price match');
  check('Cashier override persists authenticated actor, reason, timestamp and real catalog price');
  appAuthorization = adminAuthorization;
  const dbSource=fs.readFileSync(path.join(project,'src/db.js'),'utf8');const a=dbSource.indexOf('export async function executeBatch(');const b=dbSource.indexOf('// ─── TRANSACTIONS',a);
  let calls=0;const context=vm.createContext({api:async(...args)=>{calls++;return request(...args);}});
  vm.runInContext(dbSource.slice(a,b).replace('export ','')+';globalThis.execute=executeBatch;',context);
  await assert.rejects(context.execute(Array.from({length:251},()=>({method:'DELETE',url:'/api/collections/products/records/missing'}))),/250 database operations/);assert.equal(calls,0);
  check('Over-limit batch rejects before network writes');
  console.log('Verified '+passed+' workflow integration checks in disposable PocketBase.');
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;}).finally(async()=>{await stop();const relative=path.relative(os.tmpdir(),root);assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));fs.rmSync(root,{recursive:true,force:true});});
