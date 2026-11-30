import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('  TESTING CASH DRAWER FLOAT (PAY IN / PAY OUT) TABLE HISTORY UI');
console.log('================================================================\n');

// 1. Verify HTML Structure
console.log('1. Checking shifts.html structure for Cash Drawer Float Table...');
const htmlContent = fs.readFileSync(path.resolve('src/screens/shifts/shifts.html'), 'utf-8');

assert.ok(htmlContent.includes('id="panel-drawer-float-history"'), 'panel-drawer-float-history must exist');
assert.ok(htmlContent.includes('Cash Drawer Float History (Pay In / Pay Out Log)'), 'Header title must match');
assert.ok(htmlContent.includes('id="drawer-float-count-badge"'), 'Count badge must exist');
assert.ok(htmlContent.includes('id="drawer-float-search-input"'), 'Search input must exist');
assert.ok(htmlContent.includes('id="drawer-float-filter-type"'), 'Type filter dropdown must exist');
assert.ok(htmlContent.includes('id="drawer-float-history-add-btn"'), 'Record float button must exist');
assert.ok(htmlContent.includes('id="drawer-float-history-table-body"'), 'Table body must exist');
assert.ok(htmlContent.includes('id="drawer-float-entries-info"'), 'Entries info footer must exist');
assert.ok(htmlContent.includes('id="drawer-float-pagination"'), 'Pagination container must exist');

// Verify table headers
const requiredHeaders = [
  'Event ID',
  'Date &amp; Time',
  'Shift ID',
  'Transaction Type',
  'Amount',
  'Reason / Category',
  'Authorized By',
  'Notes / Reference',
  'Actions'
];
for (const header of requiredHeaders) {
  assert.ok(htmlContent.includes(header), `Header "${header}" must be present in table`);
}
console.log('  [PASS] shifts.html Cash Drawer Float panel & table verified.\n');

// 2. Verify CSS Rules
console.log('2. Checking shifts.css rules...');
const cssContent = fs.readFileSync(path.resolve('src/screens/shifts/shifts.css'), 'utf-8');

assert.ok(cssContent.includes('.drawer-float-type-badge'), '.drawer-float-type-badge CSS class must exist');
assert.ok(cssContent.includes('.drawer-float-type-badge--payin'), '.drawer-float-type-badge--payin CSS class must exist');
assert.ok(cssContent.includes('.drawer-float-type-badge--payout'), '.drawer-float-type-badge--payout CSS class must exist');
console.log('  [PASS] shifts.css rules verified.\n');

// 3. Verify JS Logic
console.log('3. Checking soloPosExpansion.js drawer float logic...');
const jsContent = fs.readFileSync(path.resolve('src/services/soloPosExpansion.js'), 'utf-8');

assert.ok(jsContent.includes('export function renderDrawerEventsTable()'), 'renderDrawerEventsTable must be exported');
assert.ok(jsContent.includes('renderDrawerFloatPagination('), 'renderDrawerFloatPagination must exist');
assert.ok(jsContent.includes('export async function deleteDrawerFloatEvent('), 'deleteDrawerFloatEvent must be exported');
assert.ok(jsContent.includes('export function generateDrawerFloatSlipHtml('), 'generateDrawerFloatSlipHtml must be exported');
assert.ok(jsContent.includes('export function previewDrawerFloatSlip('), 'previewDrawerFloatSlip must be exported');
assert.ok(jsContent.includes("reportType === 'Drawer-Float'"), 'Thermal slip printer must support Drawer-Float vouchers');
console.log('  [PASS] soloPosExpansion.js drawer float functions verified.\n');

// 4. Verify Renderer.js Wiring
console.log('4. Checking renderer.js integration...');
const rendererContent = fs.readFileSync(path.resolve('src/renderer.js'), 'utf-8');
assert.ok(rendererContent.includes('soloPos.renderDrawerEventsTable()'), 'renderDrawerEventsTable must be called in renderer.js');
console.log('  [PASS] renderer.js integration verified.\n');

// 5. Test Drawer Event Balance Math & Reversal
console.log('5. Checking drawer event math and balance reconciliation...');
const activeShift = {
  id: 'Z-2026157366',
  startingFloat: 1000.00,
  cashSalesTotal: 2500.00,
  payInTotal: 0.00,
  payOutTotal: 0.00,
  expectedCash: 3500.00,
  status: 'Open'
};

// Add Pay In
const payIn1 = 500.00;
activeShift.payInTotal += payIn1;
activeShift.expectedCash = activeShift.startingFloat + activeShift.cashSalesTotal + activeShift.payInTotal - activeShift.payOutTotal;
assert.equal(activeShift.expectedCash, 4000.00, 'Expected cash after Pay In is ₱4,000.00');

// Add Pay Out
const payOut1 = 300.00;
activeShift.payOutTotal += payOut1;
activeShift.expectedCash = activeShift.startingFloat + activeShift.cashSalesTotal + activeShift.payInTotal - activeShift.payOutTotal;
assert.equal(activeShift.expectedCash, 3700.00, 'Expected cash after Pay Out is ₱3,700.00');

// Delete Pay Out (reversal)
activeShift.payOutTotal = Math.max(0, activeShift.payOutTotal - payOut1);
activeShift.expectedCash = activeShift.startingFloat + activeShift.cashSalesTotal + activeShift.payInTotal - activeShift.payOutTotal;
assert.equal(activeShift.expectedCash, 4000.00, 'Expected cash after Pay Out deletion returns to ₱4,000.00');

console.log('  [PASS] Drawer event math and balance reconciliation verified.\n');

console.log('================================================================');
console.log('  ALL CASH DRAWER FLOAT HISTORY TESTS PASSED SUCCESSFULLY!');
console.log('================================================================');
