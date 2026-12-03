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


const original=vm.runInContext('JSON.stringify(serializedRates())',ctx),baseline=ctx.recalc();
assert.strictEqual(ctx.removeRate('energy'),false);ctx.openRateEditor('energy');assert.strictEqual(byId('rateDeleteButton').hidden,true);assert.strictEqual(ctx.requestDeleteRate(),false);ctx.closeRateEditor();
ctx.openNewRate();assert.strictEqual(byId('rateEditorTitle').textContent,'Nuova voce');assert.strictEqual(ctx.saveRateEditor(),false);ctx.closeRateEditor();assert.strictEqual(vm.runInContext('JSON.stringify(serializedRates())',ctx),original);
ctx.openNewRate();byId('rateName').value='Canone offerta';ctx.setDraftType('fixed');byId('rateAmount').value='8,00';assert.strictEqual(ctx.saveRateEditor(),true);
const fixedId=vm.runInContext('customKeys[0]',ctx);assert(Math.abs(ctx.recalc()-baseline-17.6)<1e-8);assert.strictEqual(byId('rateFields').children.length,11);
ctx.openNewRate();byId('rateName').value='Servizio a consumo';byId('rateAmount').value='0,02';assert.strictEqual(ctx.saveRateEditor(),true);const full=ctx.recalc();assert(Math.abs(full-baseline-17.6-479*.02*1.1)<1e-8);
ctx.openRateEditor('dispatch');assert.strictEqual(ctx.requestDeleteRate(),true);assert.strictEqual(ctx.recalc(),full,'Confirmation must precede removal');assert.strictEqual(ctx.confirmDeleteRate(),true);assert.strictEqual(vm.runInContext('rateMeta.dispatch.enabled',ctx),false);
assert.strictEqual(JSON.parse(saved.get('costoluce_rates_v1'))._meta.dispatch.enabled,false);assert(Math.abs(ctx.recalc()-full+479*vm.runInContext('initial.dispatch',ctx)*1.1)<1e-8);assert(ctx.undoRateDeletion());assert(Math.abs(ctx.recalc()-full)<1e-8);
assert(ctx.removeRate(fixedId));assert(Math.abs(ctx.recalc()-full+17.6)<1e-8);assert.strictEqual(JSON.parse(saved.get('costoluce_rates_v1'))._custom.length,1);
const ctx2={...ctx,window:{location:{href:''}}};vm.createContext(ctx2);vm.runInContext(code,ctx2);assert.strictEqual(vm.runInContext('customKeys.length',ctx2),1,'Deleted rows must stay deleted after relaunch');assert(ctx2.undoRateDeletion(),'Undo must survive relaunch');assert(Math.abs(ctx2.recalc()-full)<1e-8);assert.strictEqual(ctx2.undoRateDeletion(),false);
assert(ctx2.removeRate('vat'));assert(Math.abs(ctx2.recalc()-full/1.1)<1e-8);assert.match(byId('costParts').textContent,/IVA non applicata/);assert(ctx2.undoRateDeletion());assert(Math.abs(ctx2.recalc()-full)<1e-8);
const before=vm.runInContext('JSON.stringify(serializedRates())',ctx2);ctx2.requestResetRates();assert.strictEqual(byId('rateResetConfirm').hidden,false);ctx2.cancelResetRates();assert.strictEqual(vm.runInContext('JSON.stringify(serializedRates())',ctx2),before);
ctx2.resetRates();assert.strictEqual(vm.runInContext('customKeys.length',ctx2),0);assert.strictEqual(byId('rateFields').children.length,10);assert(Math.abs(ctx2.recalc()-baseline)<1e-8);
ctx2.loadCustomRates([{id:'custom_ok',name:'<b>Testo</b>',type:'fixed',value:4},{id:'custom_ok',name:'Duplicato',type:'variable',value:9},{id:'custom_bad',name:'Negativo',type:'fixed',value:-1}]);assert.strictEqual(vm.runInContext('customKeys.length',ctx2),1);assert.strictEqual(vm.runInContext('rateMeta.custom_ok.name',ctx2),'<b>Testo</b>');
const invoiceCode=fs.readFileSync(__dirname+'/../app/src/main/assets/invoice-rate-ui.js','utf8');
vm.runInContext(fs.readFileSync(__dirname+'/../app/src/main/assets/offer.js','utf8'),ctx2);
let openedPanel='';
ctx2.openTariffPanel=kind=>{openedPanel=kind};
ctx2.closeTariffPanel=()=>{openedPanel='';ctx2.window.discardInvoiceTariffPreview()};
vm.runInContext(invoiceCode,ctx2);
const plan={provider:'enel',month:'2026-02',energy:.12,excise:.02,vat:10,resident:false,rows:[
  {name:'Commercializzazione',type:'fixed',value:4},
  {name:'Trasporto',type:'variable',value:.04},
  {name:'Rete',type:'fixed',value:3}
]};
ctx2.setRateFilter('fixed');
const ratesBeforePreview=saved.get('costoluce_rates_v1');
const costBeforePreview=ctx2.recalc();
assert.strictEqual(ctx2.window.previewInvoiceTariffs(plan),'');
assert.strictEqual(openedPanel,'invoice-preview');
assert.strictEqual(saved.get('costoluce_rates_v1'),ratesBeforePreview);
assert.strictEqual(ctx2.recalc(),costBeforePreview);
const comparison=byId('invoicePreviewRows').children;
const status=row=>row.lastChild.lastChild.textContent;
assert(comparison.some(row=>status(row)==='Nuova'));
assert(comparison.some(row=>status(row)==='Rimossa'));
assert(comparison.some(row=>status(row)==='Invariata'));
assert(comparison.some(row=>status(row)==='Aggiornata'));
ctx2.closeTariffPanel();
byId('applyInvoiceTariffs').handlers.click();
assert.strictEqual(saved.get('costoluce_rates_v1'),ratesBeforePreview);
ctx2.window.previewInvoiceTariffs(plan);
vm.runInContext('tariffs.energy=.13',ctx2);
byId('applyInvoiceTariffs').handlers.click();
assert.match(byId('invoicePreviewNotice').textContent,/Ricontrolla/);
assert.strictEqual(saved.get('costoluce_rates_v1'),ratesBeforePreview);
byId('applyInvoiceTariffs').handlers.click();
assert.match(byId('tariffPdfStatus').textContent,/6 voci salvate/);
assert.strictEqual(saved.get('costoluce_rate_filter_v2'),'all');
assert.strictEqual(JSON.parse(saved.get('costoluce_rates_v1'))._custom.length,3);
assert.strictEqual(byId('rateFields').children.filter(row=>!row.hidden).length,6);
assert.match(byId('invoiceRateSource').textContent,/febbraio 2026/i);
const invoiceTotal=ctx2.recalc();
assert(Math.abs(invoiceTotal-(479*(.12+.02+.04)+2*(4+3))*1.1)<1e-8);
ctx2.loadCustomRates([
  ...JSON.parse(saved.get('costoluce_rates_v1'))._custom,
  {id:'custom_pdf_power',name:'Quota misuratore',type:'fixed',value:5.88,power:true},
  {id:'custom_legacy_power',name:'Rete · qualità quota potenza',type:'fixed',value:.0497}
]);
ctx2.setRateFilter('summary');
assert.strictEqual(byId('rateSummary').hidden,false);
assert.strictEqual(byId('ratesMore').hidden,false);
assert.strictEqual(byId('ratesMore').textContent,'Vedi tutte le 8 voci');
assert.strictEqual(byId('rateFields').hidden,true);
assert.strictEqual(byId('rateSummaryVariable').textContent,'0,18');
assert.strictEqual(byId('rateSummaryFixed').textContent,'7,00');
assert.strictEqual(byId('rateSummaryPower').textContent,'5,9297');
assert.strictEqual(saved.get('costoluce_rate_filter_v2'),'summary');
ctx2.toggleRateRows();
assert.strictEqual(byId('rateSummary').hidden,true);
assert.strictEqual(byId('rateFields').hidden,false);
vm.runInContext('irenSelected=true; invoiceRateMonth=""',ctx2);
assert.match(ctx2.window.previewInvoiceTariffs(plan),/fornitura attiva/);
assert.strictEqual(ctx2.window.previewInvoiceTariffs({...plan,provider:'iren',energy:.14}),'');
byId('applyInvoiceTariffs').handlers.click();
assert.match(byId('tariffPdfStatus').textContent,/6 voci salvate/);
assert.strictEqual(JSON.parse(saved.get('costoluce_rates_iren_v1')).energy,.14);
assert.strictEqual(JSON.parse(saved.get('costoluce_rates_v1')).energy,.12);
assert.strictEqual(saved.get('costoluce_iren_prices_confirmed'),'1');
const reopened={...ctx,window:{location:{href:''}}};
vm.createContext(reopened);vm.runInContext(code,reopened);vm.runInContext(invoiceCode,reopened);
byId('kwh').value='479';
assert.strictEqual(reopened.recalc(),invoiceTotal,'Imported rates are used after relaunch');
assert.strictEqual(byId('rateFields').children.filter(row=>!row.hidden).length,6,
  'All invoice rows remain visible after reopening');
console.log('PASS: tariff editing, invoice import, row visibility, recalculation, persistence and provider separation');
