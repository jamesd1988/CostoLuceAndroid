'use strict';
// A catalogue check only refreshes source data; importing is an explicit user action.
let areraCatalog={},areraCheckedAt=0,areraImport=null,areraDraft=null;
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
  transport:['rete quota consumi','trasporto quota consumi','trasporto e gestione del contatore quota consumi'],
  equalization:['perequazione quota consumi','componenti relative ai meccanismi perequativi quota consumi'],
  asos:['asos quota consumi','oneri generali asos quota consumi'],
  arim:['arim quota consumi','rimanenti oneri generali arim quota consumi'],
  custom_arera_oneri_fissi:['oneri generali quota fissa','oneri di sistema quota fissa']
};
function areraRateMatch(code,name,type,value){
  const normalize=normalizedOfferName;
  const shared=billFixedRows.find(row=>row.id===code);
  const aliases=new Set([normalize(name),...(shared?.aliases||[]),...(areraAliases[code]||[])]);
  const candidates=[...Object.keys(initial),...customKeys].filter(key=>
    rateEnabled(key)&&(key===code||rateMeta[key].areraCode===code||aliases.has(normalize(rateMeta[key].name))));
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
  ].map(row=>areraRateMatch(...row)).filter(row=>row.value>0||row.current||row.conflict);
  const missing=rows.filter(row=>!row.conflict&&row.key.startsWith('custom_')&&!customKeys.includes(row.key));
  if(customKeys.length+missing.length>MAX_CUSTOM_RATES)throw Error('Spazio insufficiente: elimina alcune voci personalizzate prima di importare.');
  return {period,resident,power,provider:irenSelected?'iren':'enel',rows};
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
    indicator.textContent={same:'Coincide',different:'Da aggiornare',new:'Voce nuova',conflict:'Da verificare'}[status];
    cell.appendChild(indicator);
  }
  return cell;
}
function previewArera(){
  try{
    areraDraft=areraPlan();
    const dest=byId('areraPreviewRows');
    dest.innerHTML='';
    for(const {name,type,value,current,conflict,conflicts} of areraDraft.rows){
      const matches=current&&areraNumber.format(current.value)===areraNumber.format(value);
      const row=document.createElement('tr');
      const title=document.createElement('th');
      title.setAttribute('scope','row');
      title.textContent=current?.name||name;
      if(current&&current.name!==name){
        const label=document.createElement('small');
        label.textContent='Equivalente ARERA: '+name;
        title.appendChild(label);
      }
      row.appendChild(title);
      row.appendChild(areraComparisonCell(value,type,conflict?'conflict':matches?'same':current?'different':'new'));
      const saved=areraComparisonCell(current?.value,type);
      if(conflict){
        const label=document.createElement('small');
        label.textContent=conflicts.join(' · ');
        saved.appendChild(label);
      }
      row.appendChild(saved);
      dest.appendChild(row);
    }
    byId('areraPreviewTitle').textContent='Valori di '+areraMonthLabel(areraDraft.period)+' · '+decimal(areraDraft.power,1)+' kW';
    const hasConflicts=areraDraft.rows.some(row=>row.conflict);
    byId('areraApplyButton').disabled=hasConflicts;
    byId('areraPreviewNotice').textContent=hasConflicts?'Verifica le voci indicate prima di applicare i valori.':'';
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
  if(plan.rows.some(row=>row.conflict))return false;
  const values={};
  for(const {code,key,name,type,value} of plan.rows){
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
  byId('areraMessage').textContent='Valori importati e sincronizzati con il widget. La matita resta disponibile per ogni voce.';return true;
}
const originalFillRates=fillRates;
fillRates=function(){originalFillRates();areraStatus()};
byId('areraPower').value=areraImport?String(areraImport.power):'3';
byId('areraResident').value=areraImport?(areraImport.resident?'resident':'nonresident'):(byId('resident').checked?'resident':'nonresident');
areraStatus();
