// Real DOM/forms with production HTML/CSS and extracted production handlers.
// Persistence is in memory here; the separate integration suites use disposable PocketBase.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const acorn = require('acorn');
const { chromium } = require(process.env.POS_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const evidence = process.env.POS_QA_EVIDENCE || path.join(root, '.webpack', 'reported-issues-qa');
fs.mkdirSync(evidence, { recursive: true });
function extract(file, names) {
  const source = read(file);
  const tree = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  return names.map(name => {
    const node = tree.body.map(n => n.type === 'ExportNamedDeclaration' ? n.declaration : n)
      .find(n => n?.type === 'FunctionDeclaration' && n.id.name === name);
    assert.ok(node, name);
    return source.slice(node.start, node.end);
  }).join('\n');
}
const functions = extract('src/renderer.js', [
  'normalizePaymentMethods', 'getCurrencySymbol', 'formatCurrency', 'getDateKey', 'getMonthKey',
  'getConfiguredItemsPerPage', 'formatDateInputValue', 'parseAppDate', 'normalizeExpenseRecord',
  'getExpensePaidCashAmount', 'planExpenseCashAdjustment', 'populateExpensePaymentOptions',
  'renderExpensesFilterOptions', 'openExpenseModal', 'closeExpenseModal', 'setupExpensesEvents',
  'getFilteredExpenses', 'updateExpensesStats', 'updateVoidedExpensesBadge', 'renderExpensesTable',
  'renderExpensesPagination', 'deleteExpense', 'getFilteredTransactionsFromControls',
  'isCompletedReportTransaction', 'getReportItemNetSales', 'getTransactionDeliveryFee',
  'getTransactionMerchandiseNet', 'buildDailySoldItems', 'renderDailySoldItems',
  'setupTransactionReviewEvents', 'renderTransactionDetail',
  'setupInventoryEvents', 'createPocketBaseRecordId', 'getInternalUseExpenseAmount', 'describeInternalUseCost', 'saveInventoryStockChange',
  'formatSaleQuantity', 'formatQuantityValue', 'getUnitAbbreviation', 'normalizeProductUnit',
]);
const solo = extract('src/services/soloPosExpansion.js', ['planDrawerFloatEvent', 'applyDrawerFloatPlan',
  'openItemDiscountOverrideModal', 'closeItemDiscountOverrideModal', 'applyItemDiscountOverride']);
const css = read('src/index.css').replace(/@import\s+'([^']+)';/g, (_all, file) => read('src/' + file));
let browser;
(async () => {
  browser = await chromium.launch({ headless: true, channel: process.env.POS_BROWSER_CHANNEL || 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.route('**/*', route => route.abort());
  await page.route('https://pos.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('https://pos.test/');
  await page.setContent(`<style>${css}</style><main style="width:100%;padding:20px;box-sizing:border-box">`
    + read('src/screens/expenses/expenses.html') + read('src/screens/transactions/transactions.html') + read('src/screens/inventory/inventory.html')
    + '</main>' + read('src/components/modals/modals.html'));
  await page.addScriptTag({ content: `
    const isCashPaymentMethod = ${require('../src/services/paymentMethods').isCashPaymentMethod.toString()};
    const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const cloneJsonValue = value => JSON.parse(JSON.stringify(value));
    const normalizeLookup = value => String(value || '').trim().toLowerCase();
    let currentUser = { id:'qa', username:'tester', fullname:'QA Cashier', role:'Admin' };
    let currentCurrencySymbol = '₱', configuredItemsPerPage = 10;
    let expensesList = [], currentExpenseCategories = ['Utilities'];
    let expensesCurrentPage = 1, expensesPageSize = 10;
    let cashDrawerEventRecords = [], cashShiftRecords = [];
    let activeCashierShift = { id:'S1', status:'Open', startingFloat:10000, expectedCash:10000 };
    cashShiftRecords.push(activeCashierShift);
    let transactionsList = [], cart = [];
    const BUSINESS_DATASET_KEYS = { EXPENSES:'expenses', DRAWER_EVENTS:'drawer', CASH_SHIFTS:'shifts' };
    window.paymentMethods = ['Bank Transfer', 'Cash Payment', 'GCash', 'Term'];
    window.notices = [];
    function showNotice(message, type) { notices.push({message,type}); }
    const getExpenseCategories = () => currentExpenseCategories;
    const saveExpenseCategories = async categories => { currentExpenseCategories = categories; };
    const beginDataWorkflow = () => () => {};
    const runSerializedInventoryWorkflow = async work => work();
    const products = [{ id:'wire', _pbId:'wire', name:'Shop wire', unit:'meter', price:95, wholesalePrice:50, stock:10 }];
    let selectedInventoryProductId = 'wire';
    const inventoryMeta = {}, stockMovements = [], dbReady = true;
    const assertOperationalDataReady = () => {}, updateInventoryStats = () => {}, renderInventoryTable = () => {}, renderInventoryMovements = () => {};
    const db = {
      isAuthenticated: () => true,
      executeBatch: async requests => {
        const update = requests[0].body;
        return [{body:{stock:update.stock ?? (products[0].stock - update['stock-'])}}];
      }
    };
    const commitBusinessWorkflow = async ({requests = []}) => requests.length ? db.executeBatch(requests) : [];
    const closeVoidedExpensesModal = () => {};
    const exportExpensesExcel = () => {}, printExpensesList = () => {};
    const updateActiveShiftBanner = () => {}, updatePosShiftIndicator = () => {}, renderShiftsTable = () => {};
    const isCurrentUserAdmin = () => currentUser.role === 'Admin';
    const getTransactionDate = t => new Date(t.date + 'T12:00:00');
    const getTransactionDateTimeText = t => t.date;
    const getInvoiceNo = t => t.id.replace('TRX-', 'INV-');
    const transactionIndex = { getGroup:(key,value) => transactionsList.filter(t => t[key] === value) };
    const ctx = { roundMoney, formatCurrency:value => formatCurrency(value),
      getActiveShift:() => activeCashierShift, setActiveShift:value => activeCashierShift = value,
      getCashDrawerEvents:() => cashDrawerEventRecords, setCashDrawerEvents:value => cashDrawerEventRecords = value,
      getCashShiftRecords:() => cashShiftRecords, setCashShiftRecords:value => cashShiftRecords = value,
      db:{ getAuthUser:() => currentUser }, BUSINESS_DATASET_KEYS, getCart:() => cart,
      getCurrentUser:() => currentUser, showNotice, renderCart:() => {}, updateTotals:() => {} };
    ${functions}
    ${solo}
    const soloPos = { planDrawerFloatEvent, applyDrawerFloatPlan };
    setupExpensesEvents(); setupTransactionReviewEvents();
    document.getElementById('view-expenses').classList.remove('hidden');
  ` });
  await page.click('#expense-add-btn');
  assert.equal(await page.inputValue('#expense-modal-payment'), 'Cash Payment');
  await page.fill('#expense-modal-amount', '75');
  await page.fill('#expense-modal-category', 'Utilities');
  await page.fill('#expense-modal-description', 'Power');
  await page.selectOption('#expense-modal-payment', 'Cash Payment');
  await page.locator('#expense-form button[type=submit]').click();
  await page.waitForFunction(() => document.getElementById('expense-modal').classList.contains('hidden'));
  assert.equal(await page.evaluate(() => activeCashierShift.expectedCash), 9925);
  await page.locator('#expenses-list-body .product-action-btn--edit').click();
  assert.equal(await page.inputValue('#expense-modal-payment'), 'Cash Payment');
  await page.locator('#expense-form button[type=submit]').click();
  assert.equal(await page.evaluate(() => cashDrawerEventRecords.length), 1);
  console.log('PASS Native expense dropdown defaults, explicit Cash Payment save, and repeated edit');

  await page.evaluate(() => {
    expensesList = [75,750,1500,200,50].map((amount,i) => ({ id:'EXP-'+i, date:getDateKey(new Date()),
      amount, description:'Expense '+i, category:'Utilities', paymentMethod:'Cash Payment', status:'Paid' }));
    renderExpensesTable();
  });
  assert.equal(await page.textContent('#expenses-month-total'), '₱ 2,575.00');
  await page.screenshot({ path:path.join(evidence,'expenses-exact-total.png') });

  await page.evaluate(() => {
    document.getElementById('view-expenses').classList.add('hidden');
    document.getElementById('view-transactions').classList.remove('hidden');
    const items = Array.from({length:18},(_,i) => ({ id:'P'+i, name:i === 0 ? 'Door Hinges' : 'Product '+i,
      qty:i === 2 ? 0.25 : 1, price:100, unit:i === 2 ? 'kg' : 'piece',
      ...(i === 0 ? {isPriceOverridden:true, originalPrice:120, overrideReason:'Price match', authorizedBy:'Cashier: QA Cashier'} : {}) }));
    transactionsList = [{id:'TRX-QA-18', date:getDateKey(new Date()), cashier:'QA Cashier',
      method:'Cash Payment', items, itemsCount:18, total:1725, subtotal:1725, customer:'Walk-in Customer'},
      {id:'TRX-QA-SECOND', date:getDateKey(new Date()), method:'GCash', items:[{...items[0],qty:2}], total:200, itemsCount:1}];
    renderTransactionDetail(transactionsList[0]);
  });
  await page.fill('#transactions-search','hinges');
  assert.equal(await page.evaluate(() => getFilteredTransactionsFromControls().length), 2);
  await page.click('#transaction-expand-btn');
  await page.waitForSelector('#transaction-expanded-dialog[open]');
  assert.equal(await page.locator('#transaction-expanded-body .transaction-items-list > div').count(),18);
  assert.equal(await page.locator('#transaction-expanded-body .transaction-items-list').evaluate(el => getComputedStyle(el).maxHeight),'none');
  assert.ok((await page.textContent('#transaction-expanded-body')).includes('Cashier: QA Cashier'));
  assert.ok((await page.locator('#transaction-expanded-dialog').boundingBox()).width > 900);
  await page.locator('#transaction-expanded-body .transaction-items-list > div').last().scrollIntoViewIfNeeded();
  assert.ok(await page.locator('#transaction-expanded-body .transaction-items-list > div').last().isVisible());
  await page.locator('#transaction-expanded-dialog').evaluate(el => el.scrollTop = 0);
  await page.screenshot({ path:path.join(evidence,'expanded-transaction.png') });
  await page.keyboard.press('Escape');
  await page.click('#transactions-daily-items-btn');
  await page.waitForSelector('#transactions-daily-dialog[open]');
  assert.equal(await page.locator('#transactions-daily-items-body tr').count(),18);
  assert.ok((await page.textContent('#transactions-daily-summary')).includes('1,925.00'));
  assert.equal(await page.locator('#transactions-daily-items-body tr').filter({hasText:'Door Hinges'}).locator('td').nth(2).textContent(),'3');
  await page.screenshot({ path:path.join(evidence,'daily-items-sold.png') });
  await page.fill('#transactions-daily-date','2000-01-01');
  await page.dispatchEvent('#transactions-daily-date','change');
  assert.ok((await page.textContent('#transactions-daily-items-body')).includes('No completed sales'));
  await page.setViewportSize({width:800,height:600});
  assert.ok((await page.locator('#transactions-daily-dialog').boundingBox()).width <= 800);
  await page.locator('#transactions-daily-dialog [data-close-review]').click();
  console.log('PASS Product search, 18-item expanded details, override audit, daily grouping, date change and small window');

  await page.evaluate(() => {
    currentUser.role = 'Cashier';
    cart = [{id:'P1',cartKey:'P1-piece',name:'Door Hinges',qty:1,price:120,originalPrice:120,unit:'piece'}];
    openItemDiscountOverrideModal('P1-piece');
  });
  assert.equal(await page.locator('#item-override-price').getAttribute('placeholder'),'0.00');
  await page.evaluate(() => applyItemDiscountOverride('P1-piece','100','amount',0,''));
  assert.equal(await page.evaluate(() => cart[0].price),120);
  await page.evaluate(() => applyItemDiscountOverride('P1-piece','100','amount',0,'Price match'));
  assert.equal(await page.evaluate(() => cart[0].price),100);
  assert.equal(await page.evaluate(() => cart[0].authorizedBy),'Cashier: QA Cashier');
  assert.deepEqual(errors,[]);
  console.log('PASS Cashier override form and required reason; zero browser runtime errors');

  await page.evaluate(() => {
    currentUser.role = 'Admin';
    document.querySelectorAll('.view-panel').forEach(view => view.classList.add('hidden'));
    document.getElementById('view-inventory').classList.remove('hidden');
    setupInventoryEvents();
  });
  await page.click('#inv-stock-out-btn');
  assert.equal(await page.inputValue('#stock-out-reason'), '');
  await page.fill('#stock-modal-qty', '2');
  await page.selectOption('#stock-out-reason', 'record-expense');
  assert.match(await page.textContent('#stock-out-expense-preview'), /100\.00 expense/);
  const expenseCount = await page.evaluate(() => expensesList.length);
  await page.click('#stock-modal-save');
  await page.waitForSelector('#stock-modal', { state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => [products[0].stock, expensesList[0].amount, expensesList[0].paymentMethod]),
    [8, 100, 'Inventory use (non-cash)']);
  await page.click('#inv-stock-out-btn');
  assert.equal(await page.inputValue('#stock-out-reason'), '');
  await page.selectOption('#stock-out-reason', 'already-expensed');
  await page.fill('#stock-modal-qty', '0.5');
  await page.click('#stock-modal-save');
  await page.waitForSelector('#stock-modal', { state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => [products[0].stock, expensesList.length]), [7.5, expenseCount + 1]);
  await page.click('#inv-stock-out-btn');
  await page.fill('#stock-modal-qty', '1');
  await page.click('#stock-modal-save');
  await page.waitForSelector('#stock-modal', { state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => [products[0].stock, expensesList.length]), [6.5, expenseCount + 1]);
  await page.click('#inv-stock-in-btn');
  assert.equal(await page.locator('#stock-out-options').isVisible(), false);
  await page.click('#stock-modal-cancel');
  await page.evaluate(() => openExpenseModal(expensesList[0].id));
  assert.ok(await page.locator('#expense-modal-payment').isDisabled());
  await page.evaluate(() => { closeExpenseModal(); openExpenseModal(); });
  assert.ok(await page.locator('#expense-modal-payment').isEnabled());
  assert.deepEqual(errors, []);
  console.log('PASS Internal-use preview, both stock-out choices, ordinary form reset and non-cash expense editing');
  fs.writeFileSync(path.join(evidence,'ui-results.json'),JSON.stringify({passed:true, errors, evidence},null,2));
})().catch(error => { console.error(error.stack); process.exitCode=1; }).finally(async () => { await browser?.close(); });
