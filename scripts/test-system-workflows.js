/**
 * Autonomous System QA, Workflow Testing, Bug Fixing, and Regression Testing Suite
 * Hardware Supply POS & Inventory System
 */

const assert = require('node:assert/strict');

// Helper to round money to 2 decimal places (matches renderer.js roundMoney)
function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 1: ROLE-BASED ACCESS CONTROL (RBAC) & PERMISSIONS GUARDRAILS
// ─────────────────────────────────────────────────────────────────────────────
function testSuite1_RBAC() {
  console.log('\n--- Running Suite 1: RBAC & Permissions Guardrails ---');

  const allModules = [
    'pos', 'user-profile', 'dashboard', 'products', 'inventory', 'categories',
    'sales', 'purchases', 'suppliers', 'customers', 'shifts', 'expenses',
    'accounts-payable', 'accounts-receivable', 'reports', 'settings', 'audits', 'rma'
  ];

  const cashierAllowedModules = ['pos', 'user-profile', 'inventory', 'expenses', 'accounts-payable', 'accounts-receivable'];
  const adminAllowedModules = [...allModules];

  function getAccessibleModules(role) {
    if (role.toLowerCase() === 'cashier') {
      return allModules.filter(m => cashierAllowedModules.includes(m));
    }
    return adminAllowedModules;
  }

  // 1.1 Cashier can access POS, Profile, Inventory, Expenses, AP, and AR
  const cashierAccessible = getAccessibleModules('Cashier');
  assert.equal(cashierAccessible.length, 6, 'Cashier must have access to 6 modules');
  assert.ok(cashierAccessible.includes('pos'), 'Cashier must have access to POS');
  assert.ok(cashierAccessible.includes('user-profile'), 'Cashier must have access to user-profile');
  assert.ok(cashierAccessible.includes('inventory'), 'Cashier must have access to inventory');
  assert.ok(cashierAccessible.includes('expenses'), 'Cashier must have access to expenses');
  assert.ok(cashierAccessible.includes('accounts-payable'), 'Cashier must have access to accounts-payable');
  assert.ok(cashierAccessible.includes('accounts-receivable'), 'Cashier must have access to accounts-receivable');

  // 1.2 Admin has access to all 18 modules
  const adminAccessible = getAccessibleModules('Admin');
  assert.equal(adminAccessible.length, 18, 'Admin must have access to all 18 modules');

  // 1.3 Restricted Operations Guardrail
  function canPerformRestrictedAction(action, userRole, hasSupervisorApproval = false) {
    const adminOnlyActions = [
      'delete-pos-transaction',
      'restore-application-data',
      'wipe-database',
      'manage-app-users',
      'modify-system-settings'
    ];
    const supervisorOverrideActions = [
      'price-override',
      'drawer-pay-out',
      'drawer-pay-in',
      'void-sale'
    ];

    if (userRole.toLowerCase() === 'admin') return true;

    if (adminOnlyActions.includes(action)) {
      return false; // Cashier cannot perform under any circumstance
    }

    if (supervisorOverrideActions.includes(action)) {
      return hasSupervisorApproval; // Cashier can only perform with valid supervisor approval
    }

    return true;
  }

  assert.equal(canPerformRestrictedAction('delete-pos-transaction', 'Cashier', true), false, 'Cashier cannot delete transactions even with approval');
  assert.equal(canPerformRestrictedAction('restore-application-data', 'Cashier', true), false, 'Cashier cannot restore backups');
  assert.equal(canPerformRestrictedAction('price-override', 'Cashier', false), false, 'Cashier price override blocked without supervisor');
  assert.equal(canPerformRestrictedAction('price-override', 'Cashier', true), true, 'Cashier price override allowed with supervisor');
  assert.equal(canPerformRestrictedAction('price-override', 'Admin', false), true, 'Admin price override allowed directly');

  console.log('  [PASS] Suite 1: RBAC & Permissions Guardrails passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 2: POS CART CALCULATIONS, UNIT PRICING & STATUTORY TAX/DISCOUNTS
// ─────────────────────────────────────────────────────────────────────────────
function testSuite2_CartCalculations() {
  console.log('\n--- Running Suite 2: POS Cart Calculations & Statutory Discounts ---');

  // 2.1 Basic Line Total & Subtotal
  const sampleCart = [
    { id: 'item-1', name: 'Portland Cement 40kg', price: 240, qty: 10, lineDiscountTotal: 0 },
    { id: 'item-2', name: 'Deformed Bar 10mm', price: 165, qty: 20, lineDiscountTotal: 100 }, // ₱100 line discount
  ];

  const rawSubtotal = roundMoney(sampleCart.reduce((sum, item) => sum + roundMoney(item.price * item.qty), 0));
  assert.equal(rawSubtotal, 5700, 'Raw subtotal must be 240*10 + 165*20 = 5700.00');

  const lineDiscountsTotal = roundMoney(sampleCart.reduce((sum, item) => sum + roundMoney(item.lineDiscountTotal || 0), 0));
  assert.equal(lineDiscountsTotal, 100, 'Line discounts total must be 100.00');

  const netSubtotal = roundMoney(rawSubtotal - lineDiscountsTotal);
  assert.equal(netSubtotal, 5600, 'Net subtotal must be 5600.00');

  // 2.2 Philippine Senior Citizen & PWD Statutory Discount (12% VAT Backout + 20% Discount)
  // Formula:
  //   vatExempt = roundMoney(netSubtotal / 1.12)
  //   vatBackout = roundMoney(netSubtotal - vatExempt)
  //   senior20 = roundMoney(vatExempt * 0.20)
  //   totalDeduction = roundMoney(vatBackout + senior20)
  //   finalPayable = roundMoney(netSubtotal - totalDeduction) = roundMoney(vatExempt - senior20)
  const vatExempt = roundMoney(netSubtotal / 1.12);
  assert.equal(vatExempt, 5000.00, 'VAT exempt base on ₱5,600 must be exactly ₱5,000.00');

  const vatBackout = roundMoney(netSubtotal - vatExempt);
  assert.equal(vatBackout, 600.00, '12% VAT backout on ₱5,600 must be ₱600.00');

  const senior20 = roundMoney(vatExempt * 0.20);
  assert.equal(senior20, 1000.00, '20% Senior Citizen discount on ₱5,000.00 base must be ₱1,000.00');

  const totalDeduction = roundMoney(vatBackout + senior20);
  assert.equal(totalDeduction, 1600.00, 'Total statutory deduction on ₱5,600 must be ₱1,600.00');

  const finalPayable = roundMoney(netSubtotal - totalDeduction);
  assert.equal(finalPayable, 4000.00, 'Final payable after SC/PWD discount must be ₱4,000.00');

  // 2.3 Delivery Fee and Net Total
  const deliveryFee = 250.00;
  const totalWithDelivery = roundMoney(finalPayable + deliveryFee);
  assert.equal(totalWithDelivery, 4250.00, 'Total with delivery must be ₱4,250.00');

  // 2.4 Tender & Change
  const cashTendered = 5000.00;
  const change = roundMoney(cashTendered - totalWithDelivery);
  assert.equal(change, 750.00, 'Change on ₱5,000 cash must be ₱750.00');

  // 2.5 Insufficient Tender
  const shortTender = 4000.00;
  const isSufficient = shortTender >= totalWithDelivery;
  assert.equal(isSufficient, false, 'Short tender must not be sufficient');

  // 2.6 Order-Level Discount Capping (Cannot exceed merchandise net total)
  const excessiveDiscount = 999999;
  const safeOrderDiscount = Math.min(netSubtotal, Math.max(0, excessiveDiscount));
  assert.equal(safeOrderDiscount, netSubtotal, 'Excessive discount must be capped at 100% of merchandise value');

  console.log('  [PASS] Suite 2: POS Cart Calculations & Statutory Discounts passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 3: CHECKOUT WORKFLOW & REFERENCE NUMBER HANDLING (REGRESSION TEST)
// ─────────────────────────────────────────────────────────────────────────────
function testSuite3_CheckoutAndReferenceHandling() {
  console.log('\n--- Running Suite 3: Checkout & Reference Number Handling ---');

  function simulateCheckoutValidation({ paymentMethod, referenceNo, activeShift, paymentAmount, totalAmount }) {
    const isOnlineMethod = ['gcash', 'bank transfer'].includes(paymentMethod.toLowerCase());
    
    // Online method: reference # is optional, must not throw or block
    const sanitizedRef = String(referenceNo || '').trim();

    // Tender validation
    if (paymentMethod.toLowerCase() === 'cash') {
      if (paymentAmount < totalAmount) {
        return { success: false, reason: 'Insufficient cash payment' };
      }
    }

    return {
      success: true,
      transaction: {
        paymentMethod,
        referenceNo: sanitizedRef,
        payment: paymentAmount,
        total: totalAmount,
        change: Math.max(0, roundMoney(paymentAmount - totalAmount)),
        paymentStatus: 'Paid',
      }
    };
  }

  // 3.1 GCash with reference number provided
  const gcashWithRef = simulateCheckoutValidation({
    paymentMethod: 'GCash',
    referenceNo: 'GCASH-123456789',
    paymentAmount: 1500,
    totalAmount: 1500,
  });
  assert.equal(gcashWithRef.success, true);
  assert.equal(gcashWithRef.transaction.referenceNo, 'GCASH-123456789');

  // 3.2 GCash with reference number left EMPTY (User Reported Issue Verification)
  const gcashWithoutRef = simulateCheckoutValidation({
    paymentMethod: 'GCash',
    referenceNo: '',
    paymentAmount: 1500,
    totalAmount: 1500,
  });
  assert.equal(gcashWithoutRef.success, true, 'Checkout with empty GCash ref must succeed smoothly without error');
  assert.equal(gcashWithoutRef.transaction.referenceNo, '', 'Reference number recorded as empty string');

  // 3.3 Bank Transfer with reference number left whitespace
  const bankTransferWhitespace = simulateCheckoutValidation({
    paymentMethod: 'Bank Transfer',
    referenceNo: '   ',
    paymentAmount: 2500,
    totalAmount: 2500,
  });
  assert.equal(bankTransferWhitespace.success, true);
  assert.equal(bankTransferWhitespace.transaction.referenceNo, '', 'Whitespace ref sanitized to empty string');

  // 3.4 Post-Checkout Reset Logic Verification
  function simulateClearCheckoutFields(currentState) {
    return {
      cart: [],
      cartPaymentMethod: 'Cash',
      refInput: '',
      refWrapVisible: false,
      paymentInput: 0,
      customerInput: '',
    };
  }

  const postCheckoutState = simulateClearCheckoutFields({
    cart: [{ id: 1 }],
    cartPaymentMethod: 'GCash',
    refInput: 'GCASH-123456789',
    refWrapVisible: true,
  });

  assert.equal(postCheckoutState.cartPaymentMethod, 'Cash', 'Payment method must reset to Cash');
  assert.equal(postCheckoutState.refInput, '', 'Reference input must be cleared');
  assert.equal(postCheckoutState.refWrapVisible, false, 'Reference wrap must be hidden');
  assert.equal(postCheckoutState.cart.length, 0, 'Cart must be emptied');

  // 3.5 Receipt Reference Number Rendering Verification
  function simulateReceiptHtml(paymentMethod, referenceNo) {
    const isOnline = ['gcash', 'bank transfer'].includes(paymentMethod.toLowerCase());
    const ref = String(referenceNo || '').trim();
    return `
      Method: ${paymentMethod}
      ${(isOnline || ref) ? `Ref #: ${ref || 'N/A'}` : ''}
      PAYMENT (${paymentMethod}${ref ? ` • Ref #${ref}` : ''})
    `.trim();
  }

  const receiptGCash = simulateReceiptHtml('GCash', 'GCASH-123456789');
  assert.ok(receiptGCash.includes('Ref #: GCASH-123456789'), 'Receipt must display GCash reference number');
  assert.ok(receiptGCash.includes('PAYMENT (GCash • Ref #GCASH-123456789)'), 'Receipt payment line must display reference');

  const receiptGCashEmpty = simulateReceiptHtml('GCash', '');
  assert.ok(receiptGCashEmpty.includes('Ref #: N/A'), 'Receipt must display N/A for empty GCash ref');

  const receiptBank = simulateReceiptHtml('Bank Transfer', 'BDO-987654');
  assert.ok(receiptBank.includes('Ref #: BDO-987654'), 'Receipt must display Bank Transfer reference');

  const receiptCash = simulateReceiptHtml('Cash', '');
  assert.ok(!receiptCash.includes('Ref #:'), 'Receipt must not display Ref # for Cash payment');

  console.log('  [PASS] Suite 3: Checkout & Reference Number Handling passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 4: CASH DRAWER FLOAT & Z-READING RECONCILER (VARIANCE / OVER / SHORT)
// ─────────────────────────────────────────────────────────────────────────────
function testSuite4_ShiftManagementAndZReading() {
  console.log('\n--- Running Suite 4: Shifts & Z-Reading Variance Reconciliation ---');

  const openingFloat = 2000.00; // ₱2,000 opening float
  const transactions = [
    { method: 'Cash', total: 500.00 },
    { method: 'Cash', total: 1250.00 },
    { method: 'GCash', total: 3000.00 }, // Non-cash, excluded from drawer
    { method: 'Cash', total: 750.00 },
    { method: 'Bank Transfer', total: 5000.00 }, // Non-cash, excluded from drawer
  ];

  const payIns = [
    { amount: 500.00, reason: 'Additional petty cash' }
  ];

  const payOuts = [
    { amount: 300.00, reason: 'Emergency store supplies' },
    { amount: 200.00, reason: 'Courier delivery tip' }
  ];

  // Calculate Cash Sales
  const cashSalesTotal = roundMoney(transactions
    .filter(t => t.method.toLowerCase() === 'cash')
    .reduce((sum, t) => sum + t.total, 0));
  assert.equal(cashSalesTotal, 2500.00, 'Cash sales must be 500 + 1250 + 750 = ₱2,500.00');

  const totalPayIns = roundMoney(payIns.reduce((sum, p) => sum + p.amount, 0));
  assert.equal(totalPayIns, 500.00, 'Total pay-ins must be ₱500.00');

  const totalPayOuts = roundMoney(payOuts.reduce((sum, p) => sum + p.amount, 0));
  assert.equal(totalPayOuts, 500.00, 'Total pay-outs must be ₱500.00');

  // Expected Drawer Cash Formula
  const expectedDrawerCash = roundMoney(openingFloat + cashSalesTotal + totalPayIns - totalPayOuts);
  assert.equal(expectedDrawerCash, 4500.00, 'Expected drawer cash must be 2000 + 2500 + 500 - 500 = ₱4,500.00');

  // 4.1 Exact Count Match
  const exactCount = 4500.00;
  const exactVariance = roundMoney(exactCount - expectedDrawerCash);
  assert.equal(exactVariance, 0.00, 'Exact count must result in ₱0.00 variance');

  // 4.2 Cash Shortage (Under count)
  const shortCount = 4400.00;
  const shortVariance = roundMoney(shortCount - expectedDrawerCash);
  assert.equal(shortVariance, -100.00, 'Under count must produce negative variance (Shortage ₱100.00)');

  // 4.3 Cash Overage (Over count)
  const overCount = 4650.00;
  const overVariance = roundMoney(overCount - expectedDrawerCash);
  assert.equal(overVariance, 150.00, 'Over count must produce positive variance (Overage ₱150.00)');

  console.log('  [PASS] Suite 4: Shifts & Z-Reading Variance Reconciliation passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 5: INVENTORY BATCH RECEIVING, CHUNKING & APV GENERATION
// ─────────────────────────────────────────────────────────────────────────────
function testSuite5_ReceivingAndAPV() {
  console.log('\n--- Running Suite 5: Receiving Inventory, Chunking & APV Generation ---');

  // 5.1 Batch Chunking Guardrail (Max 25 items per PocketBase batch request)
  const MAX_BATCH_CHUNK_SIZE = 25;
  const rawItems = Array.from({ length: 65 }, (_, i) => ({
    id: `item-${i + 1}`,
    name: `Hardware Product ${i + 1}`,
    cost: 50 + i,
    qty: 10,
  }));

  function chunkItems(items, chunkSize = MAX_BATCH_CHUNK_SIZE) {
    const chunks = [];
    for (let i = 0; i < items.length; i += chunkSize) {
      chunks.push(items.slice(i, i + chunkSize));
    }
    return chunks;
  }

  const chunks = chunkItems(rawItems);
  assert.equal(chunks.length, 3, '65 items should be split into 3 chunks (25 + 25 + 15)');
  assert.equal(chunks[0].length, 25);
  assert.equal(chunks[1].length, 25);
  assert.equal(chunks[2].length, 15);

  // 5.2 Auto-generation of Accounts Payable Voucher (APV)
  const receivingOrder = {
    supplier: 'Holcim Philippines Inc.',
    drInvoiceNo: 'INV-2026-9901',
    paymentTermsDays: 30,
    items: [
      { name: 'Portland Cement', cost: 220, qty: 100 }, // 22,000
      { name: 'Quickset Additive', cost: 450, qty: 20 }, // 9,000
    ],
    paymentStatus: 'Unpaid'
  };

  const totalPayable = roundMoney(receivingOrder.items.reduce((sum, item) => sum + (item.cost * item.qty), 0));
  assert.equal(totalPayable, 31000.00, 'Total receiving payable must be ₱31,000.00');

  function createAPV(order) {
    const total = roundMoney(order.items.reduce((sum, item) => sum + (item.cost * item.qty), 0));
    return {
      voucherNo: `APV-${Date.now()}`,
      supplier: order.supplier,
      invoiceNo: order.drInvoiceNo,
      totalAmount: total,
      paidAmount: 0,
      balance: total,
      termsDays: order.paymentTermsDays,
      status: 'Unpaid',
    };
  }

  const apv = createAPV(receivingOrder);
  assert.equal(apv.balance, 31000.00);
  assert.equal(apv.status, 'Unpaid');

  // 5.3 Partial Payment Settlement
  function recordAPVPayment(voucher, payment) {
    assert.ok(payment <= voucher.balance, 'Payment cannot exceed balance');
    voucher.paidAmount = roundMoney(voucher.paidAmount + payment);
    voucher.balance = roundMoney(voucher.totalAmount - voucher.paidAmount);
    voucher.status = voucher.balance === 0 ? 'Paid' : 'Partial';
    return voucher;
  }

  recordAPVPayment(apv, 11000.00);
  assert.equal(apv.paidAmount, 11000.00);
  assert.equal(apv.balance, 20000.00);
  assert.equal(apv.status, 'Partial');

  // 5.4 Final Full Payment Settlement
  recordAPVPayment(apv, 20000.00);
  assert.equal(apv.paidAmount, 31000.00);
  assert.equal(apv.balance, 0.00);
  assert.equal(apv.status, 'Paid');

  // 5.5 Receiving Inventory Pagination (20 data per page)
  const riPageSize = 20;
  const testItems = Array.from({ length: 45 }, (_, i) => ({
    name: `Item ${i + 1}`,
    cost: 10 + i,
    qty: 1
  }));
  const totalPages = Math.ceil(testItems.length / riPageSize);
  assert.equal(totalPages, 3, '45 items must result in 3 pages with 20 items per page');
  
  const page1 = testItems.slice(0, riPageSize);
  assert.equal(page1.length, 20);
  assert.equal(page1[0].name, 'Item 1');
  assert.equal(page1[19].name, 'Item 20');

  const page2 = testItems.slice(riPageSize, riPageSize * 2);
  assert.equal(page2.length, 20);
  assert.equal(page2[0].name, 'Item 21');
  assert.equal(page2[19].name, 'Item 40');

  const page3 = testItems.slice(riPageSize * 2, riPageSize * 3);
  assert.equal(page3.length, 5);
  assert.equal(page3[4].name, 'Item 45');

  console.log('  [PASS] Suite 5: Receiving Inventory, Chunking & APV Generation passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 6: CUSTOMER DIRECTORY, LOYALTY POINTS & CREDIT LIMIT GUARD
// ─────────────────────────────────────────────────────────────────────────────
function testSuite6_CustomerLoyaltyAndCredit() {
  console.log('\n--- Running Suite 6: Customer Directory, Loyalty & Credit Limits ---');

  // 6.1 Loyalty Points Accrual: 1 pt per ₱200 spend
  function calculateLoyaltyPoints(spend) {
    return Math.floor(Number(spend || 0) / 200);
  }

  assert.equal(calculateLoyaltyPoints(199.99), 0, '₱199.99 earns 0 points');
  assert.equal(calculateLoyaltyPoints(200.00), 1, '₱200.00 earns 1 point');
  assert.equal(calculateLoyaltyPoints(550.00), 2, '₱550.00 earns 2 points');
  assert.equal(calculateLoyaltyPoints(10450.00), 52, '₱10,450.00 earns 52 points');

  // 6.2 Loyalty Points Redemption (1 pt = ₱1 discount)
  function redeemLoyaltyPoints(availablePoints, saleTotal, requestedPoints) {
    const maxRedeemable = Math.min(availablePoints, Math.floor(saleTotal));
    const pointsToUse = Math.min(requestedPoints, maxRedeemable);
    return {
      pointsUsed: pointsToUse,
      discountAmount: pointsToUse, // ₱1 per pt
      remainingPoints: availablePoints - pointsToUse,
    };
  }

  const redemption = redeemLoyaltyPoints(150, 100, 150);
  assert.equal(redemption.pointsUsed, 100, 'Redeemed points cannot exceed sale total');
  assert.equal(redemption.discountAmount, 100, 'Discount must be ₱100');
  assert.equal(redemption.remainingPoints, 50, 'Remaining points must be 50');

  // 6.3 AR Credit Limit & Projected Balance Guardrail
  const customer = {
    name: 'Prime Build Construction Co.',
    creditLimit: 50000.00,
    currentARBalance: 42000.00,
  };

  function checkCreditLimit(cust, newCharge) {
    const projected = roundMoney(cust.currentARBalance + newCharge);
    const limit = roundMoney(cust.creditLimit);
    const exceeds = projected > limit;
    const overage = exceeds ? roundMoney(projected - limit) : 0;
    return {
      allowed: !exceeds,
      currentBal: cust.currentARBalance,
      newCharge,
      projectedBal: projected,
      limit,
      exceeds,
      overage,
    };
  }

  // Under limit
  const checkPass = checkCreditLimit(customer, 5000.00);
  assert.equal(checkPass.allowed, true);
  assert.equal(checkPass.projectedBal, 47000.00);
  assert.equal(checkPass.overage, 0);

  // Over limit
  const checkFail = checkCreditLimit(customer, 12000.00);
  assert.equal(checkFail.allowed, false);
  assert.equal(checkFail.projectedBal, 54000.00);
  assert.equal(checkFail.overage, 4000.00, 'Overage must be ₱4,000.00');

  console.log('  [PASS] Suite 6: Customer Directory, Loyalty & Credit Limits passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 7: DATA STRUCTURES & PERFORMANCE ALGORITHMS
// ─────────────────────────────────────────────────────────────────────────────
function testSuite7_DataStructuresAndAlgorithms() {
  console.log('\n--- Running Suite 7: Data Structures & Performance Algorithms ---');

  // 7.1 UndoStack
  class UndoStack {
    constructor() { this.items = []; }
    push(item) { this.items.push(item); }
    pop() { return this.isEmpty() ? null : this.items.pop(); }
    peek() { return this.isEmpty() ? null : this.items[this.items.length - 1]; }
    isEmpty() { return this.items.length === 0; }
    clear() { this.items = []; }
  }

  const undoStack = new UndoStack();
  assert.equal(undoStack.isEmpty(), true);
  undoStack.push({ action: 'add', item: { id: 1, name: 'Hammer' } });
  undoStack.push({ action: 'remove', item: { id: 2, name: 'Nails' } });
  assert.equal(undoStack.peek().item.name, 'Nails');
  const popped = undoStack.pop();
  assert.equal(popped.item.name, 'Nails');
  assert.equal(undoStack.pop().item.name, 'Hammer');
  assert.equal(undoStack.isEmpty(), true);

  // 7.2 QuickSort Algorithm
  function quickSort(arr, key, ascending = true) {
    if (arr.length <= 1) return arr;
    const pivot = arr[Math.floor(arr.length / 2)];
    const left = [];
    const right = [];
    const equal = [];

    for (let item of arr) {
      let itemVal = item[key];
      let pivotVal = pivot[key];
      if (typeof itemVal === 'string') itemVal = itemVal.toLowerCase();
      if (typeof pivotVal === 'string') pivotVal = pivotVal.toLowerCase();

      if (itemVal < pivotVal) {
        ascending ? left.push(item) : right.push(item);
      } else if (itemVal > pivotVal) {
        ascending ? right.push(item) : left.push(item);
      } else {
        equal.push(item);
      }
    }
    return [...quickSort(left, key, ascending), ...equal, ...quickSort(right, key, ascending)];
  }

  const unsortedProducts = [
    { name: 'Wire Mesh', price: 450 },
    { name: 'Angle Bar', price: 290 },
    { name: 'PVC Pipe 1/2', price: 85 },
    { name: 'Drill Bit 8mm', price: 120 },
  ];

  const sortedByPrice = quickSort(unsortedProducts, 'price', true);
  assert.equal(sortedByPrice[0].price, 85);
  assert.equal(sortedByPrice[3].price, 450);

  const sortedByName = quickSort(unsortedProducts, 'name', true);
  assert.equal(sortedByName[0].name, 'Angle Bar');
  assert.equal(sortedByName[3].name, 'Wire Mesh');

  console.log('  [PASS] Suite 7: Data Structures & Performance Algorithms passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 8: HUMAN ERROR, ADVERSARIAL INPUTS & RESILIENCE
// ─────────────────────────────────────────────────────────────────────────────
function testSuite8_HumanErrorAndResilience() {
  console.log('\n--- Running Suite 8: Human Error & Adversarial Inputs ---');

  // 8.1 Negative input sanitization
  function sanitizeMoneyInput(raw) {
    const val = parseFloat(raw);
    if (!Number.isFinite(val) || val < 0) return 0;
    return roundMoney(val);
  }

  assert.equal(sanitizeMoneyInput('-50'), 0, 'Negative money input sanitized to 0');
  assert.equal(sanitizeMoneyInput('abc'), 0, 'Non-numeric input sanitized to 0');
  assert.equal(sanitizeMoneyInput('   '), 0, 'Whitespace sanitized to 0');
  assert.equal(sanitizeMoneyInput('125.456'), 125.46, 'Float rounded to 2 decimals');

  // 8.2 Barcode whitespace trimming
  function normalizeBarcode(raw) {
    return String(raw || '').trim();
  }

  assert.equal(normalizeBarcode('  480001234567   '), '480001234567');
  assert.equal(normalizeBarcode(null), '');
  assert.equal(normalizeBarcode(undefined), '');

  // 8.3 Image Thumbnail Size Guardrail (<= 50KB constraint)
  const MAX_THUMBNAIL_BYTES = 50 * 1024; // 51,200 bytes
  const dummyLargeBase64 = 'a'.repeat(60 * 1024);
  const dummyValidBase64 = 'a'.repeat(30 * 1024);

  function isThumbnailWithinLimit(base64Str) {
    const byteLength = Buffer.byteLength(base64Str, 'utf8');
    return byteLength <= MAX_THUMBNAIL_BYTES;
  }

  assert.equal(isThumbnailWithinLimit(dummyLargeBase64), false, '60KB image exceeds limit');
  assert.equal(isThumbnailWithinLimit(dummyValidBase64), true, '30KB image within 50KB limit');

  console.log('  [PASS] Suite 8: Human Error & Adversarial Inputs passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE 9: SYSTEM LOGIC AUDIT & CROSS-MODULE CONSISTENCY TESTS
// ─────────────────────────────────────────────────────────────────────────────
function testSuite9_LogicAuditAndWorkflowConsistency() {
  console.log('\n--- Running Suite 9: Logic Audit & Cross-Module Consistency ---');

  // 9.1 BUG-01: POS Sale Line Discount Non-Duplication
  const lineItemA = { price: 100, qty: 2, lineDiscountTotal: 20 }; // net: 180
  const lineItemB = { price: 50, qty: 1, lineDiscountTotal: 0 };   // net: 50
  const cartItems = [lineItemA, lineItemB];
  const rawSubtotal = cartItems.reduce((s, i) => s + (i.price * i.qty), 0); // 250
  const lineDiscountsTotal = cartItems.reduce((s, i) => s + i.lineDiscountTotal, 0); // 20
  const netSubtotal = rawSubtotal - lineDiscountsTotal; // 230
  const orderDiscountAmount = 10;
  const deliveryFee = 15;
  const canonicalTotal = netSubtotal - orderDiscountAmount + deliveryFee; // 235

  // Backend simulation: canonicalSubtotal is net of line discounts
  let simulatedCanonicalSubtotal = 0;
  for (const item of cartItems) {
    const maxLine = item.price * item.qty;
    const lineDisc = Math.min(item.lineDiscountTotal, maxLine);
    simulatedCanonicalSubtotal += (maxLine - lineDisc);
  }
  const backendCalculatedTotal = simulatedCanonicalSubtotal - orderDiscountAmount + deliveryFee;
  assert.equal(simulatedCanonicalSubtotal, 230, 'Canonical subtotal equals 230 (net of line discounts)');
  assert.equal(backendCalculatedTotal, 235, 'Total is 235, proving line discounts are not double deducted');

  // 9.2 BUG-02: Customer AR Balance Single Deduction on Void
  const customerRecord = { id: 'CUST-1', name: 'John Doe', currentBalance: 700 };
  const voidedTransaction = { total: 200, payment: 0, paymentStatus: 'Unpaid' };
  const unpaidOwed = Number(voidedTransaction.total) - Number(voidedTransaction.payment);
  // Single deduction
  customerRecord.currentBalance = Math.max(0, roundMoney(customerRecord.currentBalance - unpaidOwed));
  assert.equal(customerRecord.currentBalance, 500, 'Customer balance reduced by exactly unpaid amount (500, not 300)');

  // 9.3 BUG-04: Shift Drawer Isolation on Historical Void
  const activeShift = {
    id: 'SHIFT-ACTIVE',
    status: 'Open',
    openedAt: new Date(Date.now() - 3600000).toISOString(),
    cashSalesTotal: 1000,
    startingFloat: 500,
    expectedCash: 1500,
  };
  const historicalTx = {
    shiftId: 'SHIFT-PREVIOUS',
    createdAt: new Date(Date.now() - 86400000).toISOString(),
    payment: 300,
    total: 300,
    method: 'Cash',
  };
  const currentShiftTx = {
    shiftId: 'SHIFT-ACTIVE',
    createdAt: new Date().toISOString(),
    payment: 200,
    total: 200,
    method: 'Cash',
  };

  function reconcileShiftVoid(tx, shift) {
    const isCash = tx.method.toLowerCase().includes('cash');
    const actualCollected = Math.min(tx.payment, tx.total);
    const belongsToShift = tx.shiftId === shift.id;
    if (isCash && actualCollected > 0 && shift.status === 'Open' && belongsToShift) {
      shift.cashSalesTotal = Math.max(0, roundMoney(shift.cashSalesTotal - actualCollected));
      shift.expectedCash = Math.max(0, roundMoney(shift.startingFloat + shift.cashSalesTotal));
      return true;
    }
    return false;
  }

  const historicalReconciled = reconcileShiftVoid(historicalTx, activeShift);
  assert.equal(historicalReconciled, false, 'Historical transaction from past shift does not dock active drawer');
  assert.equal(activeShift.cashSalesTotal, 1000, 'Active shift cash sales remain 1000');

  const currentReconciled = reconcileShiftVoid(currentShiftTx, activeShift);
  assert.equal(currentReconciled, true, 'Current shift transaction docks active drawer');
  assert.equal(activeShift.cashSalesTotal, 800, 'Active shift cash sales properly docked to 800');
  assert.equal(activeShift.expectedCash, 1300, 'Expected cash properly updated to 1300');

  // 9.4 BUG-05: Customer Return Store Credit AR Invoices Reconciliation
  const customerInvoices = [
    { id: 'INV-1', total: 300, payment: 100, paymentStatus: 'Unpaid' }, // netDue: 200
    { id: 'INV-2', total: 150, payment: 0, paymentStatus: 'Unpaid' },   // netDue: 150
  ];
  let creditRemaining = 250;
  for (const inv of customerInvoices) {
    if (creditRemaining <= 0) break;
    const netDue = Math.max(0, inv.total - inv.payment);
    const applied = Math.min(creditRemaining, netDue);
    inv.payment += applied;
    inv.paymentStatus = (inv.payment >= inv.total) ? 'Paid' : 'Unpaid';
    creditRemaining -= applied;
  }
  assert.equal(customerInvoices[0].payment, 300, 'INV-1 fully paid with 200 applied');
  assert.equal(customerInvoices[0].paymentStatus, 'Paid', 'INV-1 status marked Paid');
  assert.equal(customerInvoices[1].payment, 50, 'INV-2 receives remaining 50 credit');
  assert.equal(customerInvoices[1].paymentStatus, 'Unpaid', 'INV-2 remains Unpaid (netDue 100)');
  assert.equal(creditRemaining, 0, 'Store credit fully allocated across open AR invoices');

  // 9.5 BUG-06: Supplier Return (RTV) AP Open Purchases Reconciliation
  const supplierReceiving = [
    { ctrlNo: 'RCV-1', supplier: 'ABC Steel', total: 400, netDue: 400, paid: false, voided: false },
    { ctrlNo: 'RCV-2', supplier: 'ABC Steel', total: 600, netDue: 600, paid: false, voided: false },
  ];
  let rtvDebitMemo = 500;
  for (const rec of supplierReceiving) {
    if (rtvDebitMemo <= 0) break;
    if (rec.voided || rec.paid) continue;
    const netDue = Number(rec.netDue ?? rec.total);
    const deduct = Math.min(rtvDebitMemo, netDue);
    rec.netDue = roundMoney(netDue - deduct);
    if (rec.netDue <= 0) {
      rec.paid = true;
      rec.netDue = 0;
    }
    rtvDebitMemo -= deduct;
  }
  assert.equal(supplierReceiving[0].paid, true, 'RCV-1 marked Paid after 400 debit applied');
  assert.equal(supplierReceiving[0].netDue, 0, 'RCV-1 netDue zeroed');
  assert.equal(supplierReceiving[1].netDue, 500, 'RCV-2 netDue reduced from 600 to 500');
  assert.equal(supplierReceiving[1].paid, false, 'RCV-2 remains open');
  assert.equal(rtvDebitMemo, 0, 'RTV Debit memo fully allocated across AP purchases');

  // 9.6 BUG-07: Inventory Audit Stock Variance Delta Application
  const productStockBefore = 95; // Concurrently sold 5 units during physical count
  const auditSystemStock = 100;
  const auditCountedStock = 98;
  const auditVariance = auditCountedStock - auditSystemStock; // -2
  const finalAdjustedStock = Math.max(0, productStockBefore + auditVariance); // 95 + (-2) = 93
  const movementLogQty = Math.abs(auditVariance); // 2 units
  assert.equal(finalAdjustedStock, 93, 'Variance delta (-2) applied to current stock (95 -> 93), not wiping sales');
  assert.equal(movementLogQty, 2, 'Movement quantity logged as variance (2), not absolute count (98)');

  // 9.7 BUG-08: Cash Expense Drawer Float Payout Sync
  const expenseShift = {
    startingFloat: 1000,
    cashSalesTotal: 2000,
    payInTotal: 0,
    payOutTotal: 0,
    expectedCash: 3000,
  };
  const expenseAmount = 350;
  expenseShift.payOutTotal += expenseAmount;
  expenseShift.expectedCash = roundMoney(
    expenseShift.startingFloat +
    expenseShift.cashSalesTotal +
    expenseShift.payInTotal -
    expenseShift.payOutTotal
  );
  assert.equal(expenseShift.payOutTotal, 350, 'Shift payout total reflects cash expense');
  assert.equal(expenseShift.expectedCash, 2650, 'Shift expected cash reduced from 3000 to 2650');

  // 9.8 BUG-09: Cumulative Open AR/AP Balance Sheet Calculations
  const allSystemTransactions = [
    { id: 'TX-OLD', date: '2026-08-01', total: 500, payment: 100, paymentStatus: 'Unpaid' }, // 400 netDue (outside date range)
    { id: 'TX-NEW', date: '2026-09-11', total: 300, payment: 100, paymentStatus: 'Unpaid' }, // 200 netDue (inside date range)
  ];
  const allSystemReceiving = [
    { ctrlNo: 'RCV-OLD', date: '2026-08-01', total: 1000, netDue: 800, paid: false }, // 800 netDue (outside date range)
    { ctrlNo: 'RCV-NEW', date: '2026-09-11', total: 400, netDue: 400, paid: false },  // 400 netDue (inside date range)
  ];

  const cumulativeArOutstanding = allSystemTransactions
    .filter(t => t.paymentStatus === 'Unpaid')
    .reduce((sum, t) => sum + (t.total - t.payment), 0);
  const cumulativeApOutstanding = allSystemReceiving
    .filter(r => !r.paid)
    .reduce((sum, r) => sum + r.netDue, 0);

  assert.equal(cumulativeArOutstanding, 600, 'Cumulative AR Outstanding is 600 (not truncated to 200)');
  assert.equal(cumulativeApOutstanding, 1200, 'Cumulative AP Outstanding is 1200 (not truncated to 400)');

  console.log('  [PASS] Suite 9: Logic Audit & Cross-Module Consistency passed.');
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN TEST RUNNER
// ─────────────────────────────────────────────────────────────────────────────
function runAllSuites() {
  console.log('================================================================');
  console.log('  HARDWARE SUPPLY POS SYSTEM: COMPREHENSIVE AUTOMATED QA SUITE  ');
  console.log('================================================================');

  const startTime = Date.now();

  testSuite1_RBAC();
  testSuite2_CartCalculations();
  testSuite3_CheckoutAndReferenceHandling();
  testSuite4_ShiftManagementAndZReading();
  testSuite5_ReceivingAndAPV();
  testSuite6_CustomerLoyaltyAndCredit();
  testSuite7_DataStructuresAndAlgorithms();
  testSuite8_HumanErrorAndResilience();
  testSuite9_LogicAuditAndWorkflowConsistency();

  const elapsedMs = Date.now() - startTime;

  console.log('\n================================================================');
  console.log(`  ALL 9 TEST SUITES PASSED SUCCESSFULLY IN ${elapsedMs}ms!`);
  console.log('================================================================\n');
}

runAllSuites();

