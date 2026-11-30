import fs from 'fs';
import path from 'path';
import assert from 'assert/strict';

console.log('================================================================');
console.log('  TESTING STOCK AUDIT TRAIL FOR BOTH ADMIN AND CASHIER ROLES    ');
console.log('================================================================\n');

const cwd = process.cwd();

// 1. Check main.js
console.log('1. Checking src/main.js for IPC handler and secure cashier fetch...');
const mainJs = fs.readFileSync(path.join(cwd, 'src', 'main.js'), 'utf8');
assert.ok(mainJs.includes('async function getCashierStockMovements('), 'main.js must define getCashierStockMovements');
assert.ok(mainJs.includes("ipcMain.handle('get-cashier-stock-movements'"), 'main.js must register get-cashier-stock-movements IPC handler');
console.log('  [PASS] main.js getCashierStockMovements and IPC registration verified.');

// 2. Check preload.js
console.log('\n2. Checking src/preload.js for getCashierStockMovements bridge...');
const preloadJs = fs.readFileSync(path.join(cwd, 'src', 'preload.js'), 'utf8');
assert.ok(preloadJs.includes("getCashierStockMovements: (authToken, options) => ipcRenderer.invoke('get-cashier-stock-movements', authToken, options)"), 'preload.js must expose getCashierStockMovements to window.electronAPI');
console.log('  [PASS] preload.js electronAPI exposure verified.');

// 3. Check db.js
console.log('\n3. Checking src/db.js for role check and IPC fallback...');
const dbJs = fs.readFileSync(path.join(cwd, 'src', 'db.js'), 'utf8');
assert.ok(dbJs.includes("String(authUser?.role || '').toLowerCase() === 'cashier'"), 'db.js must check for cashier role');
assert.ok(dbJs.includes('window.electronAPI.getCashierStockMovements(authToken, { page, perPage, sort })'), 'db.js must invoke getCashierStockMovements');
console.log('  [PASS] db.js cashier IPC integration verified.');

// 4. Check renderer.js
console.log('\n4. Checking src/renderer.js for dual-role hydration and auto-rendering...');
const rendererJs = fs.readFileSync(path.join(cwd, 'src', 'renderer.js'), 'utf8').replace(/\r\n/g, '\n');
assert.ok(rendererJs.includes('getCashierStockMovements: async () => ({ items: [], totalPages: 1 }),'), 'renderer.js mock API must include getCashierStockMovements');
assert.ok(rendererJs.includes('// Hydrate stock movements from DB for both Admin and Cashier'), 'renderer.js must hydrate stock movements for both roles');
assert.ok(rendererJs.includes('renderInventoryMovements();\n    renderInventorySelection();'), 'loadStockMovementsFromDB must call renderInventoryMovements and renderInventorySelection on completion');
assert.ok(rendererJs.includes("if (stockMovements.length === 0 && db.isAuthenticated() && !stockMovementsLoading) {\n      loadStockMovementsFromDB({ critical: false });\n    }"), 'inventory view activation must auto-heal empty stockMovements');
console.log('  [PASS] renderer.js dual-role hydration and auto-render verified.');

// 5. Check PocketBase migration
console.log('\n5. Checking pb_migrations for cashier stock movements read rule...');
const migrationPath = path.join(cwd, 'pb_migrations', '1784782300_allow_cashier_stock_movements_reads.js');
assert.ok(fs.existsSync(migrationPath), 'Migration 1784782300 must exist');
const migrationContent = fs.readFileSync(migrationPath, 'utf8');
assert.ok(migrationContent.includes('stockMovements.listRule = activeRule'), 'Migration must set stockMovements listRule');
assert.ok(migrationContent.includes('stockMovements.viewRule = activeRule'), 'Migration must set stockMovements viewRule');
console.log('  [PASS] pb_migrations permission verified.');

console.log('\n================================================================');
console.log('  ALL STOCK AUDIT TRAIL ADMIN & CASHIER TESTS PASSED!          ');
console.log('================================================================\n');
