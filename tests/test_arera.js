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



for(const name of ['arera','offer'])vm.runInContext(fs.readFileSync(__dirname+'/../app/src/main/assets/'+name+'.js','utf8'),ctx);
const sample={dispatch:.014642,transport:.0119,equalization:.00283,asos:.031515,arim:.001638,networkAnnual:23.04,powerAnnual:23.52,qualityPowerAnnual:.1988,oneriAnnual:0};
const before=vm.runInContext('JSON.stringify(serializedRates())',ctx),oldDispatch=vm.runInContext('tariffs.dispatch',ctx);
const data={months:{'2026-08':{resident:sample,nonresident:{...sample,oneriAnnual:95.0916}}},checkedAt:1794528000000,error:''};
ctx.window.onAreraCatalog(data);assert.equal(vm.runInContext('JSON.stringify(serializedRates())',ctx),before,'Checking must never write rates');
byId('areraMonth').value='2026-08';byId('areraResident').value='resident';byId('areraPower').value='3';
vm.runInContext('rateMeta.asos.name="Oneri rinnovabili"',ctx);
ctx.previewArera();assert.equal(byId('areraPreview').hidden,false);assert.equal(ctx.applyArera(),true);
assert.equal(vm.runInContext('tariffs.dispatch',ctx),oldDispatch,'Dispacciamento must be selected explicitly');
assert.equal(vm.runInContext('rateMeta.asos.name',ctx),'Oneri rinnovabili');
assert(Math.abs(vm.runInContext('tariffs.custom_arera_rete_potenza',ctx)-5.88)<1e-9);
assert.equal(vm.runInContext('customKeys.length',ctx),3);ctx.previewArera();ctx.applyArera();assert.equal(vm.runInContext('customKeys.length',ctx),3,'Repeated imports must not duplicate fixed rows');
ctx.openRateEditor('asos');byId('rateAmount').value='0.04';assert(ctx.saveRateEditor());ctx.window.onAreraCatalog(data);
assert.equal(vm.runInContext('tariffs.asos',ctx),.04,'A later automatic check must preserve pencil edits');
ctx.previewArera();byId('areraPower').value='4.5';assert.equal(ctx.applyArera(),false,'Changed settings require a new preview');
assert(Math.abs(vm.runInContext('tariffs.custom_arera_rete_potenza',ctx)-5.88)<1e-9);
assert.equal(ctx.applyArera(),true);assert(Math.abs(vm.runInContext('tariffs.custom_arera_rete_potenza',ctx)-8.82)<1e-9);
byId('areraResident').value='nonresident';ctx.previewArera();ctx.applyArera();assert.equal(vm.runInContext('customKeys.length',ctx),4);
assert(Math.abs(vm.runInContext('tariffs.custom_arera_oneri_fissi',ctx)-95.0916/12)<1e-9);
byId('areraResident').value='resident';ctx.previewArera();ctx.applyArera();assert.equal(vm.runInContext('tariffs.custom_arera_oneri_fissi',ctx),0,'Changing to resident must clear the previously imported nonresident charge');
byId('areraMonth').value='2026-12';const stored=vm.runInContext('JSON.stringify(serializedRates())',ctx);ctx.previewArera();assert.equal(ctx.applyArera(),false);assert.equal(vm.runInContext('JSON.stringify(serializedRates())',ctx),stored);
byId('areraMonth').value='2026-08';byId('areraPower').value='NaN';ctx.previewArera();assert.equal(ctx.applyArera(),false);
const protectedRates=vm.runInContext('JSON.stringify(serializedRates())',ctx);ctx.window.onAreraCatalog({...data,error:'Offline'});assert.equal(vm.runInContext('JSON.stringify(serializedRates())',ctx),protectedRates);
// The single update button must wait for a network result and leave tariffs untouched.
vm.runInContext('tariffs.asos=.04',ctx);
const comparisonRates=vm.runInContext('JSON.stringify(serializedRates())',ctx);
const monthKey=date=>date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
const now=new Date(), latest=monthKey(now), older=monthKey(new Date(now.getFullYear(),now.getMonth()-1,1));
const catalogue={months:{[older]:data.months['2026-08'],[latest]:data.months['2026-08']},checkedAt:Date.now()};
byId('areraPower').value='4.5';
ctx.checkAreraCatalog();
assert.equal(mockWindow.location.href,'costoluce://arera-check');
ctx.window.onAreraCatalog(catalogue);
assert.equal(byId('areraPreviewButton').disabled,true);
ctx.window.onAreraCatalog(catalogue,true);
assert.equal(byId('areraMonth').value,latest);
assert.equal(byId('areraPreview').hidden,false);
const rows=byId('areraPreviewRows').children;
const asos=rows.find(row=>row.children[0].textContent==='Oneri rinnovabili');
assert.equal(asos.children[1].className,'arera-value-different');
assert.equal(asos.children[1].children[0].textContent,'0,031515');
assert.equal(asos.children[2].children[0].textContent,'0,04');
assert(rows.some(row=>row.children[1].className==='arera-value-same'));
assert.equal(vm.runInContext('JSON.stringify(serializedRates())',ctx),comparisonRates);
byId('areraMonth').value=older;
byId('areraMonth').handlers.change();
ctx.checkAreraCatalog();
ctx.window.onAreraCatalog(catalogue,true);
assert.equal(byId('areraMonth').value,older);
ctx.checkAreraCatalog();
ctx.window.onAreraCatalog({...catalogue,error:'Offline'},true);
assert.equal(byId('areraPreview').hidden,true);
assert.equal(byId('areraPreviewButton').disabled,false);
assert.equal(byId('areraMessage').textContent,'Offline');
ctx.resetRates();ctx.window.onAreraCatalog(data);
byId('areraMonth').value='2026-08';byId('areraResident').value='resident';byId('areraPower').value='3';
vm.runInContext(`
  for(const key of ['transport','equalization','asos','arim'])rateMeta[key].enabled=false;
  loadCustomRates([
    {id:'custom_pdf_1',name:'Rete · Quota consumi',type:'variable',value:.0119},
    {id:'custom_pdf_2',name:'Perequazione · Quota consumi',type:'variable',value:.00283},
    {id:'custom_pdf_3',name:'ASOS · Quota consumi',type:'variable',value:.031515},
    {id:'custom_pdf_4',name:'ARIM · Quota consumi',type:'variable',value:.001638},
    {id:'custom_pdf_5',name:'Rete · Quota fissa',type:'fixed',value:1.92},
    {id:'custom_pdf_6',name:'Rete · Quota potenza',type:'fixed',value:5.88},
    {id:'custom_pdf_7',name:'Perequazione · Quota potenza',type:'fixed',value:.049701}
  ]);
  save();
`,ctx);
ctx.previewArera();
const quality=byId('areraPreviewRows').children.find(row=>row.children[0].textContent==='Perequazione · Quota potenza');
assert.match(quality.children[0].children[0].textContent,/Equivalente ARERA: Rete · qualità quota potenza/);
assert.equal(quality.children[2].children[0].textContent,'0,049701');
assert.equal(quality.children[1].className,'arera-value-different');
assert.equal(ctx.applyArera(),true);
const imported=JSON.parse(saved.get('costoluce_rates_v1'));
assert.equal(imported._custom.length,7);
assert.equal(imported._meta.transport.enabled,false);
assert.equal(imported._custom[6].name,'Perequazione · Quota potenza');
assert.equal(imported._custom[6].areraCode,'custom_arera_qualita_potenza');
assert.equal(imported._custom[6].value,.0497);
ctx.openRateEditor('custom_pdf_7');byId('rateName').value='Quota personale';assert(ctx.saveRateEditor());
vm.runInContext('loadCustomRates(JSON.parse(localStorage.getItem("costoluce_rates_v1"))._custom)',ctx);
ctx.previewArera();assert.equal(ctx.applyArera(),true);
assert.equal(vm.runInContext('customKeys.length',ctx),7,'Renamed equivalents keep their identity after reload');
ctx.openNewRate();byId('rateName').value='Perequazione · Quota potenza';ctx.setDraftType('fixed');
byId('rateAmount').value='0.0497';assert(ctx.saveRateEditor());
const ambiguous=vm.runInContext('JSON.stringify(serializedRates())',ctx);
ctx.previewArera();
const choices=()=>byId('areraPreviewRows').children.map(row=>row.children[0].children.at(-1).children[0]);
const choose=(input,checked)=>{input.checked=checked;input.handlers.change();};
const ambiguousRow=byId('areraPreviewRows').children.find(row=>row.children[1].className==='arera-value-conflict');
assert.equal(ambiguousRow.children[0].children.at(-1).children[0].disabled,true);
assert.equal(byId('areraApplyButton').disabled,false,'A conflict must not block other rows');
for(const input of choices().filter(input=>input.checked))choose(input,false);
assert.equal(byId('areraApplyButton').disabled,true);
assert.equal(ctx.applyArera(),false);
assert.equal(vm.runInContext('JSON.stringify(serializedRates())',ctx),ambiguous);
vm.runInContext('rateMeta.dispatch.name="CDispD (Dispacciamento)"',ctx);
ctx.previewArera();
for(const input of choices().filter(input=>input.checked))choose(input,false);
const dispatchRow=byId('areraPreviewRows').children[0];
assert.equal(dispatchRow.children[0].textContent,'CDispD (Dispacciamento)');
const dispatchChoice=choices()[0];
assert.equal(dispatchChoice.checked,false);
choose(dispatchChoice,true);
assert.equal(ctx.applyArera(),true);
assert.equal(vm.runInContext('tariffs.dispatch',ctx),.014642);
assert.equal(vm.runInContext('rateMeta.dispatch.name',ctx),'CDispD (Dispacciamento)');
assert.deepEqual(Object.keys(JSON.parse(saved.get('costoluce_arera_import_v1')).values),['dispatch']);
const quarters={'2026-Q3':{base:.010501,capacity:.013492,rate:.025043},'2026-Q4':{base:.009888,capacity:.006193,rate:.017070}};
ctx.window.onAreraCatalog({...data,quarters});
byId('areraMonth').value='2026-08';
ctx.previewArera();
assert.equal(choices()[0].checked,false);
assert.equal(vm.runInContext('tariffs.dispatch',ctx),.014642);
for(const input of choices().filter(input=>input.checked))choose(input,false);
choose(choices()[0],true);
assert.equal(ctx.applyArera(),true);
assert.equal(vm.runInContext('tariffs.dispatch',ctx),.025043);
vm.runInContext('{const copy=JSON.parse(JSON.stringify(serializedRates()));loadRateMeta(copy._meta);loadCustomRates(copy._custom)}',ctx);
const split=vm.runInContext("calculateCosts(300,2,0,2,[{year:2026,month:9,kwh:100},{year:2026,month:10,kwh:200}]).items.find(r=>r[0]==='CDispD (Dispacciamento)')[1]",ctx);
assert(Math.abs(split-(100*.025043+200*.017070))<1e-8);
assert.equal(vm.runInContext("dispatchQuarter('2027-01')",ctx),null);
ctx.window.onAreraCatalog(data);
byId('areraMonth').value='2026-08';
assert(!ctx.areraPlan().rows.some(r=>r.code==='dispatch'),'Monthly fallback must not overwrite approved quarterly CDispD');
console.log('PASS: CDispD by quarter and explicit consent');
ctx.resetRates();ctx.window.onAreraCatalog(data);
byId('areraMonth').value='2026-08';byId('areraResident').value='resident';byId('areraPower').value='3';
vm.runInContext(`
  irenSelected=true;
  for(const key of ['dispatch','losses','balancing'])rateMeta[key].enabled=false;
  tariffs.energy=.115192;
  loadCustomRates([
    {id:'custom_pdf_1',name:'Componente COM.E',type:'fixed',value:12.25},
    {id:'custom_pdf_2',name:'Corrispettivo CDISPD (dispacciamento)',type:'variable',value:.0146421},
    {id:'custom_pdf_3',name:'Componente sigma1',type:'fixed',value:1.92},
    {id:'custom_pdf_4',name:'Componente UC6',type:'fixed',value:.04970001,power:true},
    {id:'custom_pdf_5',name:'Componente sigma2',type:'fixed',value:5.88,power:true},
    {id:'custom_pdf_6',name:'Componente UC3',type:'variable',value:.00276},
    {id:'custom_pdf_7',name:'Componente UC6',type:'variable',value:.00007},
    {id:'custom_pdf_8',name:'Componente sigma3',type:'variable',value:.0119},
    {id:'custom_pdf_9',name:'Componente ASOS *',type:'fixed',value:7.9243},
    {id:'custom_pdf_10',name:'Componente ASOS *',type:'variable',value:.031515},
    {id:'custom_pdf_11',name:'Componente ARIM **',type:'variable',value:.001638},
    {id:'custom_arera_rete_fissa',name:'Rete · quota fissa',type:'fixed',value:1.92},
    {id:'custom_arera_rete_potenza',name:'Rete · quota potenza',type:'fixed',value:5.88},
    {id:'custom_arera_qualita_potenza',name:'Rete · qualità quota potenza',type:'fixed',value:.0497}
  ]);
  tariffs.asos=.031515;
`,ctx);
ctx.setRateFilter('summary');
assert.equal(byId('rateSummaryVariable').textContent,'0,2483');
assert.equal(byId('rateSummaryFixed').textContent,'24,0143');
assert.equal(byId('rateSummaryPower').textContent,'11,8594');
ctx.previewArera();
assert.match(byId('areraPreviewNotice').textContent,/profilo Residente azzera gli oneri fissi/);
byId('areraResident').value='nonresident';
ctx.previewArera();
assert.equal(byId('areraApplyButton').disabled,false);
assert(byId('areraPreviewRows').children.some(row=>row.children[0].textContent==='Componente UC3 + Componente UC6'));
assert.equal(ctx.applyArera(),true);
assert.equal(byId('rateSummaryVariable').textContent,'0,200417');
assert.equal(byId('rateSummaryFixed').textContent,'22,0943');
assert.equal(byId('rateSummaryPower').textContent,'5,9297');
assert.equal(JSON.parse(saved.get('costoluce_rates_iren_v1'))._custom.length,11);
ctx.previewArera();assert.equal(ctx.applyArera(),true);
assert.equal(JSON.parse(saved.get('costoluce_rates_iren_v1'))._custom.length,11);
console.log('PASS: ARERA matching and recovery of duplicate IREN charges');

