// Runs the actual POS event setup and cart correction functions in isolation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const acorn = require('acorn');

const root = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/services/soloPosExpansion.js'), 'utf8');
const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
function getFunction(name) {
  const node = ast.body.map(n => n.declaration || n)
    .find(n => n.type === 'FunctionDeclaration' && n.id.name === name);
  assert.ok(node, 'Missing production function: ' + name);
  return source.slice(node.start, node.end);
}
function fixture() {
  const cart = [{ name: 'Tape', qty: 1 }, { name: 'Coupling 3/4', qty: 2 }];
  const handlers = [];
  const clicks = new Map();
  const search = { tagName: 'INPUT', value: '', focused: false, selected: false,
    focus() { this.focused = true; document.activeElement = this; },
    select() { this.selected = true; },
  };
  const button = { tagName: 'BUTTON', addEventListener(type, fn) { clicks.set(type, fn); } };
  const body = { tagName: 'BODY' };
  const document = { activeElement: body, addEventListener(type, fn) {
    if (type === 'keydown') handlers.push(fn);
  }, getElementById(id) {
    if (id === 'pos-error-correct-btn') return button;
    if (id === 'pos-search') return search;
    if (id === 'view-pos') return { classList: { contains: () => false } };
    return null;
  } };
  const ctx = { getCart: () => cart, showNotice() {}, renderCart() {}, updateTotals() {} };
  const context = vm.createContext({ document, ctx, setupPosCustomerDropdownEvents() {} });
  vm.runInContext(getFunction('errorCorrectLastCartItem') + '\n'
    + getFunction('setupPosExpansionEvents') + '\nsetupPosExpansionEvents();', context);
  function key(options = {}) {
    const event = { key: 'Backspace', defaultPrevented: false, repeat: false,
      preventDefault() { this.defaultPrevented = true; }, ...options,
    };
    for (const handler of handlers) handler(event);
    return event;
  }
  return { cart, document, search, body, key, click: () => clicks.get('click')() };
}
let failed = 0;
function test(name, run) {
  try { run(); console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.message); }
}
for (const [name, focus] of [
  ['empty search', { tagName: 'INPUT', value: '' }],
  ['search with text', { tagName: 'INPUT', value: 'coupling' }],
  ['page body after focus leaves search', { tagName: 'BODY' }],
  ['catalog button', { tagName: 'BUTTON' }],
  ['contenteditable field', { tagName: 'DIV', isContentEditable: true }],
  ['dialog close button', { tagName: 'BUTTON' }],
  ['payment field', { tagName: 'INPUT', type: 'number', value: '' }],
]) {
  test('Backspace never changes cart from ' + name, () => {
    const f = fixture(); const before = JSON.stringify(f.cart);
    f.document.activeElement = focus;
    for (let i = 0; i < 20; i++) f.key({ repeat: i > 0 });
    assert.equal(JSON.stringify(f.cart), before);
  });
}
test('clearing search then losing focus cannot turn held Backspace into cart removal', () => {
  const f = fixture(); const before = JSON.stringify(f.cart);
  f.document.activeElement = f.search;
  f.key(); f.document.activeElement = f.body;
  for (let i = 0; i < 10; i++) f.key({ repeat: true });
  assert.equal(JSON.stringify(f.cart), before);
});
test('Backspace keeps its normal input behavior', () => {
  const f = fixture(); f.document.activeElement = f.search;
  assert.equal(f.key().defaultPrevented, false);
});
test('modified Backspace cannot change the cart', () => {
  const f = fixture(); const before = JSON.stringify(f.cart);
  for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey']) f.key({ [modifier]: true });
  assert.equal(JSON.stringify(f.cart), before);
});
test('Error Correct button still decrements and removes only the last item', () => {
  const f = fixture(); f.click();
  assert.deepEqual(f.cart, [{ name: 'Tape', qty: 1 }, { name: 'Coupling 3/4', qty: 1 }]);
  f.click(); assert.deepEqual(f.cart, [{ name: 'Tape', qty: 1 }]);
});
test('F2 still focuses and selects search without changing the cart', () => {
  const f = fixture(); const before = JSON.stringify(f.cart);
  assert.equal(f.key({ key: 'F2' }).defaultPrevented, true);
  assert.equal(f.search.focused, true); assert.equal(f.search.selected, true);
  assert.equal(JSON.stringify(f.cart), before);
});
if (failed) process.exitCode = 1;
else console.log('Verified 12 POS keyboard regression cases.');
