'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../app/src/main/assets/index.html','utf8');
const code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
new vm.Script(code);
assert.doesNotMatch(html,/id="widgetSave"/,
  'No separate Save widget button: configuration must be automatic');

function make(tag='div'){
  const x={tag,children:[],style:{},className:'',checked:false,value:'',textContent:'',href:'',_inner:'',handlers:{}};
  x.appendChild=c=>x.children.push(c);
  x.replaceChildren=(...children)=>{x.children=children};
  Object.defineProperty(x,'lastChild',{get(){return x.children.at(-1)}});
  x.addEventListener=(event,callback)=>x.handlers[event]=callback;
  x.setAttribute=()=>{};
  x.classList={toggle:()=>true};
  Object.defineProperty(x,'innerHTML',{get(){return this._inner},set(v){this._inner=v;this.children=v.includes('labeltext')?[make(),make()]:[]}});
  return x;
}
const saved=new Map();
const nodes={};const byId=id=>nodes[id]||(nodes[id]=make());
byId('kwh').value='479';byId('resident').checked=true;
const timers=new Map();let timerId=0;
const mockWindow={location:{href:''}};
const ctx={
  document:{getElementById:byId,createElement:make},
  location:{hash:''},window:mockWindow,
  localStorage:{getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value),removeItem:key=>saved.delete(key)},
  Number,Math,Intl,Date,Object,String,JSON,isFinite,encodeURIComponent,console,
  setTimeout:(fn)=>{const id=++timerId;timers.set(id,fn);return id},
  clearTimeout:(id)=>timers.delete(id)
};
const flush=()=>{
  for(let i=0;i<20&&timers.size;i++){
    const queued=[...timers.values()];timers.clear();
    for(const callback of queued)callback();
  }
  assert.strictEqual(timers.size,0,'No infinite autosync loop');
};
vm.createContext(ctx);vm.runInContext(code,ctx);



vm.runInContext(fs.readFileSync(__dirname+'/../app/src/main/assets/offer.js','utf8'),ctx);ctx.setChartMode('bill');const before=ctx.recalc();
assert.equal(byId('historyCostScope').hidden,false);assert.equal(byId('billPricingNotice').hidden,false);assert(ctx.completeBillOffer());assert.equal(byId('billPricingNotice').hidden,true);assert(Math.abs(ctx.recalc()-before-43.87229)<1e-7,'Both fixed offer charges and VAT contribute to the total');
assert(ctx.completeBillOffer());assert.equal(vm.runInContext('customKeys.length',ctx),5,'Completing a bill cannot duplicate fixed costs');
assert.equal(vm.runInContext('customKeys.length',ctx),5);
assert.equal(JSON.parse(saved.get('costoluce_rates_v1'))._custom.filter(r=>r.type==='fixed').length,5,'All fixed charges saved for the native widget');
// The screenshot reported only variable charges: all missing fixed charges must enter each month.
vm.runInContext("tariffs.dispatch=.025043;tariffs.balancing=.001042598;tariffs.asos=.031515;historyRows=[{year:2026,month:8,kwh:177.9,available:true},{year:2026,month:9,kwh:160.2,available:true}]",ctx);
const bill=ctx.billingHistory(new Date(2026,8,13)).find(r=>r.month===8&&r.year===2026);
assert.equal(bill.value,127.56);assert(Math.abs(bill.fixed-43.87229)<1e-7);assert(Math.abs(bill.variable+bill.fixed-127.56194328218)<1e-7);
ctx.renderBillBreakdown([bill]);assert.match(byId('billBreakdown').children[1].textContent,/variabile.*fisso/);
// Existing ARERA prices and renamed stable IDs must survive a completion.
vm.runInContext("tariffs.custom_arera_rete_potenza=8;rateMeta.custom_arera_rete_potenza.name='Potenza personale'",ctx);
assert(ctx.completeBillOffer());assert.equal(vm.runInContext('tariffs.custom_arera_rete_potenza',ctx),8);assert.equal(vm.runInContext('customKeys.length',ctx),5);
ctx.removeRate('custom_arera_rete_fissa');assert.equal(byId('billPricingNotice').hidden,false,'Missing network fees are flagged too');assert(ctx.completeBillOffer());
assert.equal(vm.runInContext('customKeys.length',ctx),5);
// A conflict must block all insertions, including the three network rows.
ctx.resetRates();ctx.openNewRate();byId('rateName').value='Rete quota potenza';byId('rateAmount').value='0.02';assert(ctx.saveRateEditor());
const conflictState=vm.runInContext('JSON.stringify(serializedRates())',ctx);assert.equal(ctx.completeBillOffer(),false);assert.equal(vm.runInContext('JSON.stringify(serializedRates())',ctx),conflictState);
const provider=fs.readFileSync(__dirname+'/../app/src/main/java/com/costoluce/importatore/CostoLuceWidgetProvider.java','utf8');
assert(provider.includes('R.id.widget_unit_bill'));assert(provider.includes('saveChartMode(context,mode)'));assert(provider.includes('BillHistory.rows(archive(context)'));assert(provider.includes('PendingIntent.getBroadcast(context,2100+i,unit'));
const xml=fs.readFileSync(__dirname+'/../app/src/main/res/layout/costoluce_widget.xml','utf8');assert(xml.includes('widget_unit_bill'));assert(xml.includes('canone TV escluso'));
console.log('PASS: complete electricity scope, fixed fees including VAT, duplicate-safe shortcut and native bill broadcast wiring');

