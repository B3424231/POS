import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('  TESTING TRANSACTIONS PAGINATION UI & 20 ITEMS/PAGE');
console.log('================================================================\n');

// 1. Verify renderer.js transactions pagination logic
const rendererJs = fs.readFileSync(path.resolve('src/renderer.js'), 'utf-8');

assert.ok(rendererJs.includes('const pageSize = 20;'), 'Transactions pageSize must be 20');
assert.ok(rendererJs.includes("prevBtn.className = 'page-btn';"), 'Prev button must have class page-btn');
assert.ok(rendererJs.includes("btn.className = `page-btn${i === currentPage ? ' page-btn--active active' : ''}`;"), 'Page button must have page-btn and page-btn--active');
assert.ok(rendererJs.includes("nextBtn.className = 'page-btn';"), 'Next button must have class page-btn');
console.log('  [PASS] renderer.js transactions pagination classes and 20/page verified.');

// 2. Verify transactions.css styles
const txCss = fs.readFileSync(path.resolve('src/screens/transactions/transactions.css'), 'utf-8');

assert.ok(txCss.includes('#view-transactions .table-footer'), 'Table footer styling must exist');
assert.ok(txCss.includes('padding: 12px 16px;'), 'Table footer must have 12px 16px padding');
assert.ok(txCss.includes('border-top: 1px solid #e2e8f0;'), 'Table footer must have border-top');
assert.ok(txCss.includes('min-width: 28px;'), 'Pagination buttons must have min-width 28px');
assert.ok(txCss.includes('height: 28px;'), 'Pagination buttons must have height 28px');
assert.ok(txCss.includes('height: 6px;'), 'Horizontal scrollbar must have height 6px');
console.log('  [PASS] transactions.css pagination and scrollbar rules verified.');

// 3. Verify tables.css pinned headers top: 0 !important
const tablesCss = fs.readFileSync(path.resolve('src/styles/tables.css'), 'utf-8');
assert.ok(tablesCss.includes('top: 0 !important;'), 'tables.css must enforce top: 0 !important on pinned headers');
console.log('  [PASS] tables.css sticky headers verified.');

console.log('\n================================================================');
console.log('  ALL TRANSACTIONS UI & PAGINATION TESTS PASSED!');
console.log('================================================================');
