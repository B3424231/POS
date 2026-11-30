const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('================================================================');
console.log('  TESTING EXPENSES AUDIT HISTORY BUTTON & TABLE MODAL WIRING    ');
console.log('================================================================\n');

const cwd = process.cwd();

// 1. Verify expenses.html contains the Voided Expenses Log button in header-actions
console.log('1. Checking expenses.html for expenses-void-history-btn...');
const expHtml = fs.readFileSync(path.join(cwd, 'src', 'screens', 'expenses', 'expenses.html'), 'utf8');
assert.ok(expHtml.includes('id="expenses-print-btn"'), 'Print button must exist in expenses header');
assert.ok(expHtml.includes('id="expenses-void-history-btn"'), 'Voided Expenses button must exist in expenses header');
const printIndex = expHtml.indexOf('id="expenses-print-btn"');
const voidIndex = expHtml.indexOf('id="expenses-void-history-btn"');
assert.ok(voidIndex > printIndex, 'Voided Expenses button must be placed to the right of the Print button in header-actions');
assert.ok(expHtml.includes('id="voided-expenses-count-badge"'), 'Voided expenses count badge must exist');
console.log('  [PASS] expenses.html header button and badge verified.');

// 2. Verify expenses.css hover styling
console.log('\n2. Checking expenses.css hover styles...');
const expCss = fs.readFileSync(path.join(cwd, 'src', 'screens', 'expenses', 'expenses.css'), 'utf8');
assert.ok(expCss.includes('#expenses-void-history-btn:hover'), '#expenses-void-history-btn:hover rule must exist in expenses.css');
console.log('  [PASS] expenses.css hover styling verified.');

// 3. Verify modals.html has the voided expenses table modal
console.log('\n3. Checking modals.html for #voided-expenses-modal...');
const modalsHtml = fs.readFileSync(path.join(cwd, 'src', 'components', 'modals', 'modals.html'), 'utf8');
assert.ok(modalsHtml.includes('id="voided-expenses-modal"'), '#voided-expenses-modal must exist');
assert.ok(modalsHtml.includes('id="voided-expenses-table-body"'), '#voided-expenses-table-body must exist');
assert.ok(modalsHtml.includes('id="voided-expenses-search-input"'), 'Search input must exist in void expenses modal');
assert.ok(modalsHtml.includes('id="voided-expenses-category-filter"'), 'Category filter must exist in void expenses modal');
assert.ok(modalsHtml.includes('id="voided-expenses-modal-close"'), 'Close button must exist in void expenses modal');
assert.ok(modalsHtml.includes('id="voided-expenses-modal-count-badge"'), 'Count badge must exist in void expenses modal');
console.log('  [PASS] modals.html voided expenses modal markup verified.');

// 4. Verify renderer.js implementation
console.log('\n4. Checking renderer.js functions and event wiring...');
const rendererJs = fs.readFileSync(path.join(cwd, 'src', 'renderer.js'), 'utf8');
assert.ok(rendererJs.includes('updateVoidedExpensesBadge'), 'updateVoidedExpensesBadge must exist in renderer.js');
assert.ok(rendererJs.includes('openVoidedExpensesModal'), 'openVoidedExpensesModal must exist in renderer.js');
assert.ok(rendererJs.includes('closeVoidedExpensesModal'), 'closeVoidedExpensesModal must exist in renderer.js');
assert.ok(rendererJs.includes('renderVoidedExpensesTable'), 'renderVoidedExpensesTable must exist in renderer.js');
assert.ok(rendererJs.includes('expenses-void-history-btn'), 'expenses-void-history-btn must be wired in renderer.js');
assert.ok(rendererJs.includes('voided-expenses-modal-close'), 'voided-expenses-modal-close must be wired in renderer.js');
assert.ok(rendererJs.includes('voided-expenses-search-input'), 'voided-expenses-search-input must be wired in renderer.js');
assert.ok(rendererJs.includes('voided-expenses-category-filter'), 'voided-expenses-category-filter must be wired in renderer.js');
console.log('  [PASS] renderer.js logic and event bindings verified.');

console.log('\n================================================================');
console.log('  ALL EXPENSES AUDIT HISTORY / TABLE MODAL TESTS PASSED!        ');
console.log('================================================================');
