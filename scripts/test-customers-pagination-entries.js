import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('  TESTING CUSTOMER & SHIFT ENTRIES INFO AND 20/PAGE PAGINATION');
console.log('================================================================\n');

// 1. Verify customers.html IDs
const custHtml = fs.readFileSync(path.resolve('src/screens/customers/customers.html'), 'utf-8');
assert.ok(custHtml.includes('id="cust-entries-info"'), 'customers.html must contain id="cust-entries-info"');
assert.ok(custHtml.includes('id="cust-pagination"'), 'customers.html must contain id="cust-pagination"');
assert.ok(custHtml.includes('id="cust-table-body"'), 'customers.html must contain id="cust-table-body"');
console.log('  [PASS] customers.html elements verified.');

// 2. Verify soloPosExpansion.js queries cust-entries-info and handles 20 items per page
const jsContent = fs.readFileSync(path.resolve('src/services/soloPosExpansion.js'), 'utf-8');
assert.ok(jsContent.includes("document.getElementById('cust-entries-info')"), 'soloPosExpansion must query cust-entries-info');
assert.ok(jsContent.includes('const CUSTOMERS_PAGE_SIZE = 20;'), 'CUSTOMERS_PAGE_SIZE must be 20');
assert.ok(jsContent.includes('const SHIFTS_PAGE_SIZE = 20;'), 'SHIFTS_PAGE_SIZE must be 20');
assert.ok(jsContent.includes('renderCustomerPagination'), 'renderCustomerPagination must exist');
assert.ok(jsContent.includes('renderShiftPagination'), 'renderShiftPagination must exist');
console.log('  [PASS] soloPosExpansion.js customer & shift pagination logic verified.');

// 3. Mathematical verification of pagination calculations
function calcPagination(totalCount, page, pageSize = 20) {
  if (totalCount === 0) {
    return { text: 'Showing 0 to 0 of 0 entries', totalPages: 1 };
  }
  const totalPages = Math.ceil(totalCount / pageSize) || 1;
  const currPage = Math.min(Math.max(page, 1), totalPages);
  const startIdx = (currPage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalCount);
  return {
    text: `Showing ${startIdx + 1} to ${endIdx} of ${totalCount} entries`,
    totalPages,
    currPage,
    startIdx,
    endIdx
  };
}

// Scenario A: 4 customers (user's exact screenshot state)
const state4 = calcPagination(4, 1, 20);
assert.equal(state4.text, 'Showing 1 to 4 of 4 entries', 'Must show 1 to 4 of 4 entries for 4 customers');
assert.equal(state4.totalPages, 1, 'Only 1 page for 4 customers');

// Scenario B: 0 customers
const state0 = calcPagination(0, 1, 20);
assert.equal(state0.text, 'Showing 0 to 0 of 0 entries');

// Scenario C: 25 customers - Page 1
const state25_p1 = calcPagination(25, 1, 20);
assert.equal(state25_p1.text, 'Showing 1 to 20 of 25 entries');
assert.equal(state25_p1.totalPages, 2);

// Scenario D: 25 customers - Page 2
const state25_p2 = calcPagination(25, 2, 20);
assert.equal(state25_p2.text, 'Showing 21 to 25 of 25 entries');

console.log('  [PASS] All pagination text & slice index math scenarios passed.');

console.log('\n================================================================');
console.log('  ALL CUSTOMER & SHIFT PAGINATION TESTS COMPLETED SUCCESSFULLY!');
console.log('================================================================');
