// SPDX-License-Identifier: MPL-2.0
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const path=require('node:path');
const root=path.join(__dirname,'../src');
function fn(file,name){const source=ts.createSourceFile(file,fs.readFileSync(path.join(root,file),'utf8'),ts.ScriptTarget.Latest,true);let found;function visit(n){if(ts.isFunctionDeclaration(n)&&n.name?.text===name)found=n.getText(source);ts.forEachChild(n,visit);}visit(source);assert.ok(found,name);return found;}
async function main(){
 let resolveDelivery,noticeFilter,reported;
 const delivery=new Promise(r=>resolveDelivery=r);
 const sdk={configure(){},beforeNotify(f){noticeFilter=f;},notify(){throw Error('Must await notifyAsync');},notifyAsync(error,options){reported=options;return delivery;}};
 const module={exports:{}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'lib/honeybadger.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:()=>({__esModule:true,default:sdk}),console,URL,fetch,AbortSignal});
 let pending,finished=false;
 module.exports.reportErrorToHoneybadger(Error('Fixture'), 'test-only', {waitUntil(p){pending=p;p.then(()=>finished=true);}}, {action:'test'});
 await Promise.resolve(); assert.equal(finished,false);assert.ok(reported);
 resolveDelivery();await pending;assert.equal(finished,true);
 const notice={context:{authorization:'test-only',nested:{pin:'123456',action:'safe'}}};noticeFilter(notice);assert.equal(notice.context.authorization,'[REDACTED]');assert.equal(notice.context.nested.pin,'[REDACTED]');
 let release,calls=0;const requests=new Promise(r=>release=r);const notices=[];
 const context={categoryLoadActive:false,activityLoadActive:false,categoriesReady:false,categoriesData:{},navigator:{onLine:true},readTransportFailures:new Set(),availabilityError:'Availability unavailable',counterReadDeadlineMs:8000,scheduleCounterReadRetry(){},posErrorText:{innerText:''},posFormError:{classList:{contains:()=>true}},posFetch:async()=>{calls++;await requests;return Response.json({categories:[{id:'cat_std',available_seats:7}]});},window:{Honeybadger:{notify:(...a)=>notices.push(a)}},showError(){},updateCartSummary(){},Response};
 vm.createContext(context);vm.runInContext(fn('pos-client.js','reportReadFailure')+'\n'+fn('pos-client.js','loadCategories')+';this.load=loadCategories;',context);
 const first=context.load();await context.load();assert.equal(calls,1,'overlapping availability polls are skipped');release();await first;assert.equal(context.categoriesReady,true);assert.equal(context.categoryLoadActive,false);
 context.posFetch=async()=>{throw Error('Network fixture');};await context.load();assert.equal(context.categoriesReady,false);assert.equal(context.categoryLoadActive,false);assert.equal(notices.length,1);
 const staff={window:{location:{origin:'https://fixture.invalid'},fetch:async()=>new Response('',{status:503}),setTimeout,clearTimeout,Honeybadger:{notify:(e,o)=>notices.push(o)}},AbortController,URL};vm.createContext(staff);vm.runInContext(fn('cockpit-client.js','cockpitFetch')+';this.load=cockpitFetch;',staff);await staff.load('/api/admin/orders/pending?secret=redact');assert.equal(notices.at(-1).context.path,'/api/admin/orders/pending');assert.equal(notices.at(-1).context.status,503);
 console.log('Service monitoring checks passed: awaited error delivery, redaction, polling overlap, failure recovery and 5xx reporting.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
