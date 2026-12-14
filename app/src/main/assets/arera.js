'use strict';
// A catalogue check only refreshes source data; importing is an explicit user action.
let areraCatalog={},areraCheckedAt=0,areraImport=null,areraDraft=null;
let areraSelection=new Set();
try{areraImport=JSON.parse(localStorage.getItem('costoluce_arera_import_v1')||'null')}catch(e){}
function areraMonthLabel(key){const [year,month]=key.split('-').map(Number);return italianMonth(year,month)}
function areraStatus(){
  const keys=Object.keys(areraCatalog).sort(),last=keys[keys.length-1];
  byId('areraCatalogStatus').textContent=areraCheckedAt?'Ultimo controllo riuscito: '+new Date(areraCheckedAt).toLocaleString('it-IT')+(last?' · Ultimo mese disponibile: '+areraMonthLabel(last):''):'Nessuna tabella ARERA scaricata.';
  if(areraImport){
    const edits=Object.keys(areraImport.values).filter(k=>!rateMeta[k]||!rateEnabled(k)||rateMeta[k].type!==areraImport.values[k].type||Math.abs(tariffs[k]-areraImport.values[k].value)>1e-10);
    byId('areraApplied').textContent='Importazione: '+areraMonthLabel(areraImport.period)+' · '+(areraImport.resident?'residente':'non residente')+' · '+decimal(areraImport.power,1)+' kW.'+(edits.length?' '+edits.length+' voci successivamente modificate o eliminate.':'');
  }else byId('areraApplied').textContent='Nessuna importazione effettuata.';
}
let areraCheckPending=false, areraSelectedMonth='';
byId('areraMonth').addEventListener('change',()=>{
  areraSelectedMonth=byId('areraMonth').value;
});
window.onAreraCatalog=function(payload,checked=false){
  if(!payload||!payload.months||typeof payload.months!=='object')return;
  // Restoring a cached catalogue can happen while a network request is pending.
  if(areraCheckPending&&!checked)return;
  const showComparison=areraCheckPending&&checked;
  areraCheckPending=false;
  areraCatalog=payload.months;
  areraCheckedAt=Number(payload.checkedAt)||0;
  const select=byId('areraMonth');
  select.innerHTML='';
  const today=new Date();
  const current=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0');
  const keys=Object.keys(areraCatalog).filter(key=>/^\d{4}-(0[1-9]|1[0-2])$/.test(key)&&key<=current).sort().reverse();
  for(const key of keys){
    const option=document.createElement('option');
    option.value=key;
    option.textContent=areraMonthLabel(key);
    select.appendChild(option);
  }
  select.value=keys.includes(areraSelectedMonth)?areraSelectedMonth:keys[0]||'';
  const button=byId('areraPreviewButton');
  button.disabled=false;
  button.textContent='Aggiorna valori';
  byId('areraMessage').textContent=String(payload.error||(!keys.length?'Nessuna tariffa ARERA disponibile.':''));
  areraDraft=null;
  byId('areraPreview').hidden=true;
  areraStatus();
  if(showComparison&&!payload.error&&keys.length&&(window.tariffActivePanel==='arera'||typeof openTariffPanel!=='function'))previewArera();
};
function checkAreraCatalog(){
  if(areraCheckPending)return;
  areraCheckPending=true;
  const button=byId('areraPreviewButton');
  button.disabled=true;
  button.textContent='Controllo in corso…';
  byId('areraMessage').textContent='Controllo delle tabelle ufficiali ARERA in corso…';
  window.location.href='costoluce://arera-check';
}

