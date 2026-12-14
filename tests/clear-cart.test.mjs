// SPDX-License-Identifier: MPL-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const text=fs.readFileSync(new URL('../src/scripts/tickets.ts',import.meta.url),'utf8');
const source=ts.createSourceFile('tickets.ts',text,ts.ScriptTarget.Latest,true);
const declaration=source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='clearTicketCart');
const code=ts.transpileModule(declaration.getText(source),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
test('Clear cart resets all categories, totals, saved checkout and timer',()=>{
 const cart={cat_std:{quantity:2},cat_vip:{quantity:1}};const removed=[],toasts=[];let updated=0;
 const context={cart,isSubmittingBooking:false,checkoutDraftLogger:{flush(){},clear(){}},checkoutDeadline:123,checkoutTimer:42,checkoutWindowKey:'window',activeCategoryFilter:'cat_vip',ticketCount:()=>Object.values(cart).reduce((sum,item)=>sum+item.quantity,0),resetActiveOrderSession(){},savePendingCartToStorage(){},setCheckoutView(open){assert.equal(open,false);},updateTicketDisplays(){updated++;},showToast:(...args)=>toasts.push(args),window:{clearInterval:id=>assert.equal(id,42)},sessionStorage:{removeItem:key=>removed.push(key)}};
 vm.createContext(context);vm.runInContext(code,context);context.clearTicketCart();
 assert.equal(Object.keys(cart).length,0);assert.equal(context.checkoutDeadline,0);assert.equal(context.activeCategoryFilter,null);assert.deepEqual(removed,['window']);assert.equal(updated,1);assert.equal(toasts[0][0],'Cart cleared');
});
test('Clear cart cannot interrupt a receipt submission',()=>{
 const context={isSubmittingBooking:true,checkoutDraftLogger:{flush(){},clear(){}}};vm.createContext(context);vm.runInContext(code,context);assert.doesNotThrow(()=>context.clearTicketCart());
});