const irenTable={
  '2026-Q3':{...quarters['2026-Q3'],monthly:{'2026-09':{rate:.0150678,capacity:.003197}}},
  '2026-Q4':{...quarters['2026-Q4'],monthly:{
    '2026-10':{rate:.0146421,capacity:.003423},'2026-11':{rate:.0146421,capacity:.003423},
    '2026-12':{rate:.0210441,capacity:.009243}}}
};
const priorEnel=saved.get('costoluce_rates_v1');
ctx.window.onAreraCatalog({months:{},quarters:irenTable});
byId('areraMonth').value='2026-10';
ctx.previewArera();
assert.equal(choices().length,1);
assert.equal(choices()[0].checked,false);
assert.equal(ctx.applyArera(),false);
choose(choices()[0],true);
assert.equal(ctx.applyArera(),true);
const irenImported=JSON.parse(saved.get('costoluce_rates_iren_v1'));
assert.equal(irenImported._custom.length,11);
const irenDispatchRow=irenImported._custom.find(row=>row.id==='custom_pdf_2');
assert.equal(irenDispatchRow.value,.0146421);
assert.equal(irenDispatchRow.quarters['2026-09'],.0150678);
assert.equal(irenDispatchRow.quarters['2026-12'],.0210441);
assert.equal(saved.get('costoluce_rates_v1'),priorEnel);
ctx.loadCustomRates(irenImported._custom);
const charge=ctx.calculateCosts(315,2,0,2,[{year:2026,month:9,kwh:143},{year:2026,month:10,kwh:172}]).items.filter(r=>r[0].includes('CDISPD'));
assert.equal(charge.length,1);
assert(Math.abs(charge[0][1]-(143*.0150678+172*.0146421))<1e-8);
assert.equal(ctx.irenDispatch('2027-01'),null);
console.log('PASS: IREN monthly capacity, PDF aliases, persistence and isolation');
