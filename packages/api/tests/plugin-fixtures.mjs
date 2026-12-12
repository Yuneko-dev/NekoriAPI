import ts from 'typescript';

export const rawWork = '//books//opaque/?q=a#part';
export const rawChapter = 'chapter:01//raw#fragment';

// Compile author-facing TypeScript to the CommonJS artifact consumed by production load().
export function v3Source({ manifest = {}, methods = '', registration = '', browse = '' } = {}) {
  const base = {
    apiVersion: 3, id: 'fixture', name: 'Fixture', version: '3.0.0', lang: 'English',
    baseUrl: 'https://example.org', assets: { icon: 'icon.png' },
    hostPermissions: ['https://example.org/*'], ...manifest,
  };
  return ts.transpileModule(`
    import { definePlugin, NekoriEvents } from '@nekori/api/plugin';
    export default definePlugin({
      ...${JSON.stringify(base)},
      async renderHomepage(ctx) { return [{type:'popular'}]; },
      async search({ctx,query,page,filters}) {
        return {items:[{path:query,title:JSON.stringify({page,filters,baseUrl:ctx.baseUrl,settings:ctx.settings})}],hasNextPage:false};
      },
      async details({path}) { return {path,title:'Fixture',layout:'flat',chapters:[{path:${JSON.stringify(rawChapter)},title:'First'}]}; },
      async chapter({ctx,path,work}) { return {state:'ready',html:JSON.stringify({path,work,baseUrl:ctx.baseUrl,settings:ctx.settings})}; },
      ${methods}
    }, events => {
      events.handle(NekoriEvents.HomepageAction, async ({ctx,action,page,filters}) => {
        ${browse || `return {items:[{path:${JSON.stringify(rawWork)},title:JSON.stringify({action,page,filters})}],hasNextPage:false};`}
      });
      ${registration}
    });
  `, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

export function legacySource(apiVersion) {
  return `
    const {storage} = require('@libs/storage');
    const unknown = require('@fixture/optional');
    class Plugin {
      id='legacy'; version='1'; site='https://legacy.example/base';
      ${apiVersion ? `isNekoriPlugin=true; minApiVersion=${apiVersion};` : ''}
      get name(){ return 'Legacy '+this.id; }
      get filters(){ return {title:{type:'Text',value:'default'}}; }
      async popularNovels(page,options){
        storage.set('browse',{page,options,receiver:this.id,optional:typeof unknown});
        return [{path:'//raw/#legacy',name:this.name}];
      }
      async searchNovels(query,page){ return this.popularNovels(page,{query}); }
      async parseNovel(path){ return {path,name:this.name,chapters:[{path:'//c/#raw',name:'First'}]}; }
      async parseChapter(path){ storage.set('beforeError',path); if(path==='fail') throw new Error('expected failure');
        return ${apiVersion ? `{state:'ready',type:'novel',html:'<p>'+this.id+'</p>'}` : `'<p>'+this.id+'</p>'`}; }
      resolveUrl(path,isNovel){return this.site+'|'+path+'|'+isNovel;}
    }
    module.exports.default = new Plugin();
  `;
}
