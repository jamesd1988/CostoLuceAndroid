(function(scope){
  'use strict';
  function build(rows,year,month,today=new Date()){
    const count=new Date(year,month,0).getDate(),current=today.getFullYear()*12+today.getMonth(),key=year*12+month-1;
    if(!Number.isInteger(year)||!Number.isInteger(month)||year<2000||year>2100||month<1||month>12||key>current)return {valid:false,reason:'Mese non valido.'};
    const matches=Array.isArray(rows)?rows.filter(r=>r.year===year&&r.month===month):[],source=matches[0],records=new Map();
    let reason='',recordedKwh=0;
    if(matches.length>1)reason='Dati mensili duplicati: aggiorna questo mese da Enel.';
    if(!reason&&source&&Array.isArray(source.daily))for(const record of source.daily){
      if(!record||!Number.isInteger(record.day)||record.day<1||record.day>count||records.has(record.day)||!Number.isFinite(record.kwh)||record.kwh<0||(record.source!=='iren'&&(!Number.isInteger(record.hourSamples)||record.hourSamples<1||record.hourSamples>25))||(key===current&&record.day>today.getDate())){reason='Dettaglio giornaliero non valido: aggiorna questo mese da Enel.';break;}
      records.set(record.day,record);recordedKwh+=record.kwh;
    }
    if(reason){records.clear();recordedKwh=0;}
    const days=[];for(let day=1;day<=count;day++){
      const future=key===current&&day>today.getDate(),record=records.get(day),available=!future&&Boolean(record);
      days.push({day,kwh:available?record.kwh:null,status:future?'future':!available?'missing':(record.complete===true||record.source==='iren'&&record.published===true)&&(key!==current||day<today.getDate())?'complete':'partial'});
    }
    const monthKwh=source&&source.available&&Number.isFinite(source.kwh)&&source.kwh>=0?source.kwh:null;
    const canProject=!reason&&(monthKwh===null||records.size>0&&Math.abs(monthKwh-recordedKwh)<=.02);
    const lastMeasuredDay=days.reduce((last,entry)=>entry.kwh===null?last:entry.day,0);
    if(!reason&&!records.size)reason='Dettaglio giornaliero non ancora disponibile. Aggiorna questo mese da Enel per recuperare le letture reali.';
    else if(!reason&&monthKwh!==null&&Math.abs(monthKwh-recordedKwh)>.02)reason='Il dettaglio giornaliero e il totale mensile non coincidono. Aggiorna questo mese da Enel; le letture mostrate non sono ripartizioni stimate.';
    return {valid:true,year,month,days,recordedKwh,monthKwh,availableDays:records.size,lastMeasuredDay,canProject,reason};
  }
  function withProjection(data,rows,today,projection){
    const fail=reason=>({days:data.days,reason});
    const dayMs=86400000;
    const monthEnd=Date.UTC(data.year,data.month,0)/dayMs;
    const now=Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())/dayMs;
    const closed=monthEnd<now;
    if(closed&&(now-monthEnd>7||!data.lastMeasuredDay))return fail('Nessuna proiezione recente per questo mese.');
    const needsEstimate=entry=>closed?entry.day>data.lastMeasuredDay:entry.status!=='complete';
    if(!data.days.some(needsEstimate))return fail('Tutte le giornate del mese sono state rilevate.');
    if(!data.canProject)return fail('Aggiorna il dettaglio Enel per calcolare la proiezione.');
    // At the turn of a month, use the reference that was available before it closed.
    const sources=closed?rows.filter(row=>row&&row.year*12+row.month<=data.year*12+data.month):rows;
    const reference=projection.readReference(sources,today);
    if(!reference.available)return fail(reference.reason);
    const days=data.days.map(entry=>{
      if(!needsEstimate(entry))return entry;
      const kwh=projection.estimateDay(entry.kwh,reference.average);
      if(entry.kwh!==null&&kwh<=entry.kwh)return entry;
      return {...entry,kwh,measuredKwh:entry.kwh,status:'projected'};
    });
    return {days,reason:'',reference};
  }
  scope.DailyUsage={build,withProjection};if(typeof module==='object'&&module.exports)module.exports=scope.DailyUsage;
})(typeof window==='object'?window:globalThis);
