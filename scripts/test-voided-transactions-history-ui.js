/**
 * Test Voided Transactions History Modal & Button UI
 */
import fs from 'fs';
import path from 'path';

console.log('================================================================');
console.log('  TESTING VOIDED TRANSACTIONS HISTORY MODAL & BUTTON UI');
console.log('================================================================\n');

// 1. Check transactions.html
console.log('1. Checking transactions.html header button and badge...');
const txHtml = fs.readFileSync(path.resolve('src/screens/transactions/transactions.html'), 'utf8');

if (!txHtml.includes('id="transactions-void-history-btn"')) {
  throw new Error('Missing #transactions-void-history-btn in transactions.html');
}
if (!txHtml.includes('id="voided-transactions-count-badge"')) {
  throw new Error('Missing #voided-transactions-count-badge in transactions.html');
}
console.log('  [PASS] transactions.html header button & badge verified.');

// 2. Check modals.html
console.log('\n2. Checking modals.html voided transactions modal...');
const modalsHtml = fs.readFileSync(path.resolve('src/components/modals/modals.html'), 'utf8');

const requiredModalElements = [
  'id="voided-transactions-modal"',
  'id="void-history-modal-close"',
  'id="void-history-count-badge"',
  'id="void-history-search-input"',
  'id="void-history-reason-filter"',
  'id="void-history-refresh-btn"',
  'id="voided-transactions-table-body"',
  'id="void-history-entries-info"',
  'id="void-history-pagination"',
  'id="void-history-modal-dismiss"'
];

for (const el of requiredModalElements) {
  if (!modalsHtml.includes(el)) {
    throw new Error(`Missing modal element ${el} in modals.html`);
  }
}
console.log('  [PASS] modals.html voided transactions modal elements verified.');

// 3. Check soloPosExpansion.js
console.log('\n3. Checking soloPosExpansion.js functions...');
const soloPosJs = fs.readFileSync(path.resolve('src/services/soloPosExpansion.js'), 'utf8');

const requiredSoloPosFunctions = [
  'openVoidedTransactionsModal',
  'closeVoidedTransactionsModal',
  'renderVoidedTransactionsTable',
  'updateVoidedTransactionsBadge',
  'generateVoidSlipHtml',
  'previewVoidSlip'
];

for (const fn of requiredSoloPosFunctions) {
  if (!soloPosJs.includes(fn)) {
    throw new Error(`Missing function ${fn} in soloPosExpansion.js`);
  }
}

if (!soloPosJs.includes("reportType === 'Void-Slip'")) {
  throw new Error("Missing 'Void-Slip' handling in printZReportThermalSlip in soloPosExpansion.js");
}
console.log('  [PASS] soloPosExpansion.js functions & print handler verified.');

// 4. Check renderer.js
console.log('\n4. Checking renderer.js integration...');
const rendererJs = fs.readFileSync(path.resolve('src/renderer.js'), 'utf8');

if (!rendererJs.includes("VOIDED_TRANSACTIONS: 'voidedTransactionsRecordsV1'")) {
  throw new Error('Missing VOIDED_TRANSACTIONS key in BUSINESS_DATASET_KEYS');
}
if (!rendererJs.includes('voidedTransactionRecords = [];')) {
  throw new Error('Missing voidedTransactionRecords initialization in renderer.js');
}
if (!rendererJs.includes('getVoidedTransactions: () => voidedTransactionRecords')) {
  throw new Error('Missing getVoidedTransactions in soloPos initialization');
}
if (!rendererJs.includes('readBusinessDataset(BUSINESS_DATASET_KEYS.VOIDED_TRANSACTIONS')) {
  throw new Error('Missing hydration of VOIDED_TRANSACTIONS in renderer.js');
}
if (!rendererJs.includes('soloPos.updateVoidedTransactionsBadge')) {
  throw new Error('Missing updateVoidedTransactionsBadge invocation in renderer.js');
}
if (!rendererJs.includes('soloPos.renderVoidedTransactionsTable')) {
  throw new Error('Missing renderVoidedTransactionsTable invocation in renderer.js');
}
console.log('  [PASS] renderer.js state, hydration, dataset keys, and handlers verified.');

console.log('\n================================================================');
console.log('  ALL VOIDED TRANSACTIONS HISTORY TESTS PASSED SUCCESSFULLY!');
console.log('================================================================');
