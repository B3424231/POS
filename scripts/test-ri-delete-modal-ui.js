const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('================================================================');
console.log('  TESTING RECEIVING INVENTORY DELETE MODAL & BUTTON UI');
console.log('================================================================\n');

// 1. Verify modals.html contains ri-delete-confirm-modal
const modalsHtml = fs.readFileSync(path.resolve(__dirname, '../src/components/modals/modals.html'), 'utf-8');
assert.ok(modalsHtml.includes('id="ri-delete-confirm-modal"'), 'modals.html must contain ri-delete-confirm-modal');
assert.ok(modalsHtml.includes('id="ri-delete-confirm-title"'), 'modals.html must contain ri-delete-confirm-title');
assert.ok(modalsHtml.includes('id="ri-delete-confirm-submit"'), 'modals.html must contain ri-delete-confirm-submit');
assert.ok(modalsHtml.includes('id="ri-delete-confirm-cancel"'), 'modals.html must contain ri-delete-confirm-cancel');
assert.ok(modalsHtml.includes('id="ri-delete-confirm-close"'), 'modals.html must contain ri-delete-confirm-close');
assert.ok(modalsHtml.includes('id="ri-delete-warning-box"'), 'modals.html must contain ri-delete-warning-box');
console.log('  [PASS] modals.html ri-delete-confirm-modal elements verified.');

// 2. Verify receiving-inventory.html button markup
const riHtml = fs.readFileSync(path.resolve(__dirname, '../src/screens/receiving-inventory/receiving-inventory.html'), 'utf-8');
assert.ok(riHtml.includes('class="ri-btn-delete" id="ri-delete-record-btn"'), 'ri-delete-record-btn must have class ri-btn-delete');
assert.ok(riHtml.includes('Delete Purchase'), 'Button must display Delete Purchase');
console.log('  [PASS] receiving-inventory.html Delete Purchase button markup verified.');

// 3. Verify receiving-inventory.css styles
const riCss = fs.readFileSync(path.resolve(__dirname, '../src/screens/receiving-inventory/receiving-inventory.css'), 'utf-8');
assert.ok(riCss.includes('.ri-btn-delete'), 'receiving-inventory.css must contain .ri-btn-delete');
assert.ok(riCss.includes('#dc2626'), 'receiving-inventory.css must style delete button with red color');
console.log('  [PASS] receiving-inventory.css .ri-btn-delete styling verified.');

// 4. Verify renderer.js integration
const rendererJs = fs.readFileSync(path.resolve(__dirname, '../src/renderer.js'), 'utf-8');
assert.ok(rendererJs.includes('function openReceivingDeleteModal('), 'renderer.js must define openReceivingDeleteModal');
assert.ok(rendererJs.includes('function closeReceivingDeleteModal('), 'renderer.js must define closeReceivingDeleteModal');
assert.ok(rendererJs.includes('openReceivingDeleteModal(ctrlNo)'), 'Delete buttons must call openReceivingDeleteModal');
assert.ok(rendererJs.includes('ri-delete-confirm-submit'), 'renderer.js must handle ri-delete-confirm-submit click');
console.log('  [PASS] renderer.js modal opening, closing, and confirmation handlers verified.');

console.log('\n================================================================');
console.log('  ALL RECEIVING INVENTORY DELETE UI TESTS PASSED SUCCESSFULLY!');
console.log('================================================================');
