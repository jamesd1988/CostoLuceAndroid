'use strict';
let dailySelection=null,dailyOriginY=0,dailySelectedDay=0,dailyKeepScroll=false;
function openMonthDaily(year,month){
  if(!Number.isInteger(year)||!Number.isInteger(month)||month<1||month>12)return;
  rememberHistoryScroll();dailyOriginY=window.scrollY||0;dailySelection={year,month};dailySelectedDay=0;dailyKeepScroll=false;
  showView('daily');renderDailyMonth();byId('dailyBack').focus();
}
function closeMonthDaily(){
  if(byId('page-daily').hidden)return false;
  showView('home');if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>window.scrollTo(0,dailyOriginY));return true;
}
function oldestDailyMonth(current){
  return irenSelected?Math.min(current,...historyRows.filter(row=>row.available).map(row=>row.year*12+row.month-1)):current-23;
}
function moveDailyMonth(direction){
  if(!dailySelection)return;const now=new Date(),current=now.getFullYear()*12+now.getMonth(),index=dailySelection.year*12+dailySelection.month-1+direction;
  if(index>current||index<oldestDailyMonth(current))return;dailySelection={year:Math.floor(index/12),month:index%12+1};dailySelectedDay=0;dailyKeepScroll=false;renderDailyMonth();
}
function selectDailyDay(day){const focused=byId('dailyChart').contains(document.activeElement);dailySelectedDay=day;dailyKeepScroll=true;renderDailyMonth();if(focused)byId('dailyChart').children[day-1]&&byId('dailyChart').children[day-1].focus({preventScroll:true});}
function scrollDailyDays(direction){byId('dailyViewport').scrollBy({left:direction*byId('dailyViewport').clientWidth*.8,behavior:'smooth'});}
function dailyStatus(status){return status==='complete'?(irenSelected?'Totale giornaliero IREN':'Lettura completa'):status==='partial'?'Lettura parziale / copertura oraria non confermata':status==='future'?'Giorno non ancora iniziato':'Lettura mancante';}
function dailyValue(entry){return entry.kwh===null?'—':(entry.status==='projected'?'≈ ':'')+decimal(entry.kwh,2);}
function dailyEntryStatus(entry){
  if(entry.status!=='projected')return dailyStatus(entry.status);
  if(entry.measuredKwh===null)return 'Consumo previsto';
  return decimal(entry.measuredKwh,2)+' kWh rilevati · +'+decimal(entry.kwh-entry.measuredKwh,2)+' kWh previsti';
}
function renderDailyMonth(){
  if(!dailySelection||byId('page-daily').hidden)return;
  const {year,month}=dailySelection,today=new Date(),data=window.DailyUsage.build(historyRows,year,month,today);if(!data.valid)return;
  const label=italianMonth(year,month),viewport=byId('dailyViewport'),savedLeft=viewport.scrollLeft||0;
  byId('dailyTitle').textContent=label.charAt(0).toUpperCase()+label.slice(1);byId('dailyTotal').textContent=data.monthKwh===null?'—':decimal(data.monthKwh,2)+' kWh';
  byId('dailyCoverage').textContent=data.availableDays+' / '+data.days.length;byId('dailyWarning').textContent=data.reason;byId('dailyWarning').hidden=!data.reason;
  byId('dailyRecorded').textContent=data.availableDays?'Somma letture giornaliere: '+decimal(data.recordedKwh,2)+' kWh.':'Nessuna lettura giornaliera acquisita.';
  byId('dailyRefresh').href=irenSelected?'costoluce://iren-sync':'costoluce://enel-month?year='+year+'&month='+month;
  const current=today.getFullYear()*12+today.getMonth(),index=year*12+month-1;byId('dailyPrevious').disabled=index<=oldestDailyMonth(current);byId('dailyNext').disabled=index>=current;
  const projected=billProjectionEnabled?window.DailyUsage.withProjection(data,historyRows,today,window.BillProjection):null;
  const days=projected?projected.days:data.days;
  byId('dailyProjectionToggle').checked=billProjectionEnabled;
  const projectionLabel=byId('dailyProjectionLabel');
  projectionLabel.hidden=!projected;
  projectionLabel.textContent=projected?(projected.reference
    ?'Media: '+decimal(projected.reference.average,2)+' kWh al giorno · '+projectionDate(projected.reference.sampleFrom)+' – '+projectionDate(projected.reference.sampleTo)
    :projected.reason):'';
  byId('dailyProjectionKey').hidden=!days.some(d=>d.status==='projected');
  const max=chartScale(Math.max(0,...days.map(d=>d.kwh||0))),axis=byId('dailyAxis');axis.innerHTML='';
  for(let tick=4;tick>=0;tick--){const text=document.createElement('span');text.style.top=((4-tick)/4*100)+'%';text.textContent=decimal(max*tick/4,max<.1?3:max<4?2:0);axis.appendChild(text);}
  if(!days.some(d=>d.day===dailySelectedDay))dailySelectedDay=0;
  if(!dailySelectedDay)dailySelectedDay=data.lastMeasuredDay||1;
  const chart=byId('dailyChart');chart.innerHTML='';const table=byId('dailyTableBody');table.innerHTML='';
  for(const entry of days){
    const latest=entry.day===data.lastMeasuredDay,status=dailyEntryStatus(entry);
    const button=document.createElement('button');button.type='button';button.className='daily-day '+entry.status+(dailySelectedDay===entry.day?' selected':'')+(latest?' latest-reading':'');button.setAttribute('aria-pressed',String(dailySelectedDay===entry.day));button.setAttribute('aria-label',entry.day+' '+label+': '+(entry.kwh===null?status:dailyValue(entry)+' kWh, '+status)+(latest?', ultima lettura Enel':''));button.addEventListener('click',()=>selectDailyDay(entry.day));
    const track=document.createElement('span');track.className='daily-track';const value=document.createElement('strong');value.textContent=dailyValue(entry);track.appendChild(value);
    if(entry.kwh!==null){
      const bar=document.createElement('span');bar.className='daily-bar';bar.style.height=entry.kwh/max*145+'px';
      if(entry.status==='projected'&&entry.measuredKwh>0){
        const measured=document.createElement('span');measured.className='daily-bar-measured';measured.style.height=entry.measuredKwh/entry.kwh*100+'%';bar.appendChild(measured);
      }
      track.appendChild(bar);
    }
    button.appendChild(track);const day=document.createElement('span');day.className='daily-day-label';day.textContent=String(entry.day);button.appendChild(day);chart.appendChild(button);
    const line=document.createElement('tr');for(const text of [String(entry.day),dailyValue(entry),status]){const cell=document.createElement('td');cell.textContent=text;line.appendChild(cell);}table.appendChild(line);
  }
  const selected=days[dailySelectedDay-1];byId('dailySelectedDate').textContent=selected.day+' '+label;byId('dailySelectedValue').textContent=selected.kwh===null?'—':dailyValue(selected)+' kWh';byId('dailySelectedStatus').textContent=dailyEntryStatus(selected);
  byId('dailySelectedValue').classList.toggle('projected',selected.status==='projected');
  const place=()=>{viewport.scrollLeft=dailyKeepScroll?savedLeft:Math.max(0,Math.min((dailySelectedDay-4)*48,viewport.scrollWidth-viewport.clientWidth));};if(typeof requestAnimationFrame==='function')requestAnimationFrame(place);else place();
}
(()=>{
  byId('dailyProjectionToggle').addEventListener('change',event=>{setBillProjection(event.target.checked);dailyKeepScroll=true;renderDailyMonth();});
  byId('dailyViewport').addEventListener('scroll',()=>dailyKeepScroll=true);
  const oldStatus=window.onEnelStatus;window.onEnelStatus=function(message,error){oldStatus(message,error);byId('dailySyncStatus').textContent=message;byId('dailySyncStatus').classList.toggle('error',Boolean(error));};
  const oldHistory=window.onHistoryNative;window.onHistoryNative=function(rows,at){oldHistory(rows,at);if(dailySelection&&!byId('page-daily').hidden){byId('dailySyncStatus').textContent='Letture aggiornate.';renderDailyMonth();}};
})();
