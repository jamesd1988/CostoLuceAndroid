/* Synchronization state follows native network lifecycle, not a cosmetic timer. */
(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  let busy=false,lastAt=0,kind='idle';
  let iren=false, irenAt=0, irenBusy=false, irenError=false, irenMessage='', verification=false, enelMessage='';
  const root=el('homeSync'),button=el('homeRefresh'),label=el('syncButtonLabel');
  function timestamp(at){
    const date=new Date(at),today=new Date();
    const time=new Intl.DateTimeFormat('it-IT',{hour:'2-digit',minute:'2-digit'}).format(date);
    return date.toDateString()===today.toDateString()?'Aggiornati oggi alle '+time:
      'Aggiornati il '+new Intl.DateTimeFormat('it-IT',{day:'2-digit',month:'2-digit',year:'numeric'}).format(date)+' alle '+time;
  }
  function render(message){
    enelMessage=message||'';
    if(iren)return;
    root.dataset.state=kind;root.setAttribute('aria-busy',String(busy));
    el('syncStatusIcon').innerHTML='<circle cx="12" cy="12" r="9"/>'+(kind==='error'?'<path d="M12 7v6m0 3v1"/>':'<path d="m8 12 3 3 5-6"/>');
    button.disabled=busy;label.textContent=busy?'Aggiornamento…':kind==='error'?'Riprova':'Aggiorna';
    if(typeof sizeSyncBar==='function')sizeSyncBar();
    el('historyUpdated').textContent=lastAt?timestamp(lastAt):'Nessuna sincronizzazione';
    const status=el('homeStatus');status.hidden=!message;status.textContent=message||'';
    const settings=el('settingsEnelStatus');if(settings){settings.hidden=!message;settings.textContent=message||'';settings.className='settings-enel-status'+(kind==='error'?' err':'');}
  }
  const oldStatus=window.onEnelStatus;
  window.onEnelStatus=function(message,error,nativeBusy){
    if(!iren)oldStatus(message,error);
    if(typeof nativeBusy==='boolean')busy=nativeBusy;
    kind=error?'error':busy?'loading':'info';render(message);
  };
  const oldHistory=window.onHistoryNative;
  window.onHistoryNative=function(rows,at,historySync){
    oldHistory(rows,at);
    // Only a confirmed history sync or the initial archive restore can update this timestamp.
    if((historySync===true||(!lastAt&&!busy&&kind==='idle'))&&Number(at)>lastAt)lastAt=Number(at);
    render(enelMessage);
  };
  const oldConsumption=window.onEnelConsumption;
  window.onEnelConsumption=function(data){
    const accepted=oldConsumption(data);
    if(data&&data.syncResult===true){
      busy=false;
      if(accepted===true&&Number(data.syncedAt)>0){
        lastAt=Number(data.syncedAt);kind='success';
        render('Sincronizzazione completata.');
      }else{kind='error';render(el('importStatus').textContent||'Dati non importati. Riprova.');}
    }else render(enelMessage);
    return accepted;
  };
  function renderIren(){
    root.dataset.state=irenError?'error':irenBusy?'loading':'info';
    root.setAttribute('aria-busy',String(irenBusy));
    button.disabled=irenBusy;label.textContent=irenBusy?'Aggiornamento…':irenError?'Riprova':'Aggiorna';
    el('syncStatusIcon').innerHTML='<circle cx="12" cy="12" r="9"/>'+(irenError?'<path d="M12 7v6m0 3v1"/>':'<path d="m8 12 3 3 5-6"/>');
    el('historyUpdated').textContent=irenAt?timestamp(irenAt):'Nessuna sincronizzazione';
    const status=el('homeStatus');status.hidden=!irenMessage;status.textContent=irenMessage;
    if(verification){const link=document.createElement('a');link.textContent=' Apri verifica IrenYou';link.href='costoluce://iren-verify';link.className='iren-verify';status.append(link);}
    if(typeof sizeSyncBar==='function')sizeSyncBar();
  }
  window.setIrenSyncMode=(active,at)=>{
    iren=active;irenAt=at;root.querySelector('.sync-kicker').textContent=iren?'DATI IREN':'DATI ENEL';
    root.setAttribute('aria-label','Sincronizzazione dati '+(iren?'IREN':'Enel'));
    if(iren)renderIren();else render(enelMessage);
  };
  window.onIrenSyncStatus=(message,running,verify,error)=>{
    irenMessage=message;irenBusy=running;verification=verify;irenError=error;
    if(iren)renderIren();
  };
  button.addEventListener('click',()=>{
    if(iren){if(!irenBusy)window.location.href='costoluce://iren-sync';return;}
    if(busy)return;
    busy=true;kind='loading';render('Collegamento a Enel…');
    window.location.href=button.href||'costoluce://enel-sync?months='+months+'&anchor='+billingAnchor;
  });
  render('');
})();
