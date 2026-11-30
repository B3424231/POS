import fs from 'fs';
import path from 'path';
import assert from 'assert/strict';

console.log('================================================================');
console.log('  TESTING INVENTORY UI EXPANSION, VIEW ALL MODAL & CASHIER RBAC ');
console.log('================================================================\n');

const cwd = process.cwd();

// 1. Check sidebar.html
console.log('1. Checking sidebar.html for Cashier Inventory access...');
const sidebarHtml = fs.readFileSync(path.join(cwd, 'src', 'components', 'sidebar', 'sidebar.html'), 'utf8');
assert.ok(sidebarHtml.includes('data-view="inventory"'), 'sidebar must include data-view="inventory"');
assert.ok(!sidebarHtml.includes('data-role="admin" data-view="inventory"'), 'Inventory sidebar link must not be restricted to admin-only');
console.log('  [PASS] sidebar.html allows Cashiers to see Inventory.');

// 2. Check inventory.html for buttons and role restrictions
console.log('\n2. Checking inventory.html action buttons and View All button...');
const invHtml = fs.readFileSync(path.join(cwd, 'src', 'screens', 'inventory', 'inventory.html'), 'utf8');
assert.ok(invHtml.includes('id="inv-stock-in-btn" data-role="admin"'), 'Stock In button must be admin-only');
assert.ok(invHtml.includes('id="inv-stock-out-btn" data-role="admin"'), 'Stock Out button must be admin-only');
assert.ok(invHtml.includes('id="inv-edit-product-btn" data-role="admin"'), 'Edit Product button must be admin-only');

assert.ok(invHtml.includes('id="inv-audit-btn"'), 'Physical Count (Audit) button must exist');
assert.ok(!invHtml.includes('id="inv-audit-btn" data-role="admin"'), 'Physical Count (Audit) button must be accessible to Cashier');

assert.ok(invHtml.includes('id="inv-returns-btn"'), 'Returns & RMA button must exist');
assert.ok(!invHtml.includes('id="inv-returns-btn" data-role="admin"'), 'Returns & RMA button must be accessible to Cashier');

assert.ok(invHtml.includes('id="inventory-returns-history-btn"'), 'Returns History button must exist');
assert.ok(!invHtml.includes('id="inventory-returns-history-btn" data-role="admin"'), 'Returns History button must be accessible to Cashier');

assert.ok(invHtml.includes('id="inv-view-all-register-btn"'), 'View All button must exist in Inventory Register header');
console.log('  [PASS] inventory.html buttons and role attributes verified.');

// 3. Check inventory.css layout and sizing
console.log('\n3. Checking inventory.css layout and sizing...');
const invCss = fs.readFileSync(path.join(cwd, 'src', 'screens', 'inventory', 'inventory.css'), 'utf8');
assert.ok(invCss.includes('overflow-y: auto'), 'view-inventory must have overflow-y: auto for smooth scrolling');
assert.ok(invCss.includes('min-height: 400px'), '.inv-table-wrap must have generous min-height (at least 400px)');
assert.ok(invCss.includes('min-height: 320px'), '.inv-table-scroll must have generous min-height (at least 320px)');
console.log('  [PASS] inventory.css spacious layout verified.');

// 4. Check modals.html for Complete Inventory Register View All Modal
console.log('\n4. Checking modals.html for #inventory-view-all-modal...');
const modalsHtml = fs.readFileSync(path.join(cwd, 'src', 'components', 'modals', 'modals.html'), 'utf8');
assert.ok(modalsHtml.includes('id="inventory-view-all-modal"'), '#inventory-view-all-modal must exist in modals.html');
assert.ok(modalsHtml.includes('id="inv-view-all-search"'), 'Search input must exist in View All modal');
assert.ok(modalsHtml.includes('id="inv-view-all-category"'), 'Category filter must exist in View All modal');
assert.ok(modalsHtml.includes('id="inv-view-all-location"'), 'Location filter must exist in View All modal');
assert.ok(modalsHtml.includes('id="inv-view-all-status"'), 'Status filter must exist in View All modal');
assert.ok(modalsHtml.includes('id="inv-view-all-tbody"'), 'Table body must exist in View All modal');
assert.ok(modalsHtml.includes('id="inv-view-all-pagination"'), 'Pagination must exist in View All modal');
assert.ok(modalsHtml.includes('id="inventory-view-all-modal-close"'), 'Close button must exist in View All modal');
console.log('  [PASS] #inventory-view-all-modal structure verified.');

// 5. Check renderer.js for Cashier allowed views, View All modal functions, and hydration auto-heal
console.log('\n5. Checking renderer.js navigation, View All functions, and data hydration resilience...');
const rendererJs = fs.readFileSync(path.join(cwd, 'src', 'renderer.js'), 'utf8').replace(/\r\n/g, '\n');
assert.ok(rendererJs.includes("cashierAllowedViews = ['pos', 'inventory', 'profile', 'expenses', 'accounts-receivable', 'accounts-payable']"), 'cashierAllowedViews must include inventory, expenses, and accounts');
assert.ok(rendererJs.includes('function openInventoryViewAllModal()'), 'openInventoryViewAllModal must be implemented');
assert.ok(rendererJs.includes('function closeInventoryViewAllModal()'), 'closeInventoryViewAllModal must be implemented');
assert.ok(rendererJs.includes('function renderInventoryViewAllTable()'), 'renderInventoryViewAllTable must be implemented');
assert.ok(rendererJs.includes('inv-view-all-register-btn'), 'inv-view-all-register-btn click listener must be wired');
assert.ok(rendererJs.includes('if (Array.isArray(products) && products.length > 0)'), 'assertOperationalDataReady must auto-heal when products are present in memory');
assert.ok(rendererJs.includes("if (role === 'cashier') {\n    showNotice('Access denied: Cashiers have view-only access to products.', 'error');\n    return;\n  }"), 'openProductModal must block cashiers');
console.log('  [PASS] renderer.js logic and resilient data handling verified.');

console.log('\n================================================================');
console.log('  ALL TESTS PASSED SUCCESSFULLY!                                ');
console.log('================================================================\n');
