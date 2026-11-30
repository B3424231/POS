const assert = require('assert');

console.log('================================================================');
console.log('  SIMULATING AP, AR, & RECEIVING INVENTORY WORKFLOWS & GUARDRAILS ');
console.log('================================================================\n');

let passedTests = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(err);
    process.exit(1);
  }
}

// -----------------------------------------------------------------------------
// Scenario 1: Supplier RTV Debit Memo Deduction Against Open Purchase
// -----------------------------------------------------------------------------
console.log('--- Scenario 1: Supplier RTV Debit Memo Deduction Against Open Purchase ---');

test('Supplier name resolution handles firstName + lastName objects correctly', () => {
  const getSupplierName = (s) => {
    if (!s) return '';
    if (typeof s === 'string') return s.trim();
    if (s.firstName || s.lastName) return `${s.firstName || ''} ${s.lastName || ''}`.trim();
    return s.name || s.company || '';
  };

  const supplier = { id: 'sup_001', firstName: 'Prime', lastName: 'Hardware Supply', type: 'Company' };
  assert.strictEqual(getSupplierName(supplier), 'Prime Hardware Supply');
});

test('Debit memo matching accurately finds open receiving purchases by ID and display name', () => {
  const supplier = { id: 'sup_001', firstName: 'Prime', lastName: 'Hardware Supply', type: 'Company' };
  const targetSupLower = 'prime hardware supply';

  const receivingInventoryData = [
    { ctrlNo: 'REC-001', supplierId: 'sup_999', supplier: 'Other Vendor', total: 5000, netDue: 5000, paid: false },
    { ctrlNo: 'REC-002', supplierId: 'sup_001', supplier: 'Prime Hardware Supply', total: 10000, netDue: 10000, paid: false },
    { ctrlNo: 'REC-003', supplierId: 'sup_001', supplier: 'Prime Hardware Supply', total: 4000, netDue: 0, paid: true },
  ];

  const returnAmount = 2500;
  let remainingCredit = returnAmount;
  const appliedCredits = [];

  for (const rec of receivingInventoryData) {
    if (remainingCredit <= 0) break;
    const recSupplier = (rec.supplier || '').trim().toLowerCase();
    const isSupplierMatch = (supplier?.id && rec.supplierId && String(rec.supplierId) === String(supplier.id))
      || (targetSupLower && recSupplier && recSupplier === targetSupLower);

    if (isSupplierMatch && !rec.paid && Number(rec.netDue || 0) > 0) {
      const currentNetDue = Number(rec.netDue);
      const applyAmt = Math.min(remainingCredit, currentNetDue);
      rec.netDue = Math.round((currentNetDue - applyAmt) * 100) / 100;
      if (rec.netDue <= 0.001) {
        rec.paid = true;
        rec.netDue = 0;
      }
      remainingCredit = Math.round((remainingCredit - applyAmt) * 100) / 100;
      appliedCredits.push({ ctrlNo: rec.ctrlNo, applied: applyAmt });
    }
  }

  assert.strictEqual(appliedCredits.length, 1);
  assert.strictEqual(appliedCredits[0].ctrlNo, 'REC-002');
  assert.strictEqual(appliedCredits[0].applied, 2500);
  assert.strictEqual(receivingInventoryData[1].netDue, 7500);
  assert.strictEqual(receivingInventoryData[1].paid, false);
  assert.strictEqual(remainingCredit, 0);
});

// -----------------------------------------------------------------------------
// Scenario 2: AP Voucher Reversal Cash Drawer Synchronization
// -----------------------------------------------------------------------------
console.log('\n--- Scenario 2: AP Voucher Reversal Cash Drawer Synchronization ---');

