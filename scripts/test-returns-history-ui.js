/**
 * Test Returns & RMA History Modal & Button UI
 */
import fs from 'fs';
import path from 'path';

console.log('================================================================');
console.log('  TESTING RETURNS & RMA HISTORY MODAL & BUTTON UI');
console.log('================================================================\n');

// 1. Check inventory.html
console.log('1. Checking inventory.html header button and badge...');
const invHtml = fs.readFileSync(path.resolve('src/screens/inventory/inventory.html'), 'utf8');

if (!invHtml.includes('id="inventory-returns-history-btn"')) {
  throw new Error('Missing #inventory-returns-history-btn in inventory.html');
}
if (!invHtml.includes('id="inventory-returns-count-badge"')) {
  throw new Error('Missing #inventory-returns-count-badge in inventory.html');
}
console.log('  [PASS] inventory.html header button & badge verified.');

// 2. Check modals.html
console.log('\n2. Checking modals.html returns history modal...');
const modalsHtml = fs.readFileSync(path.resolve('src/components/modals/modals.html'), 'utf8');

const requiredModalElements = [
  'id="returns-history-modal"',
  'id="returns-history-modal-close"',
  'id="returns-history-total-badge"',
  'id="returns-history-cust-badge"',
  'id="returns-history-supp-badge"',
  'id="returns-history-search-input"',
  'id="returns-history-type-filter"',
  'id="returns-history-disposition-filter"',
  'id="returns-history-refresh-btn"',
  'id="returns-history-process-shortcut-btn"',
  'id="returns-history-table-body"',
  'id="returns-history-entries-info"',
  'id="returns-history-pagination"',
  'id="returns-history-modal-dismiss"'
];

for (const el of requiredModalElements) {
  if (!modalsHtml.includes(el)) {
    throw new Error(`Missing modal element ${el} in modals.html`);
  }
}
console.log('  [PASS] modals.html returns history modal elements verified.');

// 3. Check soloPosExpansion.js
console.log('\n3. Checking soloPosExpansion.js functions...');
const soloPosJs = fs.readFileSync(path.resolve('src/services/soloPosExpansion.js'), 'utf8');

const requiredSoloPosFunctions = [
  'openReturnsHistoryModal',
  'closeReturnsHistoryModal',
  'renderReturnsHistoryTable',
  'updateReturnsHistoryBadge',
  'generateRmaSlipHtml',
  'previewRmaSlip'
];

for (const fn of requiredSoloPosFunctions) {
  if (!soloPosJs.includes(fn)) {
    throw new Error(`Missing function ${fn} in soloPosExpansion.js`);
  }
}

if (!soloPosJs.includes("reportType === 'RMA-Slip'")) {
  throw new Error("Missing 'RMA-Slip' handling in printZReportThermalSlip in soloPosExpansion.js");
}
console.log('  [PASS] soloPosExpansion.js functions & print handler verified.');

// 4. Check renderer.js
console.log('\n4. Checking renderer.js integration...');
const rendererJs = fs.readFileSync(path.resolve('src/renderer.js'), 'utf8');

if (!rendererJs.includes('soloPos.updateReturnsHistoryBadge')) {
  throw new Error('Missing updateReturnsHistoryBadge invocation in renderer.js');
}
console.log('  [PASS] renderer.js updateReturnsHistoryBadge invocation verified.');

console.log('\n================================================================');
console.log('  ALL RETURNS & RMA HISTORY TESTS PASSED SUCCESSFULLY!');
console.log('================================================================');
