// SPDX-License-Identifier: MPL-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=ts.createSourceFile('tickets.ts',fs.readFileSync(new URL('../src/scripts/tickets.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
const declaration=source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='setCheckoutView');
const code=ts.transpileModule(declaration.getText(source),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function setup(storageAvailable=true){
 const classes={};const element=name=>({classList:{toggle(_,hidden){classes[name]=hidden;}}});
 const saved=new Map();let href='https://viramayak.live/tickets/?category=cat_std';
 const context={URL,checkoutReviewOpen:false,ticketCount:()=>2,heroSection:element('hero'),categoriesSection:element('categories'),checkoutSection:element('checkout'),cartFloatingBar:element('cart'),sessionStorage:{setItem(k,v){if(!storageAvailable)throw Error('Blocked');saved.set(k,v);},removeItem(k){if(!storageAvailable)throw Error('Blocked');saved.delete(k);}},window:{location:{get href(){return href;}},history:{state:null,replaceState(_,__,path){href=new URL(path,href).href;}}}};
 vm.createContext(context);vm.runInContext(code,context);return {context,classes,saved,url:()=>new URL(href)};
}
test('checkout step survives refresh through URL and session, selection removes stale resume state',()=>{
 const {context,classes,saved,url}=setup();context.setCheckoutView(true);
 assert.equal(context.checkoutReviewOpen,true);assert.equal(url().searchParams.get('checkout'),'true');assert.equal(saved.get('viramayak_resume_checkout'),'true');assert.equal(classes.cart,true);assert.equal(classes.checkout,false);
 context.setCheckoutView(false);assert.equal(context.checkoutReviewOpen,false);assert.equal(url().searchParams.has('checkout'),false);assert.equal(url().searchParams.get('category'),'cat_std');assert.equal(saved.size,0);assert.equal(classes.cart,false);assert.equal(classes.checkout,true);
});
test('checkout URL restoration still works when session storage is blocked',()=>{
 const {context,url}=setup(false);assert.doesNotThrow(()=>context.setCheckoutView(true));assert.equal(url().searchParams.get('checkout'),'true');assert.doesNotThrow(()=>context.setCheckoutView(false));assert.equal(url().searchParams.has('checkout'),false);
});
