import fs from 'fs';
import path from 'path';
import assert from 'assert';
import vm from 'node:vm';

console.log('================================================================');
console.log('  TESTING STOCK AUDIT TRAIL SCOPE & STOCK ADDITION RECOGNITION  ');
console.log('================================================================\n');

const cwd = process.cwd();
const invHtml = fs.readFileSync(path.join(cwd, 'src', 'screens', 'inventory', 'inventory.html'), 'utf8');
const invCss = fs.readFileSync(path.join(cwd, 'src', 'screens', 'inventory', 'inventory.css'), 'utf8');
const rendererJs = fs.readFileSync(path.join(cwd, 'src', 'renderer.js'), 'utf8');

// 1. Check HTML markup for Stock Audit Trail scope toggle buttons
console.log('1. Checking inventory.html for scope toggle buttons...');
assert.ok(invHtml.includes('id="inv-audit-scope-toggle"'), 'inv-audit-scope-toggle container must exist');
assert.ok(invHtml.includes('id="inv-audit-scope-all"'), 'inv-audit-scope-all button must exist');
assert.ok(invHtml.includes('id="inv-audit-scope-selected"'), 'inv-audit-scope-selected button must exist');
console.log('  [PASS] inventory.html scope toggle markup verified.');

// 2. Check CSS rules for toggle and adjust types
console.log('\n2. Checking inventory.css for scope toggle and adjust styles...');
assert.ok(invCss.includes('.inv-audit-scope-toggle'), '.inv-audit-scope-toggle rule must exist');
assert.ok(invCss.includes('.inv-audit-scope-btn'), '.inv-audit-scope-btn rule must exist');
assert.ok(invCss.includes('.inv-audit-scope-btn.active'), '.inv-audit-scope-btn.active rule must exist');
assert.ok(invCss.includes('.inv-movement-icon--adjust'), '.inv-movement-icon--adjust rule must exist');
assert.ok(invCss.includes('.inv-movement-qty--adjust'), '.inv-movement-qty--adjust rule must exist');
console.log('  [PASS] inventory.css styles verified.');

// 3. Check renderer.js implementation
console.log('\n3. Checking renderer.js scope logic and product selection sync...');
assert.ok(rendererJs.includes('let inventoryAuditScope ='), 'inventoryAuditScope state variable must be declared');
assert.ok(rendererJs.includes('inventoryAuditScope === \'selected\''), 'renderInventoryMovements must check selected scope');
assert.ok(rendererJs.includes('selectedInventoryProductId = prod.id;'), 'selectedInventoryProductId must be updated on stock adjustment');
assert.ok(rendererJs.includes('inv-audit-scope-all'), 'renderer.js must wire inv-audit-scope-all button');
assert.ok(rendererJs.includes('inv-audit-scope-selected'), 'renderer.js must wire inv-audit-scope-selected button');
console.log('  [PASS] renderer.js logic and product selection sync verified.');

// 4. Check all movements modal
console.log('\n4. Checking openAllMovementsModal rendering...');
assert.ok(rendererJs.includes('all-movements-modal'), 'all-movements-modal must be referenced');
assert.ok(rendererJs.includes('Array.isArray(stockMovements) ? stockMovements : []'), 'openAllMovementsModal must read from stockMovements array');
console.log('  [PASS] openAllMovementsModal rendering verified.');

// 5. Check receiving inventory integration
console.log('\n5. Checking receiving inventory stock movements integration...');
const planSource = rendererJs.slice(rendererJs.indexOf('function buildReceivingProductBatchPlan('), rendererJs.indexOf('function openReceivingDeleteModal('));
const context = vm.createContext({
  products: [{ id: 'bolt', _pbId: 'bolt', name: 'Bolt', stock: 5, unit: 'piece' }],
  window: {}, inventoryMeta: {}, stockMovements: [], currentUser: { username: 'Test Admin' },
  calculateProductMetrics: () => ({ profit: 0, markup: 0 }),
});
vm.runInContext(planSource, context);
const item = { productId: 'bolt', product: 'Bolt', qty: 2 };
for (const [before, after, action, type] of [[[], [item], 'Receiving', 'in'], [[item], [], 'Delete Receiving', 'out']]) {
  const plan = context.buildReceivingProductBatchPlan(before, after, { reference: 'R1', action });
  const movement = plan.requests.find(request => request.url === '/api/collections/stock_movements/records');
  assert.equal(movement.method, 'POST');
  assert.equal(movement.body.type, type);
  assert.equal(movement.body.qty, 2);
  plan.applyResults([]);
  assert.equal(context.stockMovements[0].by, `Test Admin (${action}: R1)`);
}
console.log('  [PASS] Receiving inventory movements verified.');

console.log('\n================================================================');
console.log('  ALL STOCK AUDIT TRAIL TESTS PASSED SUCCESSFULLY!             ');
console.log('================================================================');
