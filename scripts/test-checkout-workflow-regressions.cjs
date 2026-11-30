const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
const solo = fs.readFileSync(`${root}/src/services/soloPosExpansion.js`, 'utf8');
const renderer = fs.readFileSync(`${root}/src/renderer.js`, 'utf8');
function slice(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b).replace(/^export /gm, '');
}
const fragments = [
  slice(solo, 'export function isCurrentUserAdmin(', 'function toDatetimeLocalValue('),
  slice(solo, 'export async function startCashierShift(', 'export function openDrawerFloatModal('),
  slice(solo, 'export function planDrawerFloatEvent(', 'export function openShiftCloseModal('),
  slice(solo, 'export async function closeCashierShift(', 'export function generateZReportSlipHtml('),
  slice(solo, 'export async function processCustomerReturn(', 'function getSupplierName('),
].join('\n');
const noop = () => {};
function scenario(options = {}) {
  const s = { active: options.active || null, shifts: [], events: [], returns: [], customers: [], transactions: [], reports: [],
    products: [{ id: 'p', _pbId: 'aaaaaaaaaaaaaaa', name: 'QA product', unit: 'piece', stock: 10 }],
    persistedStock: 10, moves: [], notices: [], batches: 0 };
  if (s.active) s.shifts = [s.active];
  const save = async () => { s.batches++; if (options.failSave) throw Error('Injected database rejection'); };
  const c = vm.createContext({ console: {error:noop,warn:noop,log:noop}, Date, Math, Number, String, Array, Boolean, Promise, setTimeout,
    isCurrentUserAdmin: () => options.admin !== false, prompt: () => 'arbitrary name',
    closeShiftModal:noop, updatePosShiftIndicator:noop, updateActiveShiftBanner:noop, renderShiftsTable:noop,
    closeShiftCloseModal:noop, previewZReadingSlip:noop, closeDrawerFloatModal:noop,
    closeInventoryReturnsModal:noop, updateReturnsHistoryBadge:noop, renderReturnsHistoryTable:noop,
    ctx: {
      getActiveShift:()=>s.active, setActiveShift:v=>s.active=v, getCashShiftRecords:()=>s.shifts, setCashShiftRecords:v=>s.shifts=v,
      getCashDrawerEvents:()=>s.events, setCashDrawerEvents:v=>s.events=v,
      getProducts:()=>s.products, getStockMovements:()=>s.moves, getInventoryReturns:()=>s.returns, setInventoryReturns:v=>s.returns=v,
      getCustomerRecords:()=>s.customers, setCustomerRecords:v=>s.customers=v, getTransactions:()=>s.transactions,
      getReportMovementRecords:()=>s.reports, setReportMovementRecords:v=>s.reports=v,
      REPORT_MOVEMENT_TYPES:{RECEIVABLE:'Accounts Receivable'},
      getInvoiceNo:t=>t.invoiceNo||t.id,
      getCurrentUser:()=>({id:'qa',fullname:'QA',role:options.admin===false?'Cashier':'Admin'}), getUsers:()=>[],
      BUSINESS_DATASET_KEYS:{CASH_SHIFTS:'shifts',DRAWER_EVENTS:'events',RETURNS:'returns',CUSTOMERS:'customers',REPORT_MOVEMENTS:'reports'},
      roundMoney:n=>Math.round(n*100)/100,formatCurrency:String,showNotice:(message,type)=>s.notices.push({message,type}),
      saveBusinessDatasetsAtomically:save,
      commitBusinessWorkflow:async ({requests=[],datasets=[]})=>{
        await save();
        for(const request of requests){
          if(request.url.includes('/products/')) s.persistedStock=request.body.stock;
          if(request.url.includes('/stock_movements/')) s.persistedMove=request.body;
        }
      },
      db:{getAuthUser:()=>options.noAuth?null:({username:options.username||'QA',fullname:'QA',role:options.admin===false?'Cashier':'Admin'}),updateProduct:async(_id,v)=>s.persistedStock=v.stock,createStockMovement:async()=>{}},
      updateInventoryStats:noop,renderInventoryTable:noop,renderInventoryMovements:noop,
    }
  });
  const serialize=slice(renderer,'async function runSerializedInventoryWorkflow(', 'function getBusinessDataVersionSignature(');
  vm.runInContext(`let inventoryWriteQueue=Promise.resolve();\n${serialize}\nctx.runSerializedInventoryWorkflow=runSerializedInventoryWorkflow;\n${fragments}\nglobalThis.f={startCashierShift,closeCashierShift,recordDrawerFloatEvent,processCustomerReturn};`,c);
  return {s,f:c.f,options};
}
const cases=[];
function test(name, fn){cases.push([name,fn]);}
test('failed shift opening stays inactive and can retry', async()=>{
  const {s,f,options}=scenario({failSave:true});
  await f.startCashierShift(100); assert.equal(s.active,null); assert.equal(s.shifts.length,0);
  options.failSave=false; await f.startCashierShift(100); assert.equal(s.active.status,'Open'); assert.equal(s.batches,2);
});
test('failed shift close preserves open shift and can retry',async()=>{
  const {s,f,options}=scenario({failSave:true,active:{id:'SHIFT-QA',status:'Open',expectedCash:100}});
  await assert.rejects(f.closeCashierShift(100,''),/Injected/); assert.equal(s.active.status,'Open'); assert.equal(s.shifts[0].status,'Open');
  options.failSave=false; await f.closeCashierShift(100,''); assert.equal(s.active,null); assert.equal(s.shifts[0].status,'Closed');
});
test('cashier cannot authorize payout using arbitrary supervisor text',async()=>{
  const {s,f}=scenario({admin:false,active:{id:'SHIFT-QA',status:'Open',startingFloat:100,expectedCash:100}});
  await assert.rejects(f.recordDrawerFloatEvent('Pay Out',10,'reason','arbitrary name',''),/Admin.*sign in/);
  assert.equal(s.active.expectedCash,100); assert.equal(s.events.length,0); assert.equal(s.batches,0);
});
test('cashier named admin cannot authorize payout by username',async()=>{
  const {s,f}=scenario({admin:false,username:'admin',active:{id:'SHIFT-QA',status:'Open',startingFloat:100,expectedCash:100}});
  await assert.rejects(f.recordDrawerFloatEvent('Pay Out',10,'reason','Administrator',''),/Admin.*sign in/);
  assert.equal(s.events.length,0); assert.equal(s.active.expectedCash,100);
});
test('unsigned user cannot authorize payout from stale Admin display state',async()=>{
  const {s,f}=scenario({noAuth:true,active:{id:'SHIFT-QA',status:'Open',startingFloat:100,expectedCash:100}});
  await assert.rejects(f.recordDrawerFloatEvent('Pay Out',10,'reason','Administrator',''),/Admin.*sign in/);
  assert.equal(s.events.length,0); assert.equal(s.active.expectedCash,100);
});
test('simultaneous shift openings persist only one active shift',async()=>{
  const {s,f}=scenario(); await Promise.all([f.startCashierShift(100),f.startCashierShift(100)]);
  assert.equal(s.shifts.length,1); assert.equal(s.batches,1);
});
test('simultaneous drawer payouts preserve both events and totals',async()=>{
  const {s,f}=scenario({active:{id:'SHIFT-QA',status:'Open',startingFloat:100,expectedCash:100}});
  await Promise.all([f.recordDrawerFloatEvent('Pay Out',10,'first','',''),f.recordDrawerFloatEvent('Pay Out',20,'second','','')]);
  assert.equal(s.events.length,2); assert.equal(s.active.expectedCash,70);
});
test('failed return persists neither stock nor history and retry restocks exactly once',async()=>{
  const {s,f,options}=scenario({failSave:true});
  await f.processCustomerReturn('p',1,0,'restock','None','reason','','');
  assert.equal(s.persistedStock,10); assert.equal(s.products[0].stock,10); assert.equal(s.moves.length,0); assert.equal(s.returns.length,0);
  options.failSave=false; await f.processCustomerReturn('p',1,0,'restock','None','reason','','');
  assert.equal(s.persistedStock,11); assert.equal(s.products[0].stock,11); assert.equal(s.moves.length,1); assert.equal(s.returns.length,1);
});
test('insufficient cash rejects entire return before changing inventory',async()=>{
  const {s,f}=scenario({active:{id:'SHIFT-QA',status:'Open',startingFloat:5,expectedCash:5}});
  await f.processCustomerReturn('p',1,10,'restock','Cash Refund','reason','','');
  assert.equal(s.persistedStock,10); assert.equal(s.products[0].stock,10); assert.equal(s.returns.length,0); assert.equal(s.batches,0);
  assert.equal(s.notices.at(-1).type,'error');
});
test('valid cash return commits stock history movement and payout once',async()=>{
  const {s,f}=scenario({active:{id:'SHIFT-QA',status:'Open',startingFloat:50,expectedCash:50}});
  await f.processCustomerReturn('p',1,10,'restock','Cash Refund','reason','','');
  assert.equal(s.batches,1); assert.equal(s.active.expectedCash,40); assert.equal(s.events.length,1); assert.equal(s.returns.length,1); assert.equal(s.persistedStock,11);
});
test('store credit return failure preserves invoice customer and stock',async()=>{
  const {s,f}=scenario({failSave:true});s.customers=[{id:'c',name:'QA',currentBalance:200}];s.transactions=[{id:'TRX-QA',_pbId:'bbbbbbbbbbbbbbb',customer:'QA',total:200,payment:0,paymentStatus:'Unpaid'}];
  await f.processCustomerReturn('p',1,10,'restock','Store Credit','reason','TRX-QA','QA');
  assert.equal(s.persistedStock,10);assert.equal(s.returns.length,0);assert.equal(s.customers[0].currentBalance,200);assert.equal(s.transactions[0].payment,0);assert.equal(s.reports.length,0);
});
test('store credit return commits invoice balance and method ledger together',async()=>{
  const {s,f}=scenario();s.customers=[{id:'c',name:'QA',currentBalance:200}];s.transactions=[{id:'TRX-QA',_pbId:'bbbbbbbbbbbbbbb',customer:'QA',total:200,payment:0,paymentStatus:'Unpaid'}];
  await f.processCustomerReturn('p',1,10,'restock','Store Credit','reason','TRX-QA','QA');
  assert.equal(s.batches,1);assert.equal(s.persistedStock,11);assert.equal(s.returns.length,1);assert.equal(s.customers[0].currentBalance,190);assert.equal(s.transactions[0].payment,10);assert.equal(s.reports[0].method,'Store Credit');assert.equal(s.reports[0].amount,10);
});
test('void restores redeemed loyalty points and reverses earned points',async()=>{
  const customer={name:'QA',loyaltyPoints:51,totalSpent:200,currentBalance:0};
  const c=vm.createContext({customerRecords:[customer],transaction:{customer:'QA',total:200,payment:200,paymentStatus:'Paid',items:[{loyaltyRedeemed:50}]},roundMoney:n=>Math.round(n*100)/100});
  const a=renderer.indexOf('    // 2. Reconcile Customer AR Balance & Points',renderer.indexOf('async function deleteTransaction'));
  const b=renderer.indexOf('    // 3. Record in Voided Transactions History Log',a);
  vm.runInContext(renderer.slice(a,b),c);
  const points=vm.runInContext("typeof nextCustomers !== 'undefined' ? nextCustomers[0].loyaltyPoints : customerRecords[0].loyaltyPoints",c);
  assert.equal(points,100);
});
(async()=>{let failed=0;const results=[];for(const[name,fn]of cases){try{await fn();results.push({name,passed:true});console.log('PASS',name);}catch(error){failed++;results.push({name,passed:false,error:error.message});console.error('FAIL',name,error.message);}}
if(process.env.POS_TEST_RESULTS_DIR)fs.writeFileSync(`${process.env.POS_TEST_RESULTS_DIR}/checkout-regression-results.json`,JSON.stringify(results,null,2));process.exitCode=failed?1:0;})();