const activity=fs.readFileSync(__dirname+'/../app/src/main/java/com/costoluce/importatore/MainActivity.java','utf8');
const job=fs.readFileSync(__dirname+'/../app/src/main/java/com/costoluce/importatore/WidgetUpdateJobService.java','utf8');
for(const source of [activity,job]){assert(source.includes('InvoiceDocuments.read(this,pdf)'));assert(source.includes('InvoiceStore.accept(this,result.invoiceOutcome)'));assert(source.includes('InvoiceStore.forPod(this,credentials.pod)'));}
assert(!html.includes('Download automatico delle fatture non ancora disponibile'));
assert(!html.includes('href="costoluce://invoice-import"'),'No manual PDF upload in the user flow');

const allocationCases=JSON.parse(fs.readFileSync(__dirname+'/../app/src/test/resources/invoice-allocation.json','utf8'));
for(const test of allocationCases){
 const invoice={from:test.from,to:test.to,electricityCents:test.total};if(test.fixed!==undefined)invoice.fixedGrossCents=test.fixed;
 const first=new Date(test.from+'T12:00:00'),archive=test.usage.map((kwh,i)=>{const d=new Date(first.getFullYear(),first.getMonth()+i,1);return {year:d.getFullYear(),month:d.getMonth()+1,kwh,available:kwh!==null,partial:Boolean(test.partial&&i===1)}});
 const rows=ctx.splitInvoiceMonths(invoice,archive);assert.deepEqual(Array.from(rows,r=>r.allocatedCents),test.expected,test.name);if(rows.length)assert.equal(rows.reduce((s,r)=>s+r.allocatedCents,0),test.total);
}
console.log('PASS: monthly invoice attribution, fixed shares, exact cents, missing/partial/zero data, quarters and year boundaries');

vm.runInContext(`
  setMonths(1,12); irenSelected=true; irenPriceReady=true;
  historyRows=[
    {year:2026,month:9,kwh:143,available:true,partial:false},
    {year:2026,month:10,kwh:172,available:true,partial:false},
    {year:2026,month:11,kwh:278,available:true,partial:false},
    {year:2026,month:8,kwh:17,available:true,partial:true,dailyOnly:true}
  ];
  issuedInvoices=[];
`,ctx);
const irenToday=new Date(2026,11,2,12);
const irenMonths=()=>ctx.monthlyEuroHistory(irenToday);
for(const [month,kwh] of [[9,143],[10,172],[11,278]]){
    const row=irenMonths().find(row=>row.month===month&&row.year===2026);
    assert.equal(row.status,'historical-estimate');
    assert.equal(row.value,ctx.monthlyCost(kwh));
}
assert.equal(irenMonths().find(row=>row.month===8&&row.year===2026).available,false);
assert.equal(irenMonths().find(row=>row.month===12&&row.year===2026).available,false);
vm.runInContext("irenPriceReady=false;issuedInvoices=[{from:'2026-09-01',to:'2026-09-30',electricityCents:4567}]",ctx);
assert.equal(irenMonths().find(row=>row.month===9&&row.year===2026).value,45.67);
assert.equal(irenMonths().find(row=>row.month===10&&row.year===2026).available,false);
vm.runInContext('irenPriceReady=true',ctx);
assert.equal(irenMonths().find(row=>row.month===9&&row.year===2026).status,'issued');
console.log('PASS: IREN historical cost estimates, confirmed tariffs and invoice precedence');

