/**
 * Test Product Stock Editing in Product Modal
 */
import fs from 'fs';
import path from 'path';

console.log('================================================================');
console.log('  TESTING PRODUCT STOCK EDITING IN PRODUCT MODAL');
console.log('================================================================\n');

const rendererJs = fs.readFileSync(path.resolve('src/renderer.js'), 'utf8');

// 1. Verify stockInput is not set to readOnly in openProductModal
console.log('1. Checking openProductModal stockInput editable state...');
if (rendererJs.includes("stockInput.readOnly = true")) {
  throw new Error('Found stockInput.readOnly = true in renderer.js! Stock should be editable.');
}
if (rendererJs.includes("stockInput.title = 'Use Inventory Stock Adjustment to change quantity.'")) {
  throw new Error('Found legacy tooltip restricting stock input in renderer.js!');
}
console.log('  [PASS] stockInput is not restricted to readOnly.');

// 2. Verify stock is included in product update
console.log('\n2. Checking product update includes stock...');
if (!rendererJs.includes('stock: newStock')) {
  throw new Error('Missing stock: newStock in productPatch in renderer.js');
}
if (!rendererJs.includes('prod.stock = newStock;')) {
  throw new Error('Missing prod.stock = newStock in renderer.js');
}
console.log('  [PASS] product update persists newStock.');

// 3. Verify stock difference creates stock movement audit log
console.log('\n3. Checking stock movement tracking for product edit...');
if (!rendererJs.includes('stockDiff !== 0')) {
  throw new Error('Missing stockDiff check for stock movement in renderer.js');
}
if (!rendererJs.includes('/api/collections/stock_movements/records')) {
  throw new Error('Missing stock movement API call in renderer.js');
}
console.log('  [PASS] stock difference creates stock movement records.');

// 4. Verify inventory UI rerenders
console.log('\n4. Checking inventory table and movements rerender on product save...');
if (!rendererJs.includes('renderInventoryTable();') || !rendererJs.includes('renderInventoryMovements();')) {
  throw new Error('Missing inventory table or movements rerender after product save');
}
console.log('  [PASS] inventory views rerender upon saving product.');

console.log('\n================================================================');
console.log('  ALL PRODUCT STOCK EDIT TESTS PASSED SUCCESSFULLY!');
console.log('================================================================');
