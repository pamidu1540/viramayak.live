// SPDX-License-Identifier: MPL-2.0
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
class Element {
  constructor(tag='div'){this.tag=tag;this.children=[];this.attributes={};this.style={setProperty(){}};this.classList={add(){},remove(){},toggle(){}};this.clientWidth=900;this.hidden=false;this.value='';}
  addEventListener(){} setAttribute(k,v){this.attributes[k]=String(v);} getAttribute(k){return this.attributes[k];} append(...nodes){this.children.push(...nodes);} replaceChildren(...nodes){this.children=nodes;} querySelector(){return new Element();} querySelectorAll(){return [];} focus(){}
}
const elements = new Map();
const document = {getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id);},createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t),createDocumentFragment:()=>new Element('fragment'),createTextNode:t=>({textContent:t})};
const labels=['POS Cash','POS Card','POS Complimentary','Online'];
const channels=()=>labels.map(label=>({label,sales:label==='POS Complimentary'?0:1000,paidTickets:label==='POS Complimentary'?0:1,complimentaryTickets:label==='POS Complimentary'?2:0,approvedOrders:1}));
const categories=['cat_std','cat_gen','cat_prem','cat_vip'];
function day(date){return {date,confirmedSales:3000,paidTickets:3,complimentaryTickets:2,approvedOrders:4,channels:channels(),categories:categories.map((id,i)=>({id,label:['Standard','General','Premium','VIP'][i],paidTickets:i===0?3:0,complimentaryTickets:i===0?2:0})),verifiers:[{name:'Sample verifier',paidTickets:1,complimentaryTickets:0,approvedOrders:1,sales:1000}],operators:[{name:'Sample operator',paidTickets:2,complimentaryTickets:2,approvedOrders:3,sales:2000}]};}
const fixture={schemaVersion:2,sample:true,complete:true,generatedAt:new Date().toISOString(),salesCutoffAt:new Date().toISOString(),inventoryObservedAt:new Date().toISOString(),timezone:'Asia/Colombo',reportDate:'2026-10-24',awaitingReview:2,todayPreviousSales:3000,inventory:{capacity:40,remainingSeats:30,categories:categories.map(id=>({id,capacity:10,remainingSeats:id==='cat_std'?0:10}))},days:[day('2026-10-23'),day('2026-10-24')],hourly:{}};
for(const date of ['2026-10-23','2026-10-24'])fixture.hourly[date]=[{label:'09:00',sales:3000,paidTickets:3,complimentaryTickets:2,approvedOrders:4,channels:channels()}];
let source=fs.readFileSync(path.join(__dirname,'public/app.js'),'utf8').replace(/\r\n/g, "\n");
source=source.replace('  load();\n})();','  globalThis.uiTest = { readSummary, render, getView, select: (p,d) => { period=p;exactDate=d; }, setData: data => { summary=readSummary(data);exactDate=data.reportDate; }, measure: value => { chartMeasure=value; } };\n})();');
const context={document,window:{addEventListener(){}},console,Intl,Date,Math,Map,Set,Number,String,Array,Error};vm.runInNewContext(source,context);
const ui=context.uiTest;assert.ok(ui);ui.setData(fixture);ui.render();
for(const date of ['2026-10-23','2026-10-24']){ui.select('date',date);ui.render();assert.equal(ui.getView().rangeStart,date);assert.equal(ui.getView().rangeEnd,date);assert.equal(ui.getView().paidTickets+ui.getView().complimentaryTickets,5);assert.equal(elements.get('channel-total-tickets').textContent,'5');}
function all(root){return [root,...(root.children||[]).flatMap(all)];}
ui.select('overall');ui.measure('tickets');ui.render();
let segments=all(elements.get('trend-chart')).filter(n=>n.attributes?.class==='trend-segment');assert.equal(new Set(segments.map(n=>n.attributes.fill)).size,4);
ui.measure('sales');ui.render();segments=all(elements.get('trend-chart')).filter(n=>n.attributes?.class==='trend-segment');assert.ok(!segments.some(n=>n.attributes.fill==='#9165c8'));
assert.doesNotMatch(elements.get('period-context').textContent,/SLST|snapshot|auto.?refresh/i);
const invalid=structuredClone(fixture);invalid.days[0].channels[2].sales=100;assert.throws(()=>ui.readSummary(invalid));
const fiveCategories=structuredClone(fixture);
fiveCategories.inventory.capacity+=54;fiveCategories.inventory.remainingSeats+=54;
fiveCategories.inventory.categories.push({id:'cat_pos_200',capacity:54,remainingSeats:54});
for(const view of fiveCategories.days)view.categories.push({id:'cat_pos_200',label:'STUDENT PASS 200',paidTickets:0,complimentaryTickets:0});
fiveCategories.days[1].categories[0].paidTickets -= 1;
fiveCategories.days[1].categories.at(-1).paidTickets = 1;
ui.setData(fiveCategories);ui.render();
assert.equal(ui.getView().categories.length,5);
assert.ok(all(elements.get('inventory-rows')).some(node=>node.textContent==='STUDENT PASS 200'));
const studentSales = () => all(elements.get('category-sales-rows')).find(
  row => row.tag === 'tr' && row.children[0].textContent === 'STUDENT PASS 200'
).children.map(cell => cell.textContent);
assert.deepEqual(studentSales(), ['STUDENT PASS 200', '1', '0', '16.7%']);
ui.select('date','2026-10-23');ui.render();
assert.deepEqual(studentSales(), ['STUDENT PASS 200', '0', '0', '0.0%']);
ui.select('date','2026-10-24');ui.render();
assert.deepEqual(studentSales(), ['STUDENT PASS 200', '1', '0', '33.3%']);
assert.equal(elements.get('category-sales-paid').textContent,'3');
assert.equal(elements.get('category-sales-complimentary').textContent,'2');
assert.equal(elements.get('category-sales-period').textContent,elements.get('period-context').textContent);
if(process.env.VIRAMAYAK_PREVIEW_DIR)fs.writeFileSync(path.join(process.env.VIRAMAYAK_PREVIEW_DIR,'summary.json'),JSON.stringify(fixture,null,2)+'\n');
console.log('Summary UI passed: exact dates, real channel counts, complimentary admissions without revenue, four colors and simplified wording.');