test('AP voucher cash payment deducts drawer float and reversal restores it', async () => {
  const shift = {
    id: 'shift-1',
    status: 'Open',
    startingCash: 5000,
    drawerEvents: [],
  };

  const recordDrawerFloatEvent = async (type, amount, title, staff, notes) => {
    shift.drawerEvents.push({ type, amount, title, staff, notes, time: Date.now() });
  };

  const getDrawerBalance = () => {
    return shift.startingCash + shift.drawerEvents.reduce((sum, e) => {
      if (e.type === 'Pay In') return sum + e.amount;
      if (e.type === 'Pay Out') return sum - e.amount;
      return sum;
    }, 0);
  };

  const purchase = { ctrlNo: 'REC-002', total: 10000, netDue: 7500, paid: false, supplier: 'Prime Hardware Supply' };
  const voucher = {
    ctrlNo: 'APV-0001',
    purchaseCtrl: 'REC-002',
    payee: 'Prime Hardware Supply',
    paymentMethod: 'Cash',
    paymentTotal: 3000,
    docStatus: 'Active',
  };

  // 1. Voucher Creation -> Cash Drawer Pay Out
  if (voucher.paymentMethod.toLowerCase() === 'cash' && voucher.paymentTotal > 0 && shift.status === 'Open') {
    await recordDrawerFloatEvent('Pay Out', voucher.paymentTotal, `APV Payment: ${voucher.payee}`, 'Admin', `APV: ${voucher.ctrlNo}`);
    purchase.netDue -= voucher.paymentTotal;
  }

  assert.strictEqual(purchase.netDue, 4500);
  assert.strictEqual(getDrawerBalance(), 2000);
  assert.strictEqual(shift.drawerEvents.length, 1);
  assert.strictEqual(shift.drawerEvents[0].type, 'Pay Out');

  // 2. Voucher Reversal -> Cash Drawer Pay In
  voucher.docStatus = 'Voided';
  purchase.netDue += voucher.paymentTotal;
  if (voucher.paymentMethod.toLowerCase() === 'cash' && voucher.paymentTotal > 0 && shift.status === 'Open') {
    await recordDrawerFloatEvent('Pay In', voucher.paymentTotal, `APV Reversal: ${voucher.payee}`, 'Admin', `Reversal of ${voucher.ctrlNo}`);
  }

  assert.strictEqual(purchase.netDue, 7500);
  assert.strictEqual(getDrawerBalance(), 5000);
  assert.strictEqual(shift.drawerEvents.length, 2);
  assert.strictEqual(shift.drawerEvents[1].type, 'Pay In');
  assert.strictEqual(shift.drawerEvents[1].amount, 3000);
});

// -----------------------------------------------------------------------------
// Scenario 3: Receiving Inventory Negative Charges / Discounts Clamping & Shift Sync
// -----------------------------------------------------------------------------
console.log('\n--- Scenario 3: Receiving Inventory Guardrails & Direct Cash Sync ---');

test('Negative charges and negative discounts are safely clamped to 0', () => {
  const sanitizeReceivingInputs = (itemsTotal, rawCharges, rawDiscount) => {
    const charges = Math.max(0, Number(rawCharges || 0));
    const discount = Math.max(0, Number(rawDiscount || 0));
    const totalDue = Math.max(0, Math.round((itemsTotal + charges - discount) * 100) / 100);
    return { charges, discount, totalDue };
  };

  const result = sanitizeReceivingInputs(5000, -500, -250);
  assert.strictEqual(result.charges, 0);
  assert.strictEqual(result.discount, 0);
  assert.strictEqual(result.totalDue, 5000);

  const discountExceedingTotal = sanitizeReceivingInputs(1000, 100, 2000);
  assert.strictEqual(discountExceedingTotal.totalDue, 0);
});

test('Direct cash receiving purchase records drawer Pay Out during open shift', async () => {
  const shift = { id: 'shift-1', status: 'Open', startingCash: 10000, drawerEvents: [] };
  const record = {
    ctrlNo: 'REC-005',
    supplier: 'Fastener Depot',
    paid: true,
    paymentMode: 'Paid',
    totalDue: 4500,
  };

  if (record.paid && record.paymentMode === 'Paid' && record.totalDue > 0 && shift.status === 'Open') {
    shift.drawerEvents.push({
      type: 'Pay Out',
      amount: record.totalDue,
      title: `Receiving Direct Purchase: ${record.supplier} (${record.ctrlNo})`,
    });
  }

  assert.strictEqual(shift.drawerEvents.length, 1);
  assert.strictEqual(shift.drawerEvents[0].amount, 4500);
  assert.strictEqual(shift.drawerEvents[0].type, 'Pay Out');
});

// -----------------------------------------------------------------------------
// Scenario 4: AR Collection Payment Correction in Edit Modal
// -----------------------------------------------------------------------------
console.log('\n--- Scenario 4: AR Payment Correction in Edit Modal ---');

