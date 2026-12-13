import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import dayjs from 'dayjs';
import init from '../src/index.ts';
import { legacyReleaseTime } from '../src/adapters/legacy-release-time.ts';
import { isReleasedAt } from '../src/schema/dates.ts';

for(const value of ['2026-12-09','January 5, 2025','05 Jan 2025','2025-01-05T12:30:00+07:00','2025-01-05T12:30:00.123Z']) {
  test(`legacy date matches LNReader Day.js conversion: ${value}`,()=>{
    const result=legacyReleaseTime(value);
    assert.deepEqual(result,{releasedAt:dayjs(value).toISOString()});
    assert.equal(isReleasedAt(result.releasedAt),true);
  });
}
for(const value of ['3 days ago','2 seconds ago','2 Hours Ago','2 months ago','2 years ago','yesterday','just now','not a date']) {
  test(`unparseable legacy date remains text without an invented instant: ${value}`,()=>{
    assert.deepEqual(legacyReleaseTime(value),{releaseLabel:value});
  });
}
for(const value of [undefined,null,'','  ',false,0,{},[]]) {
  test(`missing or invalid date input never defaults to now: ${JSON.stringify(value)}`,()=>assert.deepEqual(legacyReleaseTime(value),{}));
}
test('legacy date-only interpretation follows the host timezone like LNReader',()=>{
  const script=`const dayjs=require('dayjs');process.stdout.write(dayjs('2026-12-09').toISOString());`;
  for(const [TZ,expected] of [['UTC','2026-12-09T00:00:00.000Z'],['Asia/Bangkok','2026-12-08T17:00:00.000Z']]) {
    const result=spawnSync(process.execPath,['-e',script],{cwd:process.cwd(),env:{...process.env,TZ},encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,expected);
  }
});
test('canonical legacy details and chapter pages validate dates without bypass and retain raw labels',async()=>{
  const runtime=init();
  await runtime.load('dates',`module.exports.default={id:'dates',name:'Dates',version:'1',site:'https://example.org',
    popularNovels(){return []},parseNovel(path){return {path,name:'Dates',totalPages:2,chapters:[
      {path:'iso',name:'ISO',releaseTime:'2025-01-05T12:30:00+07:00',page:'1'},
      {path:'relative',name:'Relative',releaseTime:'3 days ago',page:'1'},
      {path:'missing',name:'Missing'}]}},
    parsePage(path,page){return {chapters:[{path:'calendar',name:'Calendar',releaseTime:'2026-12-09'},{path:'raw',name:'Raw',releaseTime:'not a date'}]}},
    parseChapter(){return '<p>chapter</p>'}};`);
  const details=await runtime.call('plugin.details',{id:'dates',path:'//raw/#work'});
  assert.equal(details.chapters[0].releasedAt,'2025-01-05T05:30:00.000Z');
  assert.equal(details.chapters[1].releaseLabel,'3 days ago');
  assert.equal(details.chapters[1].compatibility,undefined);
  assert.equal(details.chapters[1].releasedAt,undefined);assert.equal(details.chapters[2].releasedAt,undefined);
  const page=await runtime.call('plugin.getChapterPage',{id:'dates',path:'//raw/#work',page:2});
  assert.equal(page.chapters[0].releasedAt,dayjs('2026-12-09').toISOString());
  assert.equal(page.chapters[1].releaseLabel,'not a date');
  assert.equal(page.chapters[1].compatibility,undefined);
});
