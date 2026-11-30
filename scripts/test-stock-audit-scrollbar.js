import fs from 'fs';
import path from 'path';
import assert from 'assert';

console.log('================================================================');
console.log('  TESTING STOCK AUDIT TRAIL SCROLLBAR & OVERFLOW CONSTRAINTS   ');
console.log('================================================================\n');

const cwd = process.cwd();
const invCss = fs.readFileSync(path.join(cwd, 'src', 'screens', 'inventory', 'inventory.css'), 'utf8');
const rendererJs = fs.readFileSync(path.join(cwd, 'src', 'renderer.js'), 'utf8');

// 1. Check CSS constraints for inv-audit-card and inv-audit-list
console.log('1. Checking inventory.css for Stock Audit Trail height & scrollbar...');
assert.ok(invCss.includes('.inv-audit-card'), '.inv-audit-card rule must exist');
assert.ok(invCss.includes('max-height: 310px'), '.inv-audit-card must have bounded max-height');
assert.ok(invCss.includes('max-height: 255px'), '.inv-audit-list must have max-height for scrolling');
assert.ok(invCss.includes('overflow-y: auto'), '.inv-audit-list must have overflow-y: auto');
assert.ok(invCss.includes('.inv-audit-list::-webkit-scrollbar'), '.inv-audit-list must have custom webkit scrollbar');
console.log('  [PASS] inventory.css height boundaries and scrollbar verified.');

// 2. Check renderer.js matchingMovements scroll capacity
console.log('\n2. Checking renderer.js renderInventoryMovements scroll capacity...');
assert.ok(rendererJs.includes('slice(0, 50)'), 'renderInventoryMovements should render up to 50 items for scrolling');
console.log('  [PASS] renderer.js allows up to 50 items to be scrolled in the audit trail.');

console.log('\n================================================================');
console.log('  ALL STOCK AUDIT TRAIL SCROLLBAR TESTS PASSED!                 ');
console.log('================================================================');
