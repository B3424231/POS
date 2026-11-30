const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path=require('node:path');
const root=process.env.POS_TEST_PROJECT||path.resolve(__dirname,'..');
const file=path.join(root,'src/renderer.js');
const source=fs.readFileSync(file,'utf8');
const start=source.indexOf('async function deleteTransactionRecord('),end=source.indexOf('window.renderTransactionsTable =',start);
const noop=()=>{};
function scenario(fail=false,serialized=false){
 const tx={id:'TRX-2026-QATEST',_pbId:'bbbbbbbbbbbbbbb',customer:'QA',total:200,payment:200,paymentStatus:'Paid',method:'Cash',shiftId:'SHIFT-QA',createdAt:'2026-10-27T01:00:00Z',items:[{id:'aaaaaaaaaaaaaaa',stockQty:1,qty:1,price:200,loyaltyRedeemed:50}]};
 const shift={id:'SHIFT-QA',status:'Open',openedAt:'2026-10-27T00:00:00Z',startingFloat:0,cashSalesTotal:50,payInTotal:150,payOutTotal:0,expectedCash:200};
 const customer={id:'CUST-QA',name:'QA',loyaltyPoints:51,totalSpent:200,currentBalance:0};
 const state={stock:8,deleted:false,batches:0,notices:[]};
 const globals={console:{error:noop,warn:noop,log:noop},Date,Math,Number,String,Array,Map,Set,Promise,
   saleDates:require(path.join(root,'src/services/saleDates.js')),
   currentUser:{role:'Admin',name:'QA'},activeCashierShift:shift,cashShiftRecords:[shift],customerRecords:[customer],voidedTransactionRecords:[],
   cashDrawerEventRecords:[{id:'PAY-QA',type:'Pay In',shiftId:shift.id,amount:150,reason:'AR Payment: INV-QA',transactionId:tx.id,invoiceNo:'INV-QA',source:'AR Collection'}],
   reportMovementRecords:[{eventKey:'ar:bbbbbbbbbbbbbbb:payment:1',type:'AR',action:'Customer Payment',reference:'INV-QA',amount:150,method:'Cash'}],
   products:[{id:'p',_pbId:'aaaaaaaaaaaaaaa',stock:8}],stockMovements:[],transactionsList:[tx],rebuildTransactionIndex:noop,
   db:{getAuthUser:()=>({role:'Admin',name:'QA'}),getAuthToken:()=>'',getTransaction:async()=>({...tx,id:tx._pbId,transactionNo:tx.id}),getProduct:async()=>({id:'aaaaaaaaaaaaaaa',stock:state.stock,name:'Product',unit:'piece'})},
   window:{electronAPI:{deletePosTransaction:async()=>{state.deleted=true;state.stock++;return{success:true,restoredQuantity:1};}}},
   showNotice:(message,type)=>state.notices.push({message,type}),beginDataWorkflow:()=>noop,assertBusinessDatasetsWritable:noop,
   runSerializedInventoryWorkflow:fn=>fn(),
   commitBusinessWorkflow:async({requests})=>{state.batches++;if(fail)throw Error('Injected atomic rejection');for(const request of requests){if(request.method==='DELETE')state.deleted=true;if(request.url.includes('/products/'))state.stock=request.body.stock;}},
   readAccountsReceivableOverrides:()=>({}),getInvoiceNo:()=> 'INV-QA',normalizeLookup:s=>String(s||'').trim().toLowerCase(),
   REPORT_MOVEMENT_TYPES:{RECEIVABLE:'AR'},BUSINESS_DATASET_KEYS:{RECEIVABLE_META:'meta',REPORT_MOVEMENTS:'reports',CASH_SHIFTS:'shifts',DRAWER_EVENTS:'events',CUSTOMERS:'customers',VOIDED_TRANSACTIONS:'voids'},
   roundMoney:n=>Math.round(n*100)/100,getTransactionDate:t=>new Date(t.createdAt),
   makeBusinessDataBatchRequest:(key,value)=>({key,value}),executeSerializedBusinessBatch:async()=>{if(fail)throw Error('Injected atomic rejection');},acceptBatchSavedBusinessDataset:noop,
   soloPos:{},loadProductsFromDB:async()=>{},loadTransactionsFromDB:async()=>{},loadStockMovementsFromDB:async()=>{},
   renderTransactionsTable:noop,renderTransactionDetail:noop,renderProductsList:noop,updateInventoryStats:noop,renderInventoryTable:noop,renderInventoryMovements:noop,
   renderAccountsReceivableTable:noop,updateTransactionsSummary:noop,updateDashboardStats:noop,refreshReportsView:noop,formatQuantityValue:String,
   buildLocalTransaction:(data,record)=>({...data,id:data.transactionNo,_pbId:record.id}),
 };
 const parseStart=source.indexOf('function parseAppDate('),parseEnd=source.indexOf('function getLocalDayRange(',parseStart);
 const queueStart=source.indexOf('async function runSerializedInventoryWorkflow('),queueEnd=source.indexOf('function getBusinessDataVersionSignature(',queueStart);
 const queue=serialized?'let inventoryWriteQueue=Promise.resolve();\n'+source.slice(queueStart,queueEnd):'';
 const c=vm.createContext({...globals,...require('../src/services/paymentMethods')});vm.runInContext(queue+'\n'+source.slice(parseStart,parseEnd)+'\n'+source.slice(start,end)+'\nglobalThis.remove=deleteTransactionRecord;',c);
 return {c,tx,state};
}
function unlinkedCashScenario(metadata={},paymentReceivedAt=''){
 const test=scenario();
 test.tx.shiftId='';test.tx.paymentReceivedAt=paymentReceivedAt;
 Object.assign(test.tx.items[0],{initialPayment:200},metadata);
 test.c.reportMovementRecords=[];test.c.cashDrawerEventRecords=[];
 Object.assign(test.c.cashShiftRecords[0],{cashSalesTotal:200,payInTotal:0,expectedCash:200});
 return test;
}
(async()=>{let failed=0;const results=[];for(const[name,fn]of[
 ['void removes original cash plus linked AR collections and restores redeemed points',async()=>{
  const {c,tx,state}=scenario();assert.equal(await c.remove(tx,null,'QA Void'),true);
  assert.equal(c.activeCashierShift.expectedCash,0);assert.equal(c.customerRecords[0].loyaltyPoints,100);assert.equal(state.stock,9);assert.equal(state.batches,1);
  assert.equal(c.cashDrawerEventRecords.filter(e=>e.reversalOf==='PAY-QA').length,1);
 }],
 ['rejected void batch leaves transaction stock drawer points and histories unchanged',async()=>{
  const {c,tx,state}=scenario(true);assert.equal(await c.remove(tx,null,'QA Void'),false);
  assert.equal(state.deleted,false);assert.equal(state.stock,8);assert.equal(c.activeCashierShift.expectedCash,200);assert.equal(c.customerRecords[0].loyaltyPoints,51);assert.equal(c.voidedTransactionRecords.length,0);assert.equal(c.cashDrawerEventRecords.length,1);
 }],
 ['void follows renamed customer previousNames when reversing loyalty',async()=>{
  const {c,tx}=scenario();c.customerRecords[0].name='Renamed QA';c.customerRecords[0].previousNames=['QA'];
  assert.equal(await c.remove(tx,null,'QA Void'),true);assert.equal(c.customerRecords[0].loyaltyPoints,100);
 }],
 ['void still reverses same-day legacy cash without a saved shift link',async()=>{
  const {c,tx,state}=unlinkedCashScenario();
  assert.equal(await c.remove(tx,null,'QA Void'),true);
  assert.equal(c.activeCashierShift.expectedCash,0);assert.equal(state.deleted,true);
 }],
 ['void of corrected legacy cash uses original payment time instead of the changed sale date',async()=>{
  for(const field of ['record','item']){
   const {c,tx,state}=unlinkedCashScenario({saleDate:'2026-10-26'});
   if(field==='record')tx.paymentReceivedAt='2026-10-27T01:00:00Z';
   else tx.items[0].paymentReceivedAt='2026-10-27T01:00:00Z';
   tx.createdAt='2026-10-26T01:00:00Z';
   assert.equal(await c.remove(tx,null,'QA Void'),true);
   assert.equal(c.activeCashierShift.expectedCash,0,field);assert.equal(state.deleted,true);
  }
 }],
 ['void never applies an unlinked historical payment to the current drawer',async()=>{
  for(const metadata of [{saleDate:'2026-10-26',paymentReceivedToday:false,paymentReceivedAt:'2026-10-27T01:00:00Z'},
   {saleDate:'2026-10-26',paymentReceivedAt:'2026-10-26T01:00:00Z'},
   {saleDate:'2026-10-26'}]){
   const {c,tx,state}=unlinkedCashScenario(metadata);
   assert.equal(await c.remove(tx,null,'QA Void'),true);
   assert.equal(c.activeCashierShift.expectedCash,200);assert.equal(c.activeCashierShift.cashSalesTotal,200);assert.equal(state.deleted,true);
  }
 }],
 ['void fallback requires the original payment to share the shift store day',async()=>{
  const {c,tx,state}=unlinkedCashScenario({saleDate:'2026-10-25',paymentReceivedAt:'2026-10-26T17:00:00Z'});
  c.cashShiftRecords[0].openedAt='2026-10-26T15:00:00Z';
  assert.equal(await c.remove(tx,null,'QA Void'),true);
  assert.equal(c.activeCashierShift.expectedCash,200);assert.equal(state.deleted,true);
 }],
 ['void finishes when refresh re-enters the real inventory queue',async()=>{
  const {c,tx,state}=scenario(false,true);let refreshed=false;
  c.loadTransactionsFromDB=()=>c.runSerializedInventoryWorkflow(async()=>{
   assert.equal(state.deleted,true);assert.equal(c.transactionsList.length,0);refreshed=true;
  });
  const outcome=await Promise.race([c.remove(tx,null,'QA Void'),new Promise(resolve=>setTimeout(()=>resolve('pending'),200))]);
  assert.equal(outcome,true,'Void must release the write queue before awaiting its refresh');
  assert.equal(refreshed,true);assert.equal(c.activeCashierShift.expectedCash,0);
 }],
]){try{await fn();results.push({name,passed:true});console.log('PASS',name);}catch(error){failed++;results.push({name,passed:false,error:error.message});console.error('FAIL',name,error.message);}}
if(process.env.POS_TEST_RESULTS_DIR)fs.writeFileSync(`${process.env.POS_TEST_RESULTS_DIR}/void-regression-results.json`,JSON.stringify(results,null,2));process.exitCode=failed?1:0;})();
