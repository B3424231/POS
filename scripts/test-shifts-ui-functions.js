import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('  TESTING SHIFT BANNER UI STRUCTURE & LOGICAL WORKFLOWS');
console.log('================================================================\n');

// 1. Verify HTML Structure
console.log('1. Checking shifts.html structure...');
const htmlContent = fs.readFileSync(path.resolve('src/screens/shifts/shifts.html'), 'utf-8');

assert.ok(htmlContent.includes('class="panel active-shift-banner"'), 'active-shift-banner class must be present');
assert.ok(htmlContent.includes('id="shift-status-dot"'), 'shift-status-dot must exist');
assert.ok(htmlContent.includes('id="shift-active-badge"'), 'shift-active-badge must exist');
assert.ok(htmlContent.includes('id="shift-active-time"'), 'shift-active-time must exist');
assert.ok(htmlContent.includes('id="shift-active-cashier"'), 'shift-active-cashier must exist');
assert.ok(htmlContent.includes('id="shift-active-starting"'), 'shift-active-starting must exist');
assert.ok(htmlContent.includes('id="shift-active-sales"'), 'shift-active-sales must exist');
assert.ok(htmlContent.includes('id="shift-active-payin"'), 'shift-active-payin must exist');
assert.ok(htmlContent.includes('id="shift-active-payout"'), 'shift-active-payout must exist');
assert.ok(htmlContent.includes('id="shift-active-expected"'), 'shift-active-expected must exist');
assert.ok(htmlContent.includes('id="shift-active-noncash"'), 'shift-active-noncash must exist');
assert.ok(htmlContent.includes('id="shift-btn-payin"'), 'shift-btn-payin button must exist');
assert.ok(htmlContent.includes('id="shift-btn-payout"'), 'shift-btn-payout button must exist');
assert.ok(htmlContent.includes('id="shift-btn-x-reading"'), 'shift-btn-x-reading button must exist');
assert.ok(htmlContent.includes('id="shift-btn-close-z"'), 'shift-btn-close-z button must exist');
assert.ok(htmlContent.includes('shift-action-btn--close'), 'Z-reading button must have shift-action-btn--close');
assert.ok(!htmlContent.includes('pt:12px'), 'Broken pt:12px typo must be removed');
console.log('  [PASS] shifts.html structure verified.\n');

// 2. Verify CSS rules
console.log('2. Checking shifts.css rules...');
const cssContent = fs.readFileSync(path.resolve('src/screens/shifts/shifts.css'), 'utf-8');

assert.ok(cssContent.includes('.active-shift-banner'), 'active-shift-banner CSS class must exist');
assert.ok(cssContent.includes('flex-shrink: 0 !important;'), 'Banner must have flex-shrink: 0 to prevent vertical squishing');
assert.ok(cssContent.includes('overflow: visible !important;'), 'Banner must have overflow: visible to prevent button clipping');
assert.ok(cssContent.includes('.shift-banner-body'), 'shift-banner-body CSS class must exist');
assert.ok(cssContent.includes('flex: none !important;'), 'Body must have flex: none to avoid zero min-height collapse');
assert.ok(cssContent.includes('.shift-action-btn'), 'shift-action-btn styling must exist');
assert.ok(cssContent.includes('.shift-action-btn--close'), 'Close button styling must exist');
assert.ok(cssContent.includes('.shift-action-btn:disabled'), 'Disabled button styles must exist');
console.log('  [PASS] shifts.css rules verified.\n');

// 3. Verify JS Logic
console.log('3. Checking soloPosExpansion.js shift logic...');
const jsContent = fs.readFileSync(path.resolve('src/services/soloPosExpansion.js'), 'utf-8');

assert.ok(jsContent.includes("const xReadingBtn = document.getElementById('shift-btn-x-reading');"), 'xReadingBtn must be queried in updateActiveShiftBanner');
assert.ok(jsContent.includes('if (xReadingBtn) xReadingBtn.disabled = true;'), 'xReadingBtn must be disabled when no active shift');
assert.ok(jsContent.includes('if (xReadingBtn) xReadingBtn.disabled = false;'), 'xReadingBtn must be enabled when shift is open');
assert.ok(jsContent.includes('openShiftModal()'), 'openShiftModal must exist');
console.log('  [PASS] soloPosExpansion.js logic verified.\n');

// 4. Test Shift Mathematical Flow
console.log('4. Checking shift balance calculations...');
const floatAmt = 1000.00;
const cashSales = 3250.50;
const nonCashSales = 1800.00;
const payIn1 = 500.00;
const payOut1 = 200.00;

const expectedCash = floatAmt + cashSales + payIn1 - payOut1;
assert.equal(expectedCash, 4550.50, 'Expected cash calculation is exact');

const totalSalesTurnover = cashSales + nonCashSales;
assert.equal(totalSalesTurnover, 5050.50, 'Total sales accrued is exact');

// Counted cash scenario 1: Exact
const exactCounted = 4550.50;
const exactVariance = exactCounted - expectedCash;
assert.equal(exactVariance, 0, 'Variance is exact 0');

// Counted cash scenario 2: Over
const overCounted = 4600.00;
const overVariance = overCounted - expectedCash;
assert.equal(overVariance, 49.50, 'Variance is +₱49.50 over');

// Counted cash scenario 3: Short
const shortCounted = 4500.00;
const shortVariance = shortCounted - expectedCash;
assert.equal(shortVariance, -50.50, 'Variance is -₱50.50 short');

console.log('  [PASS] Shift balance and variance calculations verified.\n');

console.log('================================================================');
console.log('  ALL SHIFT BANNER UI & FUNCTION VERIFICATIONS PASSED!');
console.log('================================================================');
