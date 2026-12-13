import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import {createMemoryStorage} from '../src/runtime/memory-storage.ts';
import { legacySource } from './plugin-fixtures.mjs';

for (const version of [undefined, 1, 2]) {
  test(`private legacy adaptation preserves ${version ?? 'LNReader'} getters, receivers, defaults and paths`, async () => {
    const warnings = [], storage=createMemoryStorage();
    const runtime = init({storage,warn:message=>warnings.push(message)});
    const source=await runtime.load('legacy',legacySource(version));
    assert.equal(source.metadata.name,'Legacy legacy');
    const result=await source.homepageAction({action:{type:'popular'},page:8});
    assert.equal(result.items[0].path,'//raw/#legacy');
    assert.deepEqual(storage.module('legacy').storage.get('browse'),{
      page:version===undefined?8:9,receiver:'legacy',optional:'undefined',options:{showLatestNovels:false,filters:{title:{type:'Text',value:'default'}}},
    });
    assert.equal(warnings.length,1);assert.match(warnings[0],/unknown module/);
    assert.equal((await source.resolveUrl({path:'//raw/#legacy',kind:'work'})).url,'//raw/#legacy');
    assert.equal((await source.resolveUrl({path:'/raw//opaque#legacy',kind:'work'})).url,'https://legacy.example/base|/raw//opaque#legacy|true');
    const chapter=await source.chapter({path:'//c/#raw',work:'w'});
    assert.equal(chapter.html,'<p>legacy</p>');assert.equal(chapter.contentType,'novel');
  });
}
test('failed private legacy operations flush writes before rejecting and storage survives reload',async()=>{
  const storage=createMemoryStorage(),runtime=init({storage,warn(){}});
  await runtime.load('legacy',legacySource());
  await assert.rejects(runtime.get('legacy').chapter({path:'fail',work:'w'}),/expected failure/);
  await runtime.remove('legacy');await runtime.load('legacy',legacySource());
  assert.equal(storage.module('legacy').storage.get('beforeError'),'fail');
});
test('source operations and inspection keys isolate persisted settings',async()=>{
  const storage=createMemoryStorage(),otherStorage=createMemoryStorage(),runtime=init({storage,warn(){}}),other=init({storage:otherStorage,warn(){}});
  const code=legacySource().replace("id='legacy';","id='legacy';pluginSettings={setting:{label:'Setting',value:''}};");
  const live=await runtime.load('legacy',code),inspect=await runtime.load('legacy',code,'inspect:legacy');await other.load('legacy',code);
  await live.settingSet({storageKey:'setting',value:'installed'});await inspect.settingSet({storageKey:'setting',value:'candidate'});
  assert.equal((await live.settings()).values.setting,'installed');
  assert.equal((await inspect.settings()).values.setting,'candidate');
  assert.equal((await other.get('legacy').settings()).values.setting,'');
  await runtime.remove('inspect:legacy');await runtime.remove('legacy');await runtime.load('legacy',code);
  assert.equal((await runtime.get('legacy').settings()).values.setting,'installed');
});
test('private Nekori V2 storage expiry preserves absolute milliseconds and raw Date metadata',async()=>{
  const storage=createMemoryStorage(),runtime=init({storage,warn(){}});
  const code=legacySource(2).replace('async parseNovel(path){',`async parseNovel(path){
    storage.set('past','gone',Date.now()-1);storage.set('future',{nested:null},Date.now()+60000);
    const meta=storage.get('future',true);storage.set('expiryEvidence',{past:storage.get('past')??null,created:meta.created instanceof Date,expires:meta.expires instanceof Date,nested:meta.value.nested});`);
  await runtime.load('legacy',code);await runtime.get('legacy').details({path:'w'});
  assert.deepEqual(storage.module('legacy').storage.get('expiryEvidence'),{past:null,created:true,expires:true,nested:null});
});
test('legacy version routing rejects malformed and unsupported minApiVersion',async()=>{
  for(const value of ['0','1.5','4','"2"','null'])await assert.rejects(init({warn(){}}).load('legacy',legacySource(1).replace('minApiVersion=1',`minApiVersion=${value}`)),/API|version/i);
});