const areraAliases={
  dispatch:['dispacciamento','dispacciamento eur kwh','dispacciamento kwh','corrispettivo dispacciamento','cdispd','cdispd dispacciamento','corrispettivo cdispd','corrispettivo cdispd dispacciamento','corrispettivo di dispacciamento'],
  transport:['rete quota consumi','trasporto quota consumi','trasporto e gestione del contatore quota consumi'],
  equalization:['perequazione quota consumi','componenti relative ai meccanismi perequativi quota consumi'],
  asos:['asos quota consumi','oneri generali asos quota consumi'],
  arim:['arim quota consumi','rimanenti oneri generali arim quota consumi'],
  custom_arera_oneri_fissi:['oneri generali quota fissa','oneri di sistema quota fissa']
};
// IREN itemizes the components that the ARERA catalogue can publish as a sum.
const irenAreraComponents={
  transport:['sigma3'], equalization:['uc3','uc6'], asos:['asos'], arim:['arim'],
  custom_arera_rete_fissa:['sigma1'], custom_arera_rete_potenza:['sigma2'],
  custom_arera_qualita_potenza:['uc6'], custom_arera_oneri_fissi:['asos','arim']
};
function irenAreraMatch(code,name,type,value,candidates){
  const componentNames=irenAreraComponents[code];
  if(!irenSelected||!componentNames)return null;
  const componentName=key=>normalizedOfferName(rateMeta[key].name).replace(/^componente /,'');
  const isPower=code==='custom_arera_rete_potenza'||code==='custom_arera_qualita_potenza';
  const components=customKeys.filter(key=>key!==code&&rateEnabled(key)&&rateMeta[key].type===type&&
    (componentNames.includes(componentName(key))||rateMeta[key].areraCode===code)&&
    (type!=='fixed'||Boolean(rateMeta[key].power)===isPower));
  if(!components.length)return null;
  const others=candidates.filter(key=>!components.includes(key));
  const keys=[...components,...others];
  const conflict=new Set(components.map(componentName)).size!==components.length||
    others.some(key=>rateMeta[key].type!==type||(key!==code&&rateMeta[key].areraCode!==code));
  const componentTotal=components.reduce((sum,key)=>sum+tariffs[key],0);
  const keepComponents=components.length>1&&areraNumber.format(componentTotal)===areraNumber.format(value);
  const key=components.length===1?components[0]:code;
  const remove=keepComponents?others:keys.filter(item=>item!==key);
  return {
    code,key,name,type,value,conflict,keepComponents,components,remove,
    current:conflict?null:{
      name:components.map(item=>rateMeta[item].name).join(' + '),
      value:keys.reduce((sum,item)=>sum+tariffs[item],0)
    },
    conflicts:conflict?keys.map(item=>rateMeta[item].name+' ('+rateUnit(item)+')'):[]
  };
}
function areraRateMatch(code,name,type,value){
  const normalize=normalizedOfferName;
  const shared=billFixedRows.find(row=>row.id===code);
  const aliases=new Set([normalize(name),...(shared?.aliases||[]),...(areraAliases[code]||[])]);
  const candidates=[...Object.keys(initial),...customKeys].filter(key=>
    rateEnabled(key)&&(key===code||rateMeta[key].areraCode===code||aliases.has(normalize(rateMeta[key].name))));
  const irenMatch=irenAreraMatch(code,name,type,value,candidates);
  if(irenMatch)return irenMatch;
  const compatible=candidates.filter(key=>rateMeta[key].type===type);
  // An exact name with an unexpected unit may be a miscoded tariff. Ask for review
  // when there is no compatible row, without merging differently billed rates.
  const conflict=candidates.length>1||(!compatible.length&&candidates.length>0);
  const key=compatible.length===1?compatible[0]:code;
  return {
    code,key,name,type,value,conflict,
    current:!conflict&&compatible.length===1?{name:rateMeta[key].name,value:tariffs[key]}:null,
    conflicts:conflict?candidates.map(key=>rateMeta[key].name+' ('+rateUnit(key)+')'):[]
  };
}

