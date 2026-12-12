import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { normalizeLegacyHtml } from '../src/adapters/legacy-html.ts';

// Chapter cases transferred from JsSourceEntityTest; description/filename cases remain native.
const cases = [
  ['double lt/gt','<p>defeats &amp;lt;D&amp;gt; rank villain</p>','<p>defeats &lt;D&gt; rank villain</p>'],
  ['double nbsp','<p>Hello&amp;nbsp;World</p>','<p>Hello&nbsp;World</p>'],
  ['double mdash/rsquo','<p>he&amp;rsquo;s a hero&amp;mdash;confirmed</p>','<p>he&rsquo;s a hero&mdash;confirmed</p>'],
  ['double decimal','<p>star&amp;#9733;bullet</p>','<p>star&#9733;bullet</p>'],
  ['double hexadecimal','<p>star&amp;#x2605;bullet</p>','<p>star&#x2605;bullet</p>'],
  ['single HTML entities','<p>defeats &lt;D&gt; rank villain</p>','<p>defeats &lt;D&gt; rank villain</p>'],
  ['literal HTML amp','<p>Tom &amp; Jerry</p>','<p>Tom &amp; Jerry</p>'],
  ['HTML without entities','<p>No entities here</p>','<p>No entities here</p>'],
  ['plain rank marker','Amanda defeats &lt;D&gt; rank villain','Amanda defeats <D> rank villain'],
  ['plain named entities','he&rsquo;s a hero&mdash;well&nbsp;known','he’s a hero—well\u00a0known'],
  ['plain unchanged','Amanda defeats D rank villain','Amanda defeats D rank villain'],
  ['HTML rank marker','<p>Amanda defeats &amp;lt;D&amp;gt; rank villain</p>','<p>Amanda defeats &lt;D&gt; rank villain</p>'],
  ['HTML correct rank entities','<p>Amanda defeats &lt;D&gt; rank villain</p>','<p>Amanda defeats &lt;D&gt; rank villain</p>'],
  ['HTML literal amp unchanged','<p>Tom &amp; Jerry</p>','<p>Tom &amp; Jerry</p>'],
  ['nested HTML nbsp','<div><p>Chapter&amp;nbsp;1</p></div>','<div><p>Chapter&nbsp;1</p></div>'],
  ['inline double rank','<strong>Amanda defeats &amp;lt;D&amp;gt;</strong>','<strong>Amanda defeats &lt;D&gt;</strong>'],
  ['inline correct rank','<em>Amanda defeats &lt;D&gt; rank villain</em>','<em>Amanda defeats &lt;D&gt; rank villain</em>'],
];
for(const [name,input,expected] of cases) test(`LNReader HTML normalization: ${name}`,()=>assert.equal(normalizeLegacyHtml(input),expected));
for(const tag of ['p','div','br','span','h1','h2','h3','h4','h5','h6','ul','ol','li','a','img','table','blockquote','strong','em','b','i','code']) {
  test(`known HTML tag ${tag} preserves correctly escaped entities`,()=>assert.equal(normalizeLegacyHtml(`<${tag}>A &lt;D&gt;</${tag}>`),`<${tag}>A &lt;D&gt;</${tag}>`));
}
test('unknown rank tags remain plain text and known inline tags select HTML',()=>{
  assert.equal(normalizeLegacyHtml('Amanda <D> &amp; B'),'Amanda <D> & B');
  assert.equal(normalizeLegacyHtml('<strong>Amanda</strong> <D> &amp; B'),'<strong>Amanda</strong> <D> &amp; B');
});
for(const structured of [false,true]) test(`chapter adaptation normalizes only LNReader HTML (structured=${structured})`,async()=>{
  const runtime=init();
  await runtime.load('html',`module.exports.default={id:'html',name:'HTML',version:'1',site:'https://example.org',${structured?'isNekoriPlugin:true,minApiVersion:2,':''}
    popularNovels(){return []},parseNovel(path){return {path,name:'HTML',chapters:[]}},
    parseChapter(){return ${structured?"{state:'ready',type:'novel',html:'<p>A &amp;lt;D&amp;gt;</p>'}":"'<p>A &amp;lt;D&amp;gt;</p>'"}}};`);
  const chapter=await runtime.call('plugin.chapter',{id:'html',path:'c',work:'w'});
  assert.equal(chapter.html,structured?'<p>A &amp;lt;D&amp;gt;</p>':'<p>A &lt;D&gt;</p>');
});
