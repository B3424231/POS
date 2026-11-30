// Executes the actual renderer void and atomic batch helpers against disposable PocketBase.
// Generated accounts, random loopback port, isolated migrations/data; never uses :8090.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const vm=require('node:vm'),net=require('node:net'),crypto=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process'),{once}=require('node:events');
const project=process.env.POS_TEST_PROJECT||path.resolve(__dirname,'..');
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'pos-void-integration-'));
const data=path.join(scratch,'data'),migrations=path.join(scratch,'migrations');
const executable=path.join(project,'pocketbase','pocketbase.exe');
const password=crypto.randomBytes(24).toString('hex');
let child,base,superToken,actor,appToken,adminToken,cashierToken;
let passed=0;const noop=()=>{};
function section(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a,start);return source.slice(a,b).replace(/^export /gm,'');}
async function request(method,route,body,token=superToken){
 assert.ok(base&&new URL(base).port!=='8090');assert.ok(route.startsWith('/api/'));
 const response=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
 const value=response.status===204?null:await response.json();
 if(!response.ok){const error=Error(value?.message||'PocketBase rejected the test request');error.status=response.status;error.details=value?.data;throw error;}return value;
}
function check(name){passed++;console.log('PASS '+passed+': '+name);}
async function start(){
 fs.mkdirSync(migrations,{recursive:true});
 for(const name of fs.readdirSync(path.join(project,'pb_migrations'))){
  if(name.endsWith('.js')&&name!=='1784781800_seed_admin_credentials.js')fs.copyFileSync(path.join(project,'pb_migrations',name),path.join(migrations,name));
 }
 const cli=spawnSync(executable,['superuser','upsert','void-super@example.test',password,'--dir='+data,'--migrationsDir='+migrations],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(cli.status,0,cli.stderr||cli.stdout||cli.error?.message);
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
 const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));assert.notEqual(port,8090);base='http://127.0.0.1:'+port;
 let logs='';child=spawn(executable,['serve','--http=127.0.0.1:'+port,'--dir='+data,'--migrationsDir='+migrations],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',v=>logs+=v);child.stderr.on('data',v=>logs+=v);
 const deadline=Date.now()+15000;let healthy=false;
 while(Date.now()<deadline){if(child.exitCode!==null)throw Error(logs);try{if((await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)})).ok){healthy=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,50));}
 assert.ok(healthy,'Disposable PocketBase failed to start');
 superToken=(await request('POST','/api/collections/_superusers/auth-with-password',{identity:'void-super@example.test',password},'')).token;
 const admin=await request('POST','/api/collections/app_users/records',{email:'void-admin@example.test',password,passwordConfirm:password,fullname:'Void Admin',role:'Admin',status:'Active'});
 const cashier=await request('POST','/api/collections/app_users/records',{email:'void-cashier@example.test',password,passwordConfirm:password,fullname:'Void Cashier',role:'Cashier',status:'Active'});
 adminToken=(await request('POST','/api/collections/app_users/auth-with-password',{identity:admin.email,password},'')).token;
 cashierToken=(await request('POST','/api/collections/app_users/auth-with-password',{identity:cashier.email,password},'')).token;
 actor=admin;appToken=adminToken;return {admin,cashier};
}
function loadRenderer(products,transaction,records){
 const source=fs.readFileSync(path.join(project,'src','renderer.js'),'utf8');
 const dbSource=fs.readFileSync(path.join(project,'src','db.js'),'utf8');
 const dbContext=vm.createContext({api:(method,route,body)=>request(method,route,body,appToken)});
 vm.runInContext(section(dbSource,'export async function executeBatch(','// ─── TRANSACTIONS')+'\nglobalThis.execute=executeBatch;',dbContext);
 const notices=[],batches=[];
 const c=vm.createContext({console:{error:noop,warn:noop,log:noop},Date,Math,Number,String,Array,Map,Set,Promise,Error,
  ...require('../src/services/paymentMethods'),
  saleDates:require(path.join(project,'src/services/saleDates.js')),
  EXPENSES_STORAGE_KEY:'expenses',PRODUCT_IMAGE_STORAGE_KEY:'images',
  businessDataCache:new Map(records.map(r=>[r.key,structuredClone(r.value)])),businessDataRecordIds:new Map(records.map(r=>[r.key,r.id])),
  businessDataRevisions:new Map(records.map(r=>[r.key,r.revision])),businessDataVersions:new Map(),businessDataDirtyKeys:new Set(),
  businessDataWriteQueue:Promise.resolve(),inventoryWriteQueue:Promise.resolve(),lastBusinessDataSaveError:null,
  businessDataHydrated:true,backupDataOperationInProgress:false,dbReady:true,currentUser:actor,
  db:{getAuthUser:()=>actor,isAuthenticated:()=>Boolean(appToken),getProduct:id=>request('GET','/api/collections/products/records/'+id,undefined,appToken),
   getTransaction:id=>request('GET','/api/collections/transactions/records/'+id,undefined,appToken),
   executeBatch:requests=>{batches.push(structuredClone(requests));return dbContext.execute(requests);}},
  products,transactionsList:[transaction],stockMovements:[],window:{},soloPos:{},rebuildTransactionIndex:noop,
  activeCashierShift:structuredClone(records.find(r=>r.key==='cashShiftsRecordsV1').value[0]),
  cashShiftRecords:structuredClone(records.find(r=>r.key==='cashShiftsRecordsV1').value),
  cashDrawerEventRecords:structuredClone(records.find(r=>r.key==='cashDrawerEventsV1').value),
  customerRecords:structuredClone(records.find(r=>r.key==='customerDirectoryRecordsV1').value),
  reportMovementRecords:structuredClone(records.find(r=>r.key==='reportMovementRecordsV1').value),voidedTransactionRecords:[],
  REPORT_MOVEMENT_TYPES:{RECEIVABLE:'Accounts Receivable'},
  readAccountsReceivableOverrides:()=>structuredClone(records.find(r=>r.key==='accountsReceivableMetaOverridesV1').value),
  getInvoiceNo:tx=>tx.id,normalizeLookup:value=>String(value||'').trim().toLowerCase(),getTransactionDate:tx=>new Date(tx.createdAt),
  roundMoney:n=>Math.round(n*100)/100,formatQuantityValue:String,assertOperationalDataReady:noop,
  beginDataWorkflow:()=>noop,showNotice:(message,type)=>notices.push({message,type}),
  loadProductsFromDB:async()=>{},loadTransactionsFromDB:async()=>{},loadStockMovementsFromDB:async()=>{},
  renderTransactionsTable:noop,renderTransactionDetail:noop,renderProductsList:noop,updateInventoryStats:noop,
  renderInventoryTable:noop,renderInventoryMovements:noop,renderAccountsReceivableTable:noop,updateTransactionsSummary:noop,updateDashboardStats:noop,refreshReportsView:noop,
 });
 const code=[section(source,'const BUSINESS_DATASET_KEYS =','const CASHIER_ACCESSIBLE_DATASET_KEYS ='),
  section(source,'async function runSerializedInventoryWorkflow(','function getBusinessDataVersionSignature('),
  section(source,'function makeBusinessDataBatchRequest(','function readLegacyJsonValue('),
  section(source,'function assertBusinessDatasetsWritable(','function assertOperationalDataReady('),
  section(source,'async function commitBusinessWorkflow(','async function flushBusinessDataWrites('),
  section(source,'function buildLocalTransaction(','function refreshAfterSale('),
  section(source,'function parseAppDate(','function getLocalDayRange('),
  section(source,'async function deleteTransactionRecord(','window.renderTransactionsTable ='),
  'globalThis.remove=deleteTransactionRecord;'].join('\n');
 vm.runInContext(code,c,{filename:'renderer.js:disposable-void'});return {c,notices,batches};
}
async function main(){
 const {admin,cashier}=await start();
 const productBatch=await request('POST','/api/batch',{requests:Array.from({length:100},(_,i)=>({method:'POST',url:'/api/collections/products/records',body:{name:'Void Product '+i,stock:8,price:10,unit:'piece'}}))},adminToken);
 const products=productBatch.map(r=>r.body);assert.equal(products.length,100);
 const transactionNo='TRX-2026-VOID-100ITEM';
 const items=products.map(p=>({id:p.id,name:p.name,qty:1,stockQty:1,unit:'piece',price:10}));
 Object.assign(items[0],{shiftId:'SHIFT-VOID',loyaltyRedeemed:50,initialPayment:50,initialMethod:'Cash'});
 const storedTransaction=await request('POST','/api/collections/transactions/records',{transactionNo,customer:'Old QA',cashier:admin.fullname,method:'Cash',items,total:1000,subtotal:1000,payment:1000,change:0,paymentStatus:'Paid',itemsCount:100,status:'Completed',occurredAt:'2026-10-27T01:00:00Z'},adminToken);
 const transaction={...storedTransaction,_pbId:storedTransaction.id,id:transactionNo,createdAt:storedTransaction.occurredAt};
 const shift={id:'SHIFT-VOID',status:'Open',startingFloat:0,cashSalesTotal:50,nonCashSalesTotal:0,payInTotal:950,payOutTotal:0,expectedCash:1000,openedAt:'2026-10-27T00:00:00Z'};
 const values={
  accountsReceivableMetaOverridesV1:{[transactionNo]:{initialPayment:50,initialMethod:'Cash'}},
  reportMovementRecordsV1:[{eventKey:'ar:'+storedTransaction.id+':payment:1',type:'Accounts Receivable',action:'Customer Payment',reference:transactionNo,amount:950,method:'Cash'}],
  cashShiftsRecordsV1:[shift],
  cashDrawerEventsV1:[{id:'PAY-VOID',shiftId:shift.id,type:'Pay In',amount:950,reason:'AR Payment: '+transactionNo,transactionId:transactionNo,invoiceNo:transactionNo,source:'AR Collection'}],
  customerDirectoryRecordsV1:[{id:'CUST-VOID',name:'Renamed QA',previousNames:['Old QA'],loyaltyPoints:55,totalSpent:1000,currentBalance:0}],
  voidedTransactionsRecordsV1:[],
 };
 const records=[];for(const[key,value]of Object.entries(values))records.push(await request('POST','/api/collections/business_data/records',{key,value,schemaVersion:1,revision:1,updatedBy:admin.fullname},adminToken));
 const {c,batches}=loadRenderer(products,transaction,records);
 actor=cashier;appToken=cashierToken;
 assert.equal(await c.remove(transaction,null,'QA Void'),false);assert.equal(batches.length,0);
 check('Cashier renderer authorization rejects the void before any request');
 await assert.rejects(request('POST','/api/batch',{requests:[{method:'PATCH',url:'/api/collections/products/records/'+products[0].id,body:{stock:999}},{method:'DELETE',url:'/api/collections/transactions/records/'+storedTransaction.id}]},cashierToken));
 assert.equal((await request('GET','/api/collections/products/records/'+products[0].id)).stock,8);
 assert.equal((await request('GET','/api/collections/transactions/records/'+storedTransaction.id)).transactionNo,transactionNo);
 check('PocketBase rules reject Cashier void batches without partial stock changes');
 actor=admin;appToken=adminToken;
 // Force the final dataset revision to remain unchanged; the real update rule rejects it.
 c.businessDataRevisions.set('voidedTransactionsRecordsV1',0);
 assert.equal(await c.remove(transaction,null,'QA Void'),false);assert.equal(batches.length,1);assert.equal(batches[0].length,207);
 assert.equal((await request('GET','/api/collections/transactions/records/'+storedTransaction.id)).transactionNo,transactionNo);
 const unchangedProducts=(await request('GET','/api/collections/products/records?perPage=200')).items;
 assert.ok(unchangedProducts.every(p=>p.stock===8));
 assert.equal((await request('GET','/api/collections/stock_movements/records?perPage=1')).totalItems,0);
 for(const record of records){const persisted=await request('GET','/api/collections/business_data/records/'+record.id);assert.equal(persisted.revision,1);assert.deepEqual(persisted.value,record.value);}
 assert.equal(c.customerRecords[0].loyaltyPoints,55);assert.equal(c.activeCashierShift.expectedCash,1000);assert.equal(c.voidedTransactionRecords.length,0);
 check('Rejected last dataset rolls back all 207 stock, movement, deletion and metadata requests');
 c.businessDataRevisions.set('voidedTransactionsRecordsV1',1);
 assert.equal(await c.remove(transaction,null,'QA Void'),true);assert.equal(batches.length,2);assert.equal(batches[1].length,207);
 await assert.rejects(request('GET','/api/collections/transactions/records/'+storedTransaction.id));
 assert.ok((await request('GET','/api/collections/products/records?perPage=200')).items.every(p=>p.stock===9));
 assert.equal((await request('GET','/api/collections/stock_movements/records?perPage=1')).totalItems,100);
 const saved={};for(const record of records){const persisted=await request('GET','/api/collections/business_data/records/'+record.id);assert.equal(persisted.revision,2);saved[persisted.key]=persisted.value;}
 assert.equal(saved.cashShiftsRecordsV1[0].expectedCash,0);assert.equal(saved.customerDirectoryRecordsV1[0].loyaltyPoints,100);assert.equal(saved.customerDirectoryRecordsV1[0].totalSpent,0);
 assert.equal(saved.cashDrawerEventsV1.filter(e=>e.reversalOf==='PAY-VOID').length,1);assert.equal(saved.voidedTransactionsRecordsV1.length,1);assert.equal(saved.reportMovementRecordsV1.length,0);assert.deepEqual(saved.accountsReceivableMetaOverridesV1,{});
 check('Admin retry commits the full 100-product void and all six accounting datasets once');
 assert.equal(await c.remove(transaction,null,'QA Void'),false);assert.equal(batches.length,2);
 assert.equal((await request('GET','/api/collections/stock_movements/records?perPage=1')).totalItems,100);
 check('Retrying an already completed void cannot restore inventory or loyalty twice');
 console.log('Verified '+passed+' real PocketBase void integration checks; maximum atomic batch:207 requests.');
}
main().catch(error=>{console.error(error.stack||error);if(error.details)console.error(JSON.stringify(error.details));process.exitCode=1;}).finally(async()=>{
 if(child&&child.exitCode===null&&child.signalCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
 const relative=path.relative(os.tmpdir(),scratch);assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));fs.rmSync(scratch,{recursive:true,force:true});
});
