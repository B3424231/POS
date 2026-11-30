const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const project = process.env.POS_TEST_PROJECT || require('node:path').resolve(__dirname, '..');
const source = fs.readFileSync(project + '/src/renderer.js', 'utf8');
const start = source.indexOf('async function commitBusinessWorkflow(');
const code = source.slice(start >= 0 ? start : source.indexOf('async function saveBusinessDatasetsAtomically('), source.indexOf('async function flushBusinessDataWrites('));
function setup(existing, rejectBatch) {
  const stored = existing ? {id:'dataset', key:'test', value:[], revision:1} : null;
  const state = {stored, batches:[], writes:[]};
  const ids = new Map(existing ? [['test', 'dataset']] : []);
  const revisions = new Map(existing ? [['test',1]] : []);
  const cache = new Map([['test', []]]);
  const ctx = {
    console, Map, Set, Error, Array, Number, Promise,
    BUSINESS_DATASET_DEFAULTS:{test:[]}, dbReady:true, businessDataHydrated:true,
    currentUser:{username:'test'}, businessDataRecordIds:ids,
    businessDataRevisions:revisions, businessDataCache:cache,
    businessDataWriteQueue:Promise.resolve(), lastBusinessDataSaveError:null,
    cloneJsonValue:value=>JSON.parse(JSON.stringify(value)),
    assertBusinessDatasetsWritable:keys=>keys.forEach(key=>assert.ok(ids.has(key))),
    assertOperationalDataReady:()=>{}, backupDataOperationInProgress:false,
    makeBusinessDataBatchRequest:(key,value)=>({method:'PATCH',url:'/dataset',body:{key,value,revision:(revisions.get(key)||0)+1}}),
    acceptBatchSavedBusinessDataset:(key,value)=>{cache.set(key,value);revisions.set(key,(revisions.get(key)||0)+1);},
    db:{
      isAuthenticated:()=>true,
      getBusinessData:async()=>state.stored,
      saveBusinessData:async(key,value)=>{state.writes.push(value);state.stored={id:'dataset',key,value,revision:1};return state.stored;},
      executeBatch:async requests=>{
        state.batches.push(requests);
        await Promise.resolve();
        if(rejectBatch)throw Error('Injected batch failure');
        for(const req of requests){assert.equal(req.body.revision,state.stored.revision+1,'queued write must use current committed revision');state.stored={...state.stored,...req.body};}
        return requests.map(req=>({status:200,body:req.body}));
      }
    }
  };
  ctx.executeSerializedBusinessBatch=async requests=>{
    const task=ctx.businessDataWriteQueue.catch(()=>null).then(()=>ctx.db.executeBatch(requests));
    ctx.businessDataWriteQueue=task.catch(()=>null);return task;
  };
  vm.createContext(ctx);vm.runInContext(code,ctx);
  return {state,ctx,cache};
}
(async()=>{
  let failures=0;
  for(const [name,run] of [
    ['failed first save never persists proposed data outside its batch',async()=>{
      const {ctx,state,cache}=setup(false,true);
      await assert.rejects(()=>ctx.saveBusinessDatasetsAtomically([['test',[{amount:100}]]]),/Injected/);
      assert.deepEqual(state.stored.value,[]);
      assert.deepEqual(cache.get('test'),[]);
      assert.equal(state.batches.length,1);
    }],
    ['queued writes construct revisions after preceding commit',async()=>{
      const {ctx,state}=setup(true,false);
      await Promise.all([ctx.saveBusinessDatasetsAtomically([['test',[1]]]),ctx.saveBusinessDatasetsAtomically([['test',[2]]])]);
      assert.deepEqual(state.batches.map(batch=>batch[0].body.revision),[2,3]);
      assert.deepEqual(JSON.parse(JSON.stringify(state.stored.value)),[2]);
    }],
    ['rejected batch leaves committed cache unchanged and is not retried',async()=>{
      const {ctx,state,cache}=setup(true,true);
      await assert.rejects(()=>ctx.saveBusinessDatasetsAtomically([['test',[1]]]),/Injected/);
      assert.deepEqual(cache.get('test'),[]);
      assert.equal(state.batches.length,1);
    }]
  ]){try{await run();console.log('PASS '+name);}catch(err){failures++;console.error('FAIL '+name+': '+err.message);}}
  if(failures)process.exitCode=1;
})();
