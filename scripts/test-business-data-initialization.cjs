// Exercises the real startup loader with missing and existing ledgers; no external IO.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../src/renderer.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const readonly = ['accountsReceivableMetaOverridesV1', 'receivingInventoryRecordsV2',
  'supplierDirectoryRecordsV2', 'accountsPayableVouchersV1', 'reportMovementRecordsV1'];
async function run(role, existing = false) {
  const writes = [], cache = new Map();
  const c = vm.createContext({
    console, Date, Promise, dbReady: true, businessDataHydrated: false,
    EXPENSES_STORAGE_KEY: 'posExpensesV1', PRODUCT_IMAGE_STORAGE_KEY: 'posProductImages',
    businessDataCache: cache, businessDataRecordIds: new Map(), businessDataRevisions: new Map(), businessDataDirtyKeys: new Set(),
    db: { isAuthenticated: () => true, getAuthUser: () => ({ role }),
      getBusinessData: async key => existing ? { id: key, revision: 2, value: [{ marker: key }] } : null,
      saveBusinessData: async (key, value) => { writes.push(key); return { id: key, revision: 1 }; } },
    currentUser: { username: 'test' }, cloneJsonValue: value => structuredClone(value),
    localStorage: { getItem: () => null, removeItem() {} }, applyHydratedBusinessDataState() {}, showNotice() {},
  });
  vm.runInContext(section('const BUSINESS_DATASET_KEYS =', 'const businessDataCache =')
    + section('async function loadBusinessDataFromDB(', 'function syncCustomersFromTransactions(')
    + '\nglobalThis.load=loadBusinessDataFromDB;', c);
  await c.load();
  assert.equal(c.businessDataHydrated, true);
  return { writes, cache };
}
(async () => {
  const cashier = await run('Cashier');
  assert.equal(cashier.writes.length, 8);
  for (const key of readonly) { assert.ok(!cashier.writes.includes(key)); assert.ok(cashier.cache.has(key)); }
  console.log('PASS Cashier initializes writable operational datasets without creating Admin ledgers');
  const admin = await run('Admin');
  assert.equal(admin.writes.length, 13);
  for (const key of readonly) assert.ok(admin.writes.includes(key));
  console.log('PASS Admin still initializes all missing datasets');
  const saved = await run('Cashier', true);
  assert.equal(saved.writes.length, 0);
  for (const key of readonly) assert.equal(saved.cache.get(key)[0].marker, key);
  console.log('PASS Cashier retains saved read-only ledger content without writes');
})().catch(error => { console.error(error); process.exitCode = 1; });
