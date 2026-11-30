const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('================================================================');
console.log('  TESTING AR CLICK AND TABLE PINNED COLUMN FIXES');
console.log('================================================================\n');

// 1. Verify tables.css excludes .ar-table from horizontal sticky column pinning
const tablesCss = fs.readFileSync(path.resolve(__dirname, '../src/styles/tables.css'), 'utf-8');
assert.ok(tablesCss.includes(':not(.ar-table)'), 'tables.css must exclude .ar-table from sticky column selectors');
assert.ok(!tablesCss.includes('table.ar-table { --col1-width:'), 'tables.css must not have hardcoded --col1-width for ar-table');
console.log('  [PASS] tables.css excludes ar-table from horizontal sticky column rules.');

// 2. Verify accounts-receivable.css enforces static positioning on cells
const arCss = fs.readFileSync(path.resolve(__dirname, '../src/screens/accounts-receivable/accounts-receivable.css'), 'utf-8');
assert.ok(arCss.includes('.ar-table td') && arCss.includes('position: static !important;'), 'ar-table cells must be position: static !important');
assert.ok(arCss.includes('.ar-table thead th') && arCss.includes('position: sticky !important;') && arCss.includes('top: 0 !important;'), 'ar-table headers must stay sticky on vertical scroll');
console.log('  [PASS] accounts-receivable.css layout rules verified.');

// 3. Verify renderer.js excludes ar-table in syncPinnedTableColumns and populates payment method
const rendererJs = fs.readFileSync(path.resolve(__dirname, '../src/renderer.js'), 'utf-8');
assert.ok(rendererJs.includes("table.classList.contains('ar-table')"), 'renderer.js syncPinnedTableColumns must exclude ar-table');
assert.ok(rendererJs.includes("methodSelect.value = tx.method || 'Cash'"), 'openArCollectionModal must set ar-collection-method value');
console.log('  [PASS] renderer.js syncPinnedTableColumns and openArCollectionModal verified.');

// 4. Verify modals.html has properly styled select and chevrons
const modalsHtml = fs.readFileSync(path.resolve(__dirname, '../src/components/modals/modals.html'), 'utf-8');
assert.ok(modalsHtml.includes('id="ar-collection-method"') && modalsHtml.includes('input-shell input-shell--select no-icon'), 'ar-collection-method must use input-shell--select no-icon');
assert.ok(modalsHtml.includes('id="ar-edit-method"') && modalsHtml.includes('input-shell input-shell--select no-icon'), 'ar-edit-method must use input-shell--select no-icon');
assert.ok(!modalsHtml.includes('id="ar-collection-method" style="width: 100%; border: none;'), 'ar-collection-method must not have border: none stripped');
assert.ok(!modalsHtml.includes('id="ar-edit-method" style="width: 100%; border: none;'), 'ar-edit-method must not have border: none stripped');
console.log('  [PASS] modals.html AR collection and edit method select inputs verified.');

console.log('\n================================================================');
console.log('  ALL AR CLICK AND TABLE FIX TESTS PASSED SUCCESSFULLY!');
console.log('================================================================');