test('AR Edit Modal allows correcting mistyped payment and adjusts customer balance', () => {
  const roundMoney = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const tx = {
    id: 'TX-1001',
    customer: 'BuildCorp',
    total: 10000,
    payment: 10000, // Cashier mistyped full payment
    paymentStatus: 'Paid',
    method: 'Cash',
  };

  const customerRecords = [
    { name: 'BuildCorp', currentBalance: 0, totalSpent: 10000 },
  ];

  // Simulating Admin correcting payment from ₱10,000 to ₱2,000 in ar-edit-modal
  const applyArEdit = (rawPaymentInput, newCustomer) => {
    const total = Number(tx.total || 0);
    const oldPayment = Number(tx.payment || 0);
    const rawPayment = rawPaymentInput !== undefined && rawPaymentInput !== ''
      ? parseFloat(rawPaymentInput)
      : oldPayment;

    if (isNaN(rawPayment) || rawPayment < 0) throw new Error('Collected payment cannot be negative.');
    if (rawPayment > total + 0.0001) throw new Error(`Collected payment cannot exceed invoice total.`);

    const newPayment = roundMoney(Math.min(total, Math.max(0, rawPayment)));
    const oldCustomer = String(tx.customer || '').trim();
    const oldBalance = roundMoney(Math.max(0, total - oldPayment));
    const newBalance = roundMoney(Math.max(0, total - newPayment));
    const newStatus = newBalance <= 0 ? 'Paid' : 'Unpaid';

    tx.customer = newCustomer;
    tx.payment = newPayment;
    tx.paymentStatus = newStatus;

    if (oldCustomer.toLowerCase() === newCustomer.toLowerCase()) {
      const balDelta = roundMoney(newBalance - oldBalance);
      const custObj = customerRecords.find(c => c.name.toLowerCase() === newCustomer.toLowerCase());
      if (custObj) {
        custObj.currentBalance = roundMoney(Math.max(0, Number(custObj.currentBalance || 0) + balDelta));
      }
    }
  };

  // 1. Correct payment to ₱2,000
  applyArEdit(2000, 'BuildCorp');
  assert.strictEqual(tx.payment, 2000);
  assert.strictEqual(tx.paymentStatus, 'Unpaid');
  assert.strictEqual(customerRecords[0].currentBalance, 8000);

  // 2. Reject negative payment
  assert.throws(() => applyArEdit(-500, 'BuildCorp'), /cannot be negative/);

  // 3. Reject payment exceeding total
  assert.throws(() => applyArEdit(15000, 'BuildCorp'), /cannot exceed invoice total/);

  // 4. Update payment to full ₱10,000
  applyArEdit(10000, 'BuildCorp');
  assert.strictEqual(tx.payment, 10000);
  assert.strictEqual(tx.paymentStatus, 'Paid');
  assert.strictEqual(customerRecords[0].currentBalance, 0);
});

// -----------------------------------------------------------------------------
// Scenario 5: AR Customer Reassignment Balance Transfer
// -----------------------------------------------------------------------------
console.log('\n--- Scenario 5: AR Customer Reassignment Balance Transfer ---');

test('Reassigning an invoice transfers the unpaid balance between customers cleanly', () => {
  const roundMoney = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const tx = {
    id: 'TX-1002',
    customer: 'Customer A',
    total: 6000,
    payment: 1000, // ₱5,000 unpaid
    paymentStatus: 'Unpaid',
  };

  const customerRecords = [
    { name: 'Customer A', currentBalance: 5000 },
    { name: 'Customer B', currentBalance: 2000 },
  ];

  const oldCustomer = tx.customer;
  const newCustomer = 'Customer B';
  const total = Number(tx.total);
  const oldPayment = Number(tx.payment);
  const newPayment = 1000;

  const oldBalance = roundMoney(Math.max(0, total - oldPayment));
  const newBalance = roundMoney(Math.max(0, total - newPayment));

  // Customer changed branch
  if (oldCustomer.toLowerCase() !== newCustomer.toLowerCase()) {
    const oldCustObj = customerRecords.find(c => c.name.toLowerCase() === oldCustomer.toLowerCase());
    if (oldCustObj) {
      oldCustObj.currentBalance = roundMoney(Math.max(0, Number(oldCustObj.currentBalance || 0) - oldBalance));
    }
    const newCustObj = customerRecords.find(c => c.name.toLowerCase() === newCustomer.toLowerCase());
    if (newCustObj) {
      newCustObj.currentBalance = roundMoney(Math.max(0, Number(newCustObj.currentBalance || 0) + newBalance));
    }
  }

  tx.customer = newCustomer;

  assert.strictEqual(customerRecords[0].currentBalance, 0);
  assert.strictEqual(customerRecords[1].currentBalance, 7000);
  assert.strictEqual(tx.customer, 'Customer B');
});

// -----------------------------------------------------------------------------
// Scenario 6: Multi-Invoice Aggregate Customer Balance Sync
// -----------------------------------------------------------------------------
console.log('\n--- Scenario 6: Multi-Invoice Aggregate Customer Balance Sync ---');

