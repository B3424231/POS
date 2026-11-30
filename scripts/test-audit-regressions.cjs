const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = process.env.POS_TEST_PROJECT || path.resolve(__dirname, '..');
let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log('PASS:', name); }
function sliceFunction(source, start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Cannot locate ${start}`);
  return source.slice(first, last).replace(/^export /, '');
}

(async () => {
  const matcherSource = fs.readFileSync(path.join(root, 'src/services/productSearch.js'), 'utf8');
  const { createProductSearchMatcher } = await import('data:text/javascript;base64,' + Buffer.from(matcherSource).toString('base64'));
  const product = { name: 'Chappie Stainless-Steel Door Hinges 4 inch', brand: 'CHAPPIE', code: 'PRD-0364', barcode: '00123456789', category: 'Hardware', description: 'Heavy duty', location: 'Shelf A-1' };
  for (const query of ['CHAPPIE HINGES', 'hing chap', '  Hinges   CHAPPIE  ', 'steel 4', 'PRD 0364', '0012345', 'heavy duty', 'shelf a 1', '']) {
    await check(`Product search handles ${JSON.stringify(query)}`, () => assert.equal(createProductSearchMatcher(query)(product), true));
  }
  await check('Product search requires every search term', () => assert.equal(createProductSearchMatcher('chappie cement')(product), false));
  await check('Product search normalizes accented text', () => assert.equal(createProductSearchMatcher('cafe')({ name: 'Café Light' }), true));

  const solo = fs.readFileSync(path.join(root, 'src/services/soloPosExpansion.js'), 'utf8');
  const overrideSource = sliceFunction(solo, 'export function applyItemDiscountOverride(', 'export function resetItemDiscountOverride(');
  const item = { id:'item', cartKey:'item-bag', price:240, originalPrice:240, qty:1, discountValue:0 };
  const notices = [];
  let admin = true;
  const overrideContext = vm.createContext({
    ctx:{ getCart:()=>[item], getCurrentUser:()=>({username:admin?'Admin':'Cashier',role:admin?'Admin':'Cashier'}), showNotice:(message,type)=>notices.push({message,type}), renderCart:()=>{},updateTotals:()=>{},roundMoney:n=>Math.round((n+Number.EPSILON)*100)/100 },
    isCurrentUserAdmin:()=>admin, closeItemDiscountOverrideModal:()=>{}, confirm:()=>true,
  });
  vm.runInContext(overrideSource+'\nglobalThis.apply=applyItemDiscountOverride;',overrideContext);
  await check('Rejected item discount cannot silently change its price',()=>{
    overrideContext.apply('item-bag','100','percent',150,'Invalid edit');
    assert.equal(item.price,240); assert.equal(item.isPriceOverridden,undefined);
  });
  await check('Admin item override commits only after validation',()=>{
    overrideContext.apply('item-bag','200','percent',10,'Approved');
    assert.equal(item.price,200); assert.equal(item.lineDiscountTotal,20);
  });
  await check('Cashier override requires a reason without mutating the cart',()=>{
    admin=false;
    overrideContext.apply('item-bag','1','amount',0,'  ');
    assert.equal(item.price,200); assert.ok(notices.at(-1).message.includes('reason'));
  });
  await check('Cashier override records its reason and actor',()=>{
    overrideContext.apply('item-bag','180','amount',0,'Price match');
    assert.equal(item.price,180); assert.equal(item.overrideReason,'Price match');
    assert.equal(item.authorizedBy,'Cashier: Cashier');
  });

  const renderer=fs.readFileSync(path.join(root,'src/renderer.js'),'utf8');
  const addSource=sliceFunction(renderer,'function getCartKey(','function renderCart(');
  const smallProduct={id:'small-stock',name:'Fractional stock',unit:'kilogram',stock:0.112,price:100};
  const smallCart=[];
  const addContext=vm.createContext({
    products:[smallProduct],cart:smallCart,window:{},
    normalizeProductUnit:(unit,fallback='piece')=>String(unit||fallback).toLowerCase(),
    hasPiecePricing:p=>Number(p.piecePrice)>0&&Number(p.kgPerPiece)>0,
    document:{getElementById:()=>({value:'Retail'})},
    showNotice:()=>{},formatSaleQuantity:n=>String(n),getProductUnitLabel:n=>n,
    renderCart:()=>{},updateTotals:()=>{},
  });
  vm.runInContext(addSource+'\nglobalThis.add=addToCart;',addContext);
  await check('Stock below one base unit can be added to the cart',()=>{
    addContext.add(smallProduct.id);
    assert.equal(smallCart[0].qty,0.112);assert.equal(smallCart[0].stockQty,0.112);
  });
  await check('Small stock quantities retain six-decimal precision',()=>{
    smallCart.length=0;smallProduct.stock=0.0001;addContext.add(smallProduct.id);
    assert.equal(smallCart[0].qty,0.0001);assert.equal(smallCart[0].stockQty,0.0001);
  });
  await check('Out-of-stock products cannot create an empty cart line',()=>{
    smallCart.length=0;smallProduct.stock=0;addContext.add(smallProduct.id);assert.equal(smallCart.length,0);
  });
  const collectionSource=sliceFunction(renderer,'function findAccountsReceivableCustomer(','async function setAccountsReceivablePaid(')
    + sliceFunction(renderer,'function normalizeReportMovement(','function buildAccountsReceivableStatusMovement(');
  const tx={id:'AR-TEST',_pbId:'aaaaaaaaaaaaaaa',customer:'QA Customer',total:240,payment:40,paymentStatus:'Unpaid'};
  let failSave=true;
  const arContext=vm.createContext({
    ...require('../src/services/paymentMethods'),
    console,transactionsList:[tx],customerRecords:[],reportMovementRecords:[],dbReady:true,
    currentUser:{username:'QA Admin'},REPORT_MOVEMENT_TYPES:{RECEIVABLE:'AR'},
    BUSINESS_DATASET_KEYS:{CUSTOMERS:'customers',REPORT_MOVEMENTS:'movements',RECEIVABLE_META:'arMeta'},
    beginDataWorkflow:()=>()=>{},runSerializedInventoryWorkflow:async work=>work(),
    cloneJsonValue:value=>JSON.parse(JSON.stringify(value)),
    parseAppDate:value=>new Date(value),readAccountsReceivableOverrides:()=>({}),
    commitBusinessWorkflow:async ({requests,datasets})=>{
      if(failSave)throw new Error('Injected persistence failure');
      assert.equal(requests.length,1);assert.equal(requests[0].method,'PATCH');
      assert.ok(datasets.some(([key])=>key==='movements'));
    },
    db:{isAuthenticated:()=>true,updateTransaction:async()=>{if(failSave)throw new Error('Injected persistence failure');}},
    roundMoney:n=>Math.round((Number(n)+Number.EPSILON)*100)/100,
    showNotice:(message,type)=>notices.push({message,type}),formatCurrency:n=>String(n),
    activeCashierShift:null,soloPos:{},closeArCollectionModal:()=>{},renderAccountsReceivableTable:()=>{},
    getInvoiceNo:t=>t.id,updateTransactionsSummary:()=>{},updateDashboardStats:()=>{},refreshReportsView:()=>{},
  });
  vm.runInContext(collectionSource+'\nglobalThis.collect=collectAccountsReceivablePayment;',arContext);
  await check('Failed AR save preserves the invoice balance and shows no success',async()=>{
    const before=notices.length;
    await assert.rejects(arContext.collect(tx.id,50,'Bank Transfer'),/Injected persistence failure/);
    assert.equal(tx.payment,40); assert.equal(tx.paymentStatus,'Unpaid');
    assert.ok(!notices.slice(before).some(n=>n.type==='success'));
  });
  await check('Confirmed AR save updates the payment balance',async()=>{
    failSave=false; await arContext.collect(tx.id,50,'Bank Transfer'); assert.equal(tx.payment,90);
  });
  await check('AR overpayment is rejected without changing the invoice',async()=>{
    await assert.rejects(arContext.collect(tx.id,200,'Bank Transfer'),/cannot exceed/); assert.equal(tx.payment,90);
  });
  await check('Backup preference reads wait for database restart and still require Admin authorization', async()=>{
    const main=fs.readFileSync(path.join(root,'src/main.js'),'utf8');
    const start=main.indexOf("  ipcMain.handle('get-backup-preferences'");
    const end=main.indexOf("  ipcMain.handle('choose-backup-directory'",start);
    let release, calls=0, handler;
    const pause=new Promise(resolve=>{release=resolve;});
    const context=vm.createContext({ipcMain:{handle:(_,fn)=>{handler=fn;}},mainWindow:{webContents:{id:7}},
      activeDataOperationPromise:pause,requireActiveAppUser:async(_token,role)=>{assert.equal(role,'Admin');calls++;},getPublicBackupPreferences:()=>({enabled:false})});
    vm.runInContext(main.slice(start,end),context);
    const pending=handler({sender:{id:7}},'test-token');
    assert.equal(calls,0); release(); await pending; assert.equal(calls,1);
    await assert.rejects(handler({sender:{id:99}},'test-token'),/application window/);
  });
  console.log(`Verified ${passed} source-function regression cases. These checks do not replace UI or database integration tests.`);
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
