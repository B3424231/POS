import fs from 'fs';
import path from 'path';
import assert from 'assert';

console.log('================================================================');
console.log('  TESTING AR VOIDED INVOICES LOG BUTTON & TABLE MODAL WIRING   ');
console.log('================================================================\n');

const cwd = process.cwd();

// 1. Verify accounts-receivable.html contains the Voided Invoices button right after Print button
console.log('1. Checking accounts-receivable.html for ar-void-history-btn...');
const arHtml = fs.readFileSync(path.join(cwd, 'src', 'screens', 'accounts-receivable', 'accounts-receivable.html'), 'utf8');
assert.ok(arHtml.includes('id="ar-print-btn"'), 'Print button must exist in AR header');
assert.ok(arHtml.includes('id="ar-void-history-btn"'), 'Voided Invoices button must exist in AR header');
const printIndex = arHtml.indexOf('id="ar-print-btn"');
const voidIndex = arHtml.indexOf('id="ar-void-history-btn"');
assert.ok(voidIndex > printIndex, 'Voided Invoices button must be placed to the right of the Print button');
assert.ok(arHtml.includes('id="ar-voided-transactions-count-badge"'), 'AR voided transactions count badge must exist');
console.log('  [PASS] accounts-receivable.html header button and badge verified.');

// 2. Verify accounts-receivable.css hover styling
console.log('\n2. Checking accounts-receivable.css hover styles...');
const arCss = fs.readFileSync(path.join(cwd, 'src', 'screens', 'accounts-receivable', 'accounts-receivable.css'), 'utf8');
assert.ok(arCss.includes('#ar-void-history-btn:hover'), '#ar-void-history-btn:hover rule must exist in accounts-receivable.css');
console.log('  [PASS] accounts-receivable.css hover styling verified.');

// 3. Verify modals.html has the voided transactions table modal
console.log('\n3. Checking modals.html for #voided-transactions-modal...');
const modalsHtml = fs.readFileSync(path.join(cwd, 'src', 'components', 'modals', 'modals.html'), 'utf8');
assert.ok(modalsHtml.includes('id="voided-transactions-modal"'), '#voided-transactions-modal must exist');
assert.ok(modalsHtml.includes('id="voided-transactions-table-body"'), '#voided-transactions-table-body must exist');
assert.ok(modalsHtml.includes('id="void-history-search-input"'), 'Search input must exist in void modal');
console.log('  [PASS] modals.html voided transactions modal verified.');

// 4. Verify soloPosExpansion.js wires the AR void button and updates its badge
console.log('\n4. Checking soloPosExpansion.js wiring & badge updates...');
const soloPosJs = fs.readFileSync(path.join(cwd, 'src', 'services', 'soloPosExpansion.js'), 'utf8');
assert.ok(soloPosJs.includes('ar-void-history-btn'), 'soloPosExpansion.js must wire ar-void-history-btn');
assert.ok(soloPosJs.includes('ar-voided-transactions-count-badge'), 'soloPosExpansion.js must update ar-voided-transactions-count-badge');
console.log('  [PASS] soloPosExpansion.js event listener and badge sync verified.');

// 5. Verify renderer.js integration
console.log('\n5. Checking renderer.js fallback wiring & badge sync...');
const rendererJs = fs.readFileSync(path.join(cwd, 'src', 'renderer.js'), 'utf8');
assert.ok(rendererJs.includes('ar-void-history-btn'), 'renderer.js must reference ar-void-history-btn');
assert.ok(rendererJs.includes('soloPos.updateVoidedTransactionsBadge'), 'renderer.js must invoke updateVoidedTransactionsBadge');
console.log('  [PASS] renderer.js AR integration verified.');

console.log('\n================================================================');
console.log('  ALL AR VOIDED INVOICES MODAL TESTS PASSED SUCCESSFULLY!       ');
console.log('================================================================');