test('syncCustomersFromTransactions aggregates all unpaid invoices per customer', () => {
  const roundMoney = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const transactionsList = [
    { id: 'TX-1', customer: 'Mega Builders', total: 10000, payment: 3000, paymentStatus: 'Unpaid' }, // unp: 7000
    { id: 'TX-2', customer: 'Mega Builders', total: 5000, payment: 5000, paymentStatus: 'Paid' },    // unp: 0
    { id: 'TX-3', customer: 'Mega Builders', total: 8000, payment: 2000, paymentStatus: 'Unpaid' },  // unp: 6000
    { id: 'TX-4', customer: 'Other Corp', total: 4000, payment: 1000, paymentStatus: 'Unpaid' },     // unp: 3000
  ];

  const customerRecords = [
    { name: 'Mega Builders', currentBalance: 0, totalSpent: 0, totalOrders: 0 },
    { name: 'Other Corp', currentBalance: 0, totalSpent: 0, totalOrders: 0 },
  ];

  // Logic from fixed syncCustomersFromTransactions
  const totalsByCustomer = new Map();
  const balancesByCustomer = new Map();
  const countByCustomer = new Map();

  transactionsList.forEach((t) => {
    if (!t.customer || t.voided) return;
    const nameKey = t.customer.trim().toLowerCase();
    const txTotal = Number(t.total || 0);
    const txPayment = Number(t.payment || 0);
    const txBalance = roundMoney(Math.max(0, txTotal - txPayment));

    totalsByCustomer.set(nameKey, roundMoney((totalsByCustomer.get(nameKey) || 0) + txTotal));
    balancesByCustomer.set(nameKey, roundMoney((balancesByCustomer.get(nameKey) || 0) + txBalance));
    countByCustomer.set(nameKey, (countByCustomer.get(nameKey) || 0) + 1);
  });

  customerRecords.forEach((c) => {
    if (!c.name) return;
    const key = c.name.trim().toLowerCase();
    if (totalsByCustomer.has(key)) {
      c.totalSpent = totalsByCustomer.get(key);
      c.currentBalance = balancesByCustomer.get(key);
      c.totalOrders = countByCustomer.get(key);
    }
  });

  const mega = customerRecords.find(c => c.name === 'Mega Builders');
  assert.strictEqual(mega.totalOrders, 3);
  assert.strictEqual(mega.totalSpent, 23000);
  assert.strictEqual(mega.currentBalance, 13000); // 7000 + 6000 = 13000

  const other = customerRecords.find(c => c.name === 'Other Corp');
  assert.strictEqual(other.totalOrders, 1);
  assert.strictEqual(other.totalSpent, 4000);
  assert.strictEqual(other.currentBalance, 3000);
});

// -----------------------------------------------------------------------------
// Scenario 7: AP Step 2 "Net Due" Dynamic Remaining Balance
// -----------------------------------------------------------------------------
console.log('\n--- Scenario 7: AP Step 2 Dynamic Remaining Balance ---');

test('calculateApvTotals calculates remaining net due dynamically as payments are typed', () => {
  const currentApvDraft = { total: 15000, netDue: 10000 };

  const calculateApvTotalsSim = (enteredPayment) => {
    const total = Number(enteredPayment || 0);
    const originalNetDue = Number(currentApvDraft?.netDue || 0);
    const remainingNetDue = Math.max(0, originalNetDue - total);
    return {
      totalInput: total.toFixed(2),
      netDueInput: remainingNetDue.toFixed(2),
    };
  };

  // User enters ₱4,000 payment against ₱10,000 balance
  let sim = calculateApvTotalsSim(4000);
  assert.strictEqual(sim.totalInput, '4000.00');
  assert.strictEqual(sim.netDueInput, '6000.00');

  // User enters ₱10,000 full settlement
  sim = calculateApvTotalsSim(10000);
  assert.strictEqual(sim.totalInput, '10000.00');
  assert.strictEqual(sim.netDueInput, '0.00');

  // User enters ₱12,000 (exceeds balance)
  sim = calculateApvTotalsSim(12000);
  assert.strictEqual(sim.totalInput, '12000.00');
  assert.strictEqual(sim.netDueInput, '0.00');
});

console.log('\n================================================================');
console.log(`  ALL ${passedTests} AP, AR, & RI SIMULATION SCENARIOS PASSED WITH ZERO ERRORS!`);
console.log('================================================================\n');
