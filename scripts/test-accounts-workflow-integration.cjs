// Actual renderer workflows and batch helper against disposable PocketBase; never :8090.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const vm=require('node:vm'),net=require('node:net'),crypto=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process'),{once}=require('node:events');
const project=process.env.POS_TEST_PROJECT||path.resolve(__dirname,'..');
const acorn=require(path.join(project,'node_modules/acorn'));
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'pos-accounts-integration-'));
const data=path.join(scratch,'data'),migrations=path.join(scratch,'migrations');
const executable=path.join(project,'pocketbase/pocketbase.exe'),password=crypto.randomBytes(24).toString('hex');
let child,base,token,appToken,admin;let passed=0;
const noop=()=>{},clone=x=>JSON.parse(JSON.stringify(x));
function check(name){passed++;console.log('PASS '+passed+': '+name);}
async function request(method,route,body,auth=token){
 assert.ok(new URL(base).port!=='8090');
 const response=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:auth}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
 const value=response.status===204?null:await response.json();
 if(!response.ok)throw Error(value.message||'Rejected test request');return value;
}
async function start(){
 fs.mkdirSync(migrations,{recursive:true});
 for(const name of fs.readdirSync(path.join(project,'pb_migrations')))if(name.endsWith('.js')&&name!=='1784781800_seed_admin_credentials.js')fs.copyFileSync(path.join(project,'pb_migrations',name),path.join(migrations,name));
 const cli=spawnSync(executable,['superuser','upsert','accounts-super@example.test',password,'--dir='+data,'--migrationsDir='+migrations],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(cli.status,0,cli.stderr||cli.stdout);
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(r=>listener.close(r));assert.notEqual(port,8090);base='http://127.0.0.1:'+port;
 child=spawn(executable,['serve','--http=127.0.0.1:'+port,'--dir='+data,'--migrationsDir='+migrations],{windowsHide:true,stdio:'ignore'});
 let healthy=false;for(let i=0;i<180;i++){try{if((await fetch(base+'/api/health')).ok){healthy=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}assert.ok(healthy);
 token=(await request('POST','/api/collections/_superusers/auth-with-password',{identity:'accounts-super@example.test',password},'')).token;
 admin=await request('POST','/api/collections/app_users/records',{email:'accounts-admin@example.test',password,passwordConfirm:password,fullname:'Accounts Admin',role:'Admin',status:'Active'});
 appToken=(await request('POST','/api/collections/app_users/auth-with-password',{identity:admin.email,password},'')).token;
}
function load(records,tx){
 const source=fs.readFileSync(process.env.POS_TEST_RENDERER_SOURCE||path.join(project,'src/renderer.js'),'utf8'),tree=acorn.parse(source,{ecmaVersion:'latest',sourceType:'module'});
 const fn=name=>{const n=tree.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);assert.ok(n,name);return source.slice(n.start,n.end);};
 const submit=(name,object)=>{
  let found;function walk(n){if(!n||typeof n!=='object')return;if(n.type==='CallExpression'&&n.callee.type==='MemberExpression'&&n.callee.object.name===object&&n.callee.property.name==='addEventListener'&&n.arguments[0]?.value==='submit')found=n.arguments[1];for(const[key,value]of Object.entries(n))if(!['start','end'].includes(key)){if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}}
  walk(tree.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name));assert.ok(found);return source.slice(found.start,found.end);
 };
 const values={},notices=[],batches=[];
 const c=vm.createContext({console:{error:noop,warn:noop},Date,Math,Number,String,Array,Map,Set,Promise,Error,
  ...require('../src/services/paymentMethods'),
  EXPENSES_STORAGE_KEY:'expenses',PRODUCT_IMAGE_STORAGE_KEY:'images',AR_META_STORAGE_KEY:'accountsReceivableMetaOverridesV1',
  businessDataCache:new Map(records.map(r=>[r.key,clone(r.value)])),businessDataRecordIds:new Map(records.map(r=>[r.key,r.id])),
  businessDataRevisions:new Map(records.map(r=>[r.key,r.revision])),businessDataVersions:new Map(),businessDataDirtyKeys:new Set(),
  businessDataWriteQueue:Promise.resolve(),inventoryWriteQueue:Promise.resolve(),lastBusinessDataSaveError:null,
  businessDataHydrated:true,backupDataOperationInProgress:false,dbReady:true,currentUser:admin,
  db:{isAuthenticated:()=>true,executeBatch:requests=>{batches.push(clone(requests));return request('POST','/api/batch',{requests},appToken);}},
  transactionsList:[tx],customerRecords:clone(records.find(r=>r.key==='customerDirectoryRecordsV1').value),
  expensesList:[],reportMovementRecords:[],activeCashierShift:clone(records.find(r=>r.key==='cashShiftsRecordsV1').value[0]),
  cashShiftRecords:clone(records.find(r=>r.key==='cashShiftsRecordsV1').value),cashDrawerEventRecords:[],
  soloPos:{},getInvoiceNo:tx=>tx.id,roundMoney:n=>Math.round((n+Number.EPSILON)*100)/100,
  normalizeLookup:v=>String(v||'').toLowerCase(),parseAppDate:v=>new Date(v),formatDateInputValue:d=>d.toISOString().slice(0,10),
  REPORT_MOVEMENT_TYPES:{RECEIVABLE:'Accounts Receivable'},assertOperationalDataReady:noop,beginDataWorkflow:()=>noop,
  showNotice:(message,type)=>notices.push({message,type}),formatCurrency:String,
  document:{getElementById:id=>({value:values[id],focus:noop})},
  closeArCollectionModal:noop,closeArEditModal:noop,renderAccountsReceivableTable:noop,renderExpensesTable:noop,
  updateExpensesStats:noop,updateVoidedExpensesBadge:noop,closeExpenseModal:noop,confirm:()=>true,
  form:{querySelector:()=>({disabled:false})},expenseSaveInProgress:false,currentExpenseCategories:['Utilities'],
  editForm:{querySelector:()=>({disabled:false})},
  updateActiveShiftBanner:noop,updatePosShiftIndicator:noop,renderShiftsTable:noop,isCurrentUserAdmin:()=>true,
 });
 const constants=source.slice(source.indexOf('const BUSINESS_DATASET_KEYS ='),source.indexOf('const CASHIER_ACCESSIBLE_DATASET_KEYS ='));
 const names=['cloneJsonValue','makeBusinessDataBatchRequest','acceptBatchSavedBusinessDataset','readBusinessDataset',
  'runSerializedInventoryWorkflow','assertBusinessDatasetsWritable','commitBusinessWorkflow','readAccountsReceivableOverrides',
  'normalizeReportMovement','findAccountsReceivableCustomer','getAccountsReceivablePaymentEntries','planAccountsReceivablePaymentChange','planAccountsReceivableCashAdjustment',
  'collectAccountsReceivablePayment','getExpensePaidCashAmount','planExpenseCashAdjustment','normalizeExpenseRecord','deleteExpense','buildReportPaymentRows',
  'getInternalUseExpenseAmount','describeInternalUseCost','saveInventoryStockChange','formatSaleQuantity','formatQuantityValue','getUnitAbbreviation','normalizeProductUnit'];
 vm.runInContext(constants+'\n'+names.map(fn).join('\n')+'\nglobalThis.keys=BUSINESS_DATASET_KEYS;',c);
 c.ctx={getActiveShift:()=>c.activeCashierShift,getCashDrawerEvents:()=>c.cashDrawerEventRecords,getCashShiftRecords:()=>c.cashShiftRecords,
  getCurrentUser:()=>admin,roundMoney:c.roundMoney,BUSINESS_DATASET_KEYS:c.keys,
  setCashDrawerEvents:events=>{c.cashDrawerEventRecords=events;},setCashShiftRecords:shifts=>{c.cashShiftRecords=shifts;},setActiveShift:shift=>{c.activeCashierShift=shift;}};
 const solo=fs.readFileSync(path.join(project,'src/services/soloPosExpansion.js'),'utf8');
 const a=solo.indexOf('export function planDrawerFloatEvent('),b=solo.indexOf('export async function recordDrawerFloatEvent(',a);
 vm.runInContext(solo.slice(a,b).replace(/^export /gm,''),c);
 c.soloPos.planDrawerFloatEvent=c.planDrawerFloatEvent;c.soloPos.applyDrawerFloatPlan=c.applyDrawerFloatPlan;
 c.edit=vm.runInContext('('+submit('setupAccountsReceivableEvents','editForm')+')',c);
 c.saveExpense=vm.runInContext('('+submit('setupExpensesEvents','form')+')',c);
 return {c,values,batches,notices};
}
async function main(){
 await start();
 const initialItems=[{name:'Test Item',price:100,qty:1,customerId:'A',initialPayment:40,initialMethod:'Cash'}];
 const persisted=await request('POST','/api/collections/transactions/records',{transactionNo:'AR-INTEGRATION',customer:'Alpha',cashier:admin.fullname,method:'Cash',items:initialItems,total:100,subtotal:100,payment:40,paymentStatus:'Unpaid',itemsCount:1,status:'Completed',occurredAt:'2026-10-27T01:00:00Z'},appToken);
 const tx={...persisted,id:persisted.transactionNo,_pbId:persisted.id};
 const datasets={expenses:[],customerDirectoryRecordsV1:[{id:'A',name:'Alpha',currentBalance:60},{id:'B',name:'Bravo',currentBalance:0}],
  reportMovementRecordsV1:[],accountsReceivableMetaOverridesV1:{},cashDrawerEventsV1:[],
  cashShiftsRecordsV1:[{id:'S1',status:'Open',startingFloat:500,cashSalesTotal:40,payInTotal:0,payOutTotal:0,expectedCash:540}]};
 const records=[];for(const[key,value]of Object.entries(datasets))records.push(await request('POST','/api/collections/business_data/records',{key,value,schemaVersion:1,revision:1,updatedBy:admin.fullname},appToken));
 const {c,values,batches,notices}=load(records,tx);
 const getInvoice=()=>request('GET','/api/collections/transactions/records/'+persisted.id);
 const storedDataset=key=>request('GET','/api/collections/business_data/records/'+records.find(r=>r.key===key).id);
 c.businessDataRevisions.set('customerDirectoryRecordsV1',0);
 await assert.rejects(c.collectAccountsReceivablePayment(tx.id,25,'GCash','Transfer'));
 assert.equal(batches.length,1);
 assert.equal((await getInvoice()).payment,40);assert.equal(tx.payment,40);assert.equal(c.customerRecords[0].currentBalance,60);assert.equal(c.reportMovementRecords.length,0);
 for(const record of records){const stored=await storedDataset(record.key);assert.equal(stored.revision,1);assert.deepEqual(stored.value,record.value);}
 check('AR collection rejection rolls invoice/customer/method ledger back together');
 c.businessDataRevisions.set('customerDirectoryRecordsV1',1);
 await c.collectAccountsReceivablePayment(tx.id,25,'GCash','Transfer');
 await c.collectAccountsReceivablePayment(tx.id,10,'Cash','Cash collection');
 assert.equal((await getInvoice()).payment,75);assert.equal((await storedDataset('customerDirectoryRecordsV1')).value[0].currentBalance,25);
 assert.equal((await storedDataset('cashDrawerEventsV1')).value[0].source,'AR Collection');
 assert.equal((await storedDataset('cashShiftsRecordsV1')).value[0].expectedCash,550);
 let rows=c.buildReportPaymentRows(c.transactionsList);assert.equal(rows.find(r=>r.method==='Cash').sales,50);assert.equal(rows.find(r=>r.method==='GCash').sales,25);
 check('Partial Cash/GCash collections persist accurate methods, balances and drawer events');
 Object.assign(values,{'ar-edit-tx-id':tx.id,'ar-edit-customer':'Bravo','ar-edit-due-date':'2026-11-01','ar-edit-method':'Cash','ar-edit-notes':'Corrected payment','ar-edit-payment':'50'});
 await c.edit({preventDefault:noop});
 assert.equal((await getInvoice()).payment,50);assert.equal((await getInvoice()).items[0].customerId,'B');
 assert.equal((await storedDataset('customerDirectoryRecordsV1')).value[0].currentBalance,0);assert.equal((await storedDataset('customerDirectoryRecordsV1')).value[1].currentBalance,50);
 assert.equal((await storedDataset('cashShiftsRecordsV1')).value[0].expectedCash,540);
 rows=c.buildReportPaymentRows(c.transactionsList);assert.equal(rows.find(r=>r.method==='Cash').sales,40);assert.equal(rows.find(r=>r.method==='GCash').sales,10);
 check('AR reassignment and payment reduction atomically preserve stable IDs and actual payment methods');
 const before=clone([c.transactionsList,c.customerRecords,c.reportMovementRecords,c.cashDrawerEventRecords,c.activeCashierShift]);
 const metaRevision=c.businessDataRevisions.get('accountsReceivableMetaOverridesV1');c.businessDataRevisions.set('accountsReceivableMetaOverridesV1',metaRevision-1);
 values['ar-edit-customer']='Alpha';values['ar-edit-payment']='25';const count=notices.length;
 await c.edit({preventDefault:noop});
 assert.deepEqual(clone([c.transactionsList,c.customerRecords,c.reportMovementRecords,c.cashDrawerEventRecords,c.activeCashierShift]),before);
 assert.equal((await getInvoice()).payment,50);assert.equal(notices.slice(count).some(n=>n.type==='success'),false);c.businessDataRevisions.set('accountsReceivableMetaOverridesV1',metaRevision);
 check('Rejected AR edit retains every local state and persisted invoice');
 Object.assign(values,{'expense-edit-id':'','expense-modal-date':'2026-01-01','expense-modal-amount':'100','expense-modal-category':'Utilities','expense-modal-payment':'Cash Payment','expense-modal-description':'Power','expense-modal-reference':'REF','expense-modal-notes':'','expense-modal-status':'Unpaid'});
 const drawerCount=c.cashDrawerEventRecords.length;await c.saveExpense({preventDefault:noop});
 assert.equal(c.expensesList[0].status,'Unpaid');assert.equal((await storedDataset('cashDrawerEventsV1')).value.length,drawerCount);
 check('Unpaid expense persists without paying cash out');
 values['expense-edit-id']=c.expensesList[0].id;values['expense-modal-status']='Paid';await c.saveExpense({preventDefault:noop});
 values['expense-modal-amount']='60';await c.saveExpense({preventDefault:noop});await c.deleteExpense(c.expensesList[0].id);
 assert.equal((await storedDataset('expenses')).value[0].status,'Voided');assert.equal((await storedDataset('cashShiftsRecordsV1')).value[0].expectedCash,540);
 const expenseEvents=(await storedDataset('cashDrawerEventsV1')).value.filter(e=>e.source==='Expense');
 assert.deepEqual(expenseEvents.map(e=>[e.type,e.amount]),[['Pay In',60],['Pay In',40],['Pay Out',100]]);
 check('Expense settlement, edit and void commit auditable cash deltas with no drift');
 const expenseRevision=c.businessDataRevisions.get('expenses');c.businessDataRevisions.set('expenses',expenseRevision-1);
 values['expense-edit-id']='';values['expense-modal-amount']='80';const state=clone([c.expensesList,c.cashDrawerEventRecords,c.activeCashierShift]);await c.saveExpense({preventDefault:noop});
 assert.deepEqual(clone([c.expensesList,c.cashDrawerEventRecords,c.activeCashierShift]),state);assert.equal((await storedDataset('expenses')).value.length,1);
 check('Rejected expense batch leaves expense history and drawer unchanged');
 c.businessDataRevisions.set('expenses',expenseRevision);
 values['expense-modal-amount']='50';values['expense-modal-description']='Fuel';await c.saveExpense({preventDefault:noop});
 const paidExpense=c.expensesList.find(e=>e.description==='Fuel');assert.ok(paidExpense);
 c.cashShiftRecords[0].status='Closed';c.activeCashierShift=null;
 await c.commitBusinessWorkflow({datasets:[[c.keys.CASH_SHIFTS,c.cashShiftRecords]]});
 await c.deleteExpense(paidExpense.id);
 assert.equal((await storedDataset('expenses')).value.find(e=>e.id===paidExpense.id).status,'Voided');
 assert.equal((await storedDataset('cashShiftsRecordsV1')).value[0].status,'Closed');
 assert.equal((await storedDataset('cashShiftsRecordsV1')).value[0].expectedCash,540);
 assert.equal(c.activeCashierShift,null);
 assert.equal((await storedDataset('cashDrawerEventsV1')).value[0].expenseId,paidExpense.id);
 check('Voiding an expense after shift closure reverses the linked historical payout atomically');
 await testInternalUse(c, storedDataset);
 console.log('Verified '+passed+' disposable PocketBase accounts workflows; '+batches.length+' real atomic batches.');
}

async function testInternalUse(c, storedDataset) {
 const savedProduct = await request('POST', '/api/collections/products/records', {
   name: 'Store supplies', unit: 'piece', price: 95, wholesalePrice: 50, stock: 10,
 }, appToken);
 const product = { ...savedProduct, _pbId: savedProduct.id };
 const movement = {
   id: 'testinternal001', internalUse: 'record-expense', type: 'out', productId: product.id,
   productName: product.name, qty: 2, unit: product.unit, performedBy: admin.fullname, occurredAt: new Date().toISOString(),
 };
 const stock = async () => (await request('GET', '/api/collections/products/records/' + product.id)).stock;
 const expenses = async () => (await storedDataset('expenses')).value;
 const saleCount = async () => (await request('GET', '/api/collections/transactions/records?perPage=1')).totalItems;
 const originalSales = await saleCount();
 const originalDrawer = await storedDataset('cashDrawerEventsV1');
 const originalShifts = await storedDataset('cashShiftsRecordsV1');
 const originalExpenses = await expenses();
 const revision = c.businessDataRevisions.get('expenses');
 c.businessDataRevisions.set('expenses', revision - 1);
 await assert.rejects(c.saveInventoryStockChange(product, movement, 8));
 assert.equal(await stock(), 10);
 assert.deepEqual(await expenses(), originalExpenses);
 await assert.rejects(request('GET', '/api/collections/stock_movements/records/' + movement.id));
 c.businessDataRevisions.set('expenses', revision);
 check('Rejected expense rolls back the stock change and the movement');

 const result = await c.saveInventoryStockChange(product, movement, 8);
 assert.equal(result.stock, 8);
 product.stock = result.stock;
 const storedExpense = (await expenses()).find(item => item.stockMovementId === movement.id);
 assert.equal(storedExpense.amount, 100);
 assert.equal(storedExpense.reference, movement.id);
 assert.equal(c.getExpensePaidCashAmount(storedExpense), 0);
 assert.equal((await request('GET', '/api/collections/stock_movements/records/' + movement.id)).internalUse, 'record-expense');
 await assert.rejects(c.saveInventoryStockChange(product, movement, 6));
 assert.equal(await stock(), 8);
 assert.equal((await expenses()).length, originalExpenses.length + 1);
 check('Two units at cost 50 create one linked expense of 100, and replay leaves both totals intact');

 const already = { ...movement, id: 'testinternal002', qty: 0.5, internalUse: 'already-expensed' };
 product.stock = (await c.saveInventoryStockChange(product, already, 7.5)).stock;
 assert.equal(await stock(), 7.5);
 assert.equal((await request('GET', '/api/collections/stock_movements/records/' + already.id)).internalUse, 'already-expensed');
 await assert.rejects(c.saveInventoryStockChange(product, { ...movement, id: 'testinternal003', qty: 8 }, 0));
 await assert.rejects(c.saveInventoryStockChange({ ...product, wholesalePrice: 0 }, movement, 5.5), /Cost \/ Wholesale/);
 assert.equal(await stock(), 7.5);
 assert.equal((await expenses()).length, originalExpenses.length + 1);
 const stale = { ...movement, id: 'testinternal004' };
 await assert.rejects(c.saveInventoryStockChange({ ...product, stock: 9 }, stale, 7));
 await assert.rejects(c.saveInventoryStockChange({ ...product, wholesalePrice: 80 }, stale, 5.5));
 assert.equal(await stock(), 7.5);
 await request('PATCH', '/api/collections/products/records/' + product.id, {stock: 0.3}, appToken);
 product.stock = 0.3;
 product.stock = (await c.saveInventoryStockChange(product, { ...already, id: 'testinternal005', qty: 0.2 }, 0.1)).stock;
 assert.equal(product.stock, 0.1);
 await c.saveInventoryStockChange(product, { ...already, id: 'testinternal006', qty: 0.1 }, 0);
 assert.equal(await stock(), 0);
 assert.equal((await expenses()).length, originalExpenses.length + 1);
 check('Concurrent stock or cost changes reject the batch, and decimal stock can be fully consumed');
 assert.equal(await saleCount(), originalSales);
 assert.deepEqual(await storedDataset('cashDrawerEventsV1'), originalDrawer);
 assert.deepEqual(await storedDataset('cashShiftsRecordsV1'), originalShifts);
 check('Already-expensed fractional use changes only stock, and missing cost or insufficient stock leaves all ledgers intact');
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;}).finally(async()=>{
 if(child&&child.exitCode===null){const closed=once(child,'exit');child.kill();await closed;}
 assert.equal(path.dirname(scratch),os.tmpdir());assert.ok(path.basename(scratch).startsWith('pos-accounts-integration-'));fs.rmSync(scratch,{recursive:true,force:true});
});