function areraPlan(){
  const period=byId('areraMonth').value,resident=byId('areraResident').value==='resident';
  const raw=String(byId('areraPower').value).trim();
  if(!/^\d+(?:[.,]\d+)?$/.test(raw))throw Error('Inserisci la potenza impegnata riportata nella bolletta.');
  const power=Number(raw.replace(',','.'));if(!Number.isFinite(power)||power<0.5||power>36)throw Error('La potenza deve essere tra 0,5 e 36 kW.');
  const profile=(areraCatalog[period]||{})[resident?'resident':'nonresident'];
  if(!profile)throw Error('Tariffe del mese non disponibili. Nessun valore è stato sostituito.');
  for(const key of ['transport','equalization','asos','arim','networkAnnual','powerAnnual','qualityPowerAnnual','oneriAnnual'])if(typeof profile[key]!=='number'||!Number.isFinite(profile[key])||profile[key]<0||profile[key]>1000)throw Error('Tabella ARERA incompleta. Nessuna tariffa modificata.');
  const rows=[
    ['transport','Trasporto','variable',profile.transport],['equalization','Perequazione','variable',profile.equalization],
    ['asos','ASOS','variable',profile.asos],['arim','ARIM','variable',profile.arim],
    ['custom_arera_rete_fissa','Rete · quota fissa','fixed',profile.networkAnnual/12],
    ['custom_arera_rete_potenza','Rete · quota potenza','fixed',profile.powerAnnual*power/12],
    ['custom_arera_qualita_potenza','Rete · qualità quota potenza','fixed',profile.qualityPowerAnnual*power/12],
    ['custom_arera_oneri_fissi','Oneri · quota fissa','fixed',profile.oneriAnnual/12]
  ];
  if(Number.isFinite(profile.dispatch)&&profile.dispatch>=0&&profile.dispatch<=1000)
    rows.unshift(['dispatch','Dispacciamento ARERA','variable',profile.dispatch]);
  return {period,resident,power,provider:irenSelected?'iren':'enel',
    rows:rows.map(row=>areraRateMatch(...row)).filter(row=>row.code==='dispatch'||row.value>0||row.current||row.conflict)};
}
const areraNumber=new Intl.NumberFormat('it-IT',{maximumFractionDigits:9});
function areraComparisonCell(amount,type,status){
  const cell=document.createElement('td');
  const value=document.createElement('strong');
  if(Number.isFinite(amount)){
    value.textContent=areraNumber.format(amount);
    const unit=document.createElement('small');
    unit.textContent=type==='fixed'?'€/mese':'€/kWh';
    cell.appendChild(value);
    cell.appendChild(unit);
  }else{
    value.textContent='—';
    cell.appendChild(value);
  }
  if(status){
    cell.className='arera-value-'+status;
    const indicator=document.createElement('small');
    indicator.textContent={same:'Coincide',different:'Da aggiornare',new:'Voce nuova',conflict:'Da verificare',reference:'Riferimento ARERA'}[status];
    cell.appendChild(indicator);
  }
  return cell;
}
function updateAreraSelection(){
  const rows=areraDraft.rows.filter(row=>!row.conflict&&areraSelection.has(row.code));
  const newKeys=new Set(rows.filter(row=>!row.keepComponents&&row.key.startsWith('custom_')&&!customKeys.includes(row.key)).map(row=>row.key));
  const removed=new Set(rows.flatMap(row=>(row.remove||[]).filter(key=>customKeys.includes(key))));
  const canFit=customKeys.length+newKeys.size-removed.size<=MAX_CUSTOM_RATES;
  byId('areraApplyButton').disabled=!rows.length||!canFit;
  const fixedCharges=rows.find(row=>row.code==='custom_arera_oneri_fissi');
  const notices=[];
  if(!canFit)notices.push('Spazio insufficiente. Deseleziona alcune voci nuove.');
  if(areraDraft.rows.some(row=>row.conflict))notices.push('Le voci con più corrispondenze richiedono una verifica e sono escluse.');
  if(irenSelected&&areraDraft.resident&&fixedCharges?.current?.value>0&&fixedCharges.value===0)
    notices.push('Il profilo Residente azzera gli oneri fissi presenti in bolletta. Verifica la tipologia di cliente riportata nel PDF.');
  byId('areraPreviewNotice').textContent=notices.join(' ');
  return rows.length>0&&canFit?rows:[];
}
function previewArera(){
  try{
    areraDraft=areraPlan();
    areraSelection=new Set(areraDraft.rows.filter(row=>!row.conflict&&row.code!=='dispatch').map(row=>row.code));
    const dest=byId('areraPreviewRows');
    dest.innerHTML='';
    for(const {code,name,type,value,current,conflict,conflicts,remove} of areraDraft.rows){
      const matches=current&&areraNumber.format(current.value)===areraNumber.format(value);
      const row=document.createElement('tr');
      const title=document.createElement('th');
      title.setAttribute('scope','row');
      title.textContent=current?.name||name;
      if(code!=='dispatch'&&current&&current.name!==name){
        const label=document.createElement('small');
        label.textContent='Equivalente ARERA: '+name;
        title.appendChild(label);
      }
      if(code==='dispatch'){
        const note=document.createElement('small');
        note.textContent='Il CDispD in bolletta può includere anche il mercato della capacità.';
        title.appendChild(note);
      }
      const choice=document.createElement('label');
      choice.className='arera-row-selection';
      const checkbox=document.createElement('input');
      checkbox.type='checkbox';
      checkbox.checked=areraSelection.has(code);
      checkbox.disabled=conflict;
      checkbox.setAttribute('aria-label','Applica '+name);
      checkbox.addEventListener('change',()=>{
        if(checkbox.checked)areraSelection.add(code);
        else areraSelection.delete(code);
        updateAreraSelection();
      });
      choice.appendChild(checkbox);
      const caption=document.createElement('span');
      caption.textContent='Applica';
      choice.appendChild(caption);
      title.appendChild(choice);
      row.appendChild(title);
      row.appendChild(areraComparisonCell(value,type,conflict?'conflict':matches?'same':code==='dispatch'?'reference':current?'different':'new'));
      const saved=areraComparisonCell(current?.value,type);
      if(!conflict&&remove?.length){
        const label=document.createElement('small');
        label.textContent='Da sostituire: '+remove.map(key=>rateMeta[key].name).join(' · ');
        saved.appendChild(label);
      }
      if(conflict){
        const label=document.createElement('small');
        label.textContent=conflicts.join(' · ');
        saved.appendChild(label);
      }
      row.appendChild(saved);
      dest.appendChild(row);
    }
    byId('areraPreviewTitle').textContent='Valori di '+areraMonthLabel(areraDraft.period)+' · '+decimal(areraDraft.power,1)+' kW';
    updateAreraSelection();
    byId('areraPreview').hidden=false;
  }catch(e){
    areraDraft=null;
    byId('areraPreview').hidden=true;
    byId('areraMessage').textContent=e.message;
  }
}
function applyArera(){
  if(!areraDraft)return false;
  // Revalidate: do not import a stale preview after changing month, power or profile.
  let plan;try{plan=areraPlan();if(JSON.stringify(plan)!==JSON.stringify(areraDraft)){previewArera();byId('areraPreviewNotice').textContent='Il confronto è cambiato. Controlla i valori prima di applicarli.';return false}}catch(e){byId('areraPreviewNotice').textContent=e.message;return false}
  const rows=updateAreraSelection();
  if(!rows.length)return false;
  const values={};
  for(const {code,key,name,type,value,keepComponents,components,remove} of rows){
    for(const oldKey of remove||[]){
      if(customKeys.includes(oldKey)){
        customKeys=customKeys.filter(item=>item!==oldKey);
        delete rateMeta[oldKey];
        delete tariffs[oldKey];
      }else rateMeta[oldKey].enabled=false;
    }
    if(keepComponents){
      for(const component of components){
        rateMeta[component].areraCode=code;
        values[component]={value:tariffs[component],type};
      }
      continue;
    }
    if(key.startsWith('custom_')&&!customKeys.includes(key))customKeys.push(key);
    const meta=rateMeta[key];
    tariffs[key]=value;
    rateMeta[key]={...meta,name:meta?.name||name,type,enabled:true};
    if(key.startsWith('custom_'))rateMeta[key].areraCode=code;
    if(code==='custom_arera_rete_potenza'||code==='custom_arera_qualita_potenza')rateMeta[key].power=true;
    values[key]={value,type};
  }
  areraImport={period:plan.period,resident:plan.resident,power:plan.power,values};
  try{localStorage.setItem('costoluce_arera_import_v1',JSON.stringify(areraImport))}catch(e){}
  save();fillRates();recalc();areraStatus();byId('areraPreview').hidden=true;areraDraft=null;
  byId('areraMessage').textContent='Valori selezionati importati e sincronizzati con il widget.';return true;
}
const originalFillRates=fillRates;
fillRates=function(){originalFillRates();areraStatus()};
byId('areraPower').value=areraImport?String(areraImport.power):'3';
byId('areraResident').value=areraImport?(areraImport.resident?'resident':'nonresident'):(byId('resident').checked?'resident':'nonresident');
areraStatus();