for (const name of ['projection.js','projection-ui.js','iren-history.js']) {
  vm.runInContext(fs.readFileSync(__dirname+'/../app/src/main/assets/'+name,'utf8'),ctx);
}
ctx.document.querySelector=()=>make();
vm.runInContext(`
  historyRows=[
    {year:2026,month:12,kwh:0,available:true,partial:true,source:'iren',dailyOnly:true,
      daily:[{day:2,kwh:0,source:'iren',published:true,complete:false}]},
    {year:2026,month:11,kwh:63,available:true,partial:true,source:'iren',
      daily:Array.from({length:7},(_,i)=>({day:23+i,kwh:9,source:'iren',published:true,complete:false}))}
  ];
  irenArchive=[{year:2026,month:11,label:'5 nov',value:131.13,available:true,status:'issued-date'}];
  issuedInvoices=[];
  byId('kwh').value='0';
  lastCalculatedCost=10;
  irenPriceReady=false;
`,ctx);
const widgetIren=()=>mockWindow.buildIrenWidgetState(irenToday);
assert.equal(widgetIren().kwh,0,'A real zero stays visible even when the tariffs are unconfirmed');
assert.equal(widgetIren().cost,null);
assert.equal(widgetIren().projectedKwh,279);
assert.equal(widgetIren().projectedCost,null);
assert.equal(widgetIren().billRows[0].irenValue,131.13);
assert.equal(widgetIren().billRows[0].status,'issued');
assert.equal(widgetIren().kwhRows.find(row=>row.month===11).irenValue,63);
vm.runInContext('irenPriceReady=true;scheduleWidgetSync()',ctx);
assert.equal(widgetIren().cost,10);
assert.ok(Number.isFinite(widgetIren().projectedCost));
flush();
assert.match(mockWindow.location.href,/^costoluce:\/\/widget-iren\?data=/);
console.log('PASS: widget IREN publishes its own kWh, forecasts and paid amounts, independently of Enel');

vm.runInContext(fs.readFileSync(__dirname+'/../app/src/main/assets/invoice-rate-ui.js','utf8'),ctx);
ctx.openTariffPanel=()=>{};
ctx.closeTariffPanel=()=>mockWindow.discardInvoiceTariffPreview();
const pdfPlan={provider:'iren',month:'2026-12',resident:false,energy:.12,excise:.02,vat:10,
  rows:[{name:'Commercializzazione',type:'fixed',value:4}]};
assert.equal(mockWindow.previewInvoiceTariffs(pdfPlan),'');
byId('applyInvoiceTariffs').handlers.click();
assert.match(byId('tariffPdfStatus').textContent,/Tariffe aggiornate/);
assert.ok(Math.abs(ctx.calculateCosts(200,2,200,2).total-39.6)<.00001);
assert.equal(JSON.parse(saved.get('costoluce_rates_iren_v1'))._custom.length,1);
mockWindow.previewInvoiceTariffs(pdfPlan);
byId('applyInvoiceTariffs').handlers.click();
assert.equal(JSON.parse(saved.get('costoluce_rates_iren_v1'))._custom.length,1);
assert.match(mockWindow.previewInvoiceTariffs({...pdfPlan,month:'2026-11'}),/più recente/);
byId('restoreInvoiceRates').handlers.click();
assert.equal(JSON.parse(saved.get('costoluce_rates_iren_v1'))._invoiceMonth,'');
console.log('PASS: invoice rates reach the calculator, repeated imports are idempotent and prior rates can be restored');
