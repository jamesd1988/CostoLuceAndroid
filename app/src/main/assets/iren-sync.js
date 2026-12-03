(() => {
    'use strict';
    const area = '/area-riservata/';
    const contracts = area + 'servizi-prodotti';
    const bills = area + 'spese';
    const contractPrefix = area + 'info-contratto/';
    const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const isElectric = value => /^fornitura (luce|elettricità|energia elettrica)$/.test(normalize(value));
    const visible = node => node && node.getClientRects().length > 0;
    const tab = label => Array.from(document.querySelectorAll('[role="tab"]'))
        .find(node => visible(node) && normalize(node.textContent) === label);
    let selectedCard = false;
    let selectedElectrical = false;
    document.addEventListener('click', event => {
        if (location.pathname !== contracts || !(event.target instanceof Element)) return;
        const card = event.target.closest('iren-ar-fornitura-card mat-card[role="link"]');
        if (card) selectedElectrical = isElectric(card.querySelector('img.commodity-icon')?.alt);
    }, true);
    let monthlyTabOpened = false;
    let dailyTabOpened = false;
    let nextRequestedAfter = 0;
    let requestedWeek = '';
    let calendarOperationAt = 0;
    const dismissedLoginPrompts = new WeakSet();
    const monthNames = new Map();
    for (const language of ['it','en']) {
        for (const format of ['long','short']) {
            const formatter = new Intl.DateTimeFormat(language,{month:format,timeZone:'UTC'});
            for (let month=0;month<12;month++) {
                monthNames.set(normalize(formatter.format(new Date(Date.UTC(2026,month,1)))).replace(/\.$/,''),month+1);
            }
        }
    }

    function calendarDate(label) {
        const text=normalize(label).replace(/[,]/g,'').replace(/\./g,'');
        const numeric=text.match(/^(\d{1,2})[/-](\d{1,2})[/-](20\d{2})$/);
        const iso=text.match(/^(20\d{2})-(\d{2})-(\d{2})$/);
        if(iso)return new Date(Date.UTC(Number(iso[1]),Number(iso[2])-1,Number(iso[3])));
        if(numeric)return new Date(Date.UTC(Number(numeric[3]),Number(numeric[2])-1,Number(numeric[1])));
        const dayFirst=text.match(/\b(\d{1,2}) ([a-zàèé]+) (20\d{2})$/);
        const monthFirst=text.match(/\b([a-zàèé]+) (\d{1,2}) (20\d{2})$/);
        const match=dayFirst||monthFirst;
        if(!match)return null;
        const month=monthNames.get(dayFirst?match[2]:match[1]);
        return month?new Date(Date.UTC(Number(match[3]),month-1,Number(dayFirst?match[1]:match[2]))):null;
    }

    function previousWeek(data) {
        if (!data.dailyWeek || data.dailyLoading) return false;
        const target = new Date(data.dailyWeek+'T00:00:00Z');
        if (!Number.isFinite(target.getTime())) return false;
        target.setUTCDate(target.getUTCDate()-7);
        const key=target.toISOString().slice(0,10);
        if (requestedWeek===key) return false;
        const calendar=document.querySelector('mat-datepicker-content mat-calendar');
        if (!visible(calendar)) {
            const open=Array.from(document.querySelectorAll('iren-ar-smart-meter mat-datepicker-toggle button')).find(visible);
            if(open&&Date.now()-calendarOperationAt>500){calendarOperationAt=Date.now();open.click();}
            return false;
        }
        const entries=Array.from(calendar.querySelectorAll('button.mat-calendar-body-cell,[role="gridcell"][aria-label]'))
            .map(node=>({node,date:calendarDate(node.getAttribute('aria-label'))})).filter(entry=>entry.date);
        const found=entries.find(entry=>entry.date.getTime()===target.getTime());
        if(found){
            if(found.node.disabled||found.node.getAttribute('aria-disabled')==='true'||found.node.classList.contains('mat-calendar-body-disabled')){
                calendar.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
                return true;
            }
            requestedWeek=key;
            found.node.click();
            return false;
        }
        if(!entries.length)return false;
        const first=entries[0].date;
        const relation=(target.getUTCFullYear()-first.getUTCFullYear())*12+target.getUTCMonth()-first.getUTCMonth();
        if(relation===0)return false;
        const control=calendar.querySelector(relation<0?'.mat-calendar-previous-button':'.mat-calendar-next-button');
        if(control?.disabled||control?.getAttribute('aria-disabled')==='true')return relation<0;
        if(visible(control)&&Date.now()-calendarOperationAt>500){calendarOperationAt=Date.now();control.click();}
        return false;
    }

    function dismissLoginPrompt() {
        const pageText = normalize(document.body?.textContent);
        const choices = [
            {message: 'usa il pulsante “rifiuta”', label: 'rifiuta'},
            {message: 'iren è ancora meglio nella sua app', label: 'non adesso'}
        ];
        for (const {message, label} of choices) {
            if (!pageText.includes(message)) continue;
            const control = Array.from(document.querySelectorAll('button, [role="button"], a, span')).find(node =>
                visible(node) && !node.disabled && normalize(node.textContent) === label);
            if (!control) continue;
            if (!dismissedLoginPrompts.has(control)) {
                dismissedLoginPrompts.add(control);
                control.click();
            }
            return true;
        }
        return false;
    }

    function loginForm() {
        const email = document.querySelector('#email-o-username');
        const password = document.querySelector('#password');
        const form = email?.closest('form');
        const submit = form?.querySelector('button[type="submit"]');
        return visible(email) && visible(password) && visible(submit) && form.contains(password)
            ? {email, password, submit} : null;
    }

    window.costoLuceIrenLogin = (email, password) => {
        if (window !== window.top || location.pathname !== '/login') return false;
        const form = loginForm();
        if (!form) return false;
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        for (const [input, value] of [[form.email, email], [form.password, password]]) {
            set.call(input, value);
            input.dispatchEvent(new Event('input', {bubbles:true}));
            input.dispatchEvent(new Event('change', {bubbles:true}));
        }
        if (location.pathname !== '/login' || !form.submit.isConnected || form.submit.disabled) return false;
        form.submit.click();
        return true;
    };

    let lastPdfCandidate = '', openedPdfMenu = null, pdfRequested = false;
    const triedPdfMenus = new WeakSet();
    function tariffDocumentStep(path, data, target) {
        if (!target || path !== area + 'info-bolletta/' + encodeURIComponent(target.id)) return {state:'waiting'};
        if (lastPdfCandidate !== target.id) {
            lastPdfCandidate = target.id;
            pdfRequested = false;
            openedPdfMenu = null;
            window.costoLuceIrenExpectPdf('');
        }
        const identity = data.documentIdentity;
        if (identity?.id !== target.id) return {state:'waiting'};
        if (!identity.electrical || identity.supply !== target.supply) return {state:'tariff-other-supply'};
        const bytes = window.costoLuceIrenPdfSize();
        if (bytes > 0) return {state:'tariff-ready', bytes};
        if (pdfRequested) return {state:'waiting'};
        const select = Array.from(document.querySelectorAll('mat-select[placeholder="Azioni"]'))
            .find(node => visible(node) && !triedPdfMenus.has(node) && node.getAttribute('aria-disabled') !== 'true');
        const actions = openedPdfMenu
            ? document.querySelectorAll('[role="option"]')
            : document.querySelectorAll('button, a');
        const download = Array.from(actions).find(node => visible(node) && !node.disabled
            && node.getAttribute('aria-disabled') !== 'true'
            && [node.textContent,node.getAttribute('aria-label')].some(label =>
                ['scarica bolletta','scarica la bolletta','scarica pdf'].includes(normalize(label))));
        if (download) {
            window.costoLuceIrenExpectPdf(target.id);
            pdfRequested = true;
            download.click();
        } else if (openedPdfMenu?.getAttribute('aria-expanded') === 'true') {
            if (Array.from(actions).some(visible)) {
                openedPdfMenu.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
                openedPdfMenu = null;
            }
        } else if (select) {
            openedPdfMenu = select;
            triedPdfMenus.add(select);
            select.click();
        }
        return {state:'waiting'};
    }

    window.costoLuceIrenStep = (stage, target) => {
        const path = location.pathname.replace(/\/$/, '');
        const result = () => JSON.parse(window.costoLuceIrenSnapshot?.() || '{}');
        if (stage === 'tariff-document' && path !== '/login') return tariffDocumentStep(path, result(), target);
        if (path === '/login') {
            if (dismissLoginPrompt()) return {state:'waiting'};
            const form = loginForm();
            const text = normalize(document.querySelector('iren-login form, form')?.textContent);
            if (/credenziali inserite non sono corrette/.test(text)) return {state:'invalid-login'};
            if (/utenza è stata bloccata/.test(text)) return {state:'blocked-login'};
            return {state: form ? 'login' : 'waiting'};
        }
        if (stage === 'bills') {
            if (path !== bills) return {state:'waiting'};
            const data = result();
            const pages = data.archivePages || 0;
            const more = Array.from(document.querySelectorAll('button'))
                .find(button => visible(button) && normalize(button.textContent) === 'vedi di più' && !button.disabled);
            if (more && pages > nextRequestedAfter && !data.archiveLoading) {
                nextRequestedAfter = pages;
                more.click();
            }
            const archiveComplete = pages > 0 && !data.archiveLoading && !more
                && (data.archivePageTotal === null || pages >= data.archivePageTotal);
            return {state:'bills', data, archiveComplete};
        }
        if (path === contracts) {
            const electricalCards = Array.from(document.querySelectorAll('iren-ar-fornitura-card mat-card[role="link"]'))
                .filter(card => visible(card) && isElectric(card.querySelector('img.commodity-icon')?.alt));
            if (electricalCards.length === 1 && !selectedCard) {
                selectedCard = true;
                electricalCards[0].click();
            }
            return {state: electricalCards.length > 1 ? 'choose' : 'contracts'};
        }
        if (path.startsWith(contractPrefix)) {
            if (!selectedElectrical) return {state:'signed-in'};
            if (stage === 'tariff-supply') return {state:'consumption', supply:path.slice(contractPrefix.length)};
            const consumption = tab('consumi');
            if (consumption && consumption.getAttribute('aria-selected') !== 'true') consumption.click();
            const monthly = tab('storico consumi');
            const daily = tab('dettaglio consumi');
            const data = result();
            if (monthly && !monthlyTabOpened) {
                monthlyTabOpened = true;
                if (monthly.getAttribute('aria-selected') !== 'true') monthly.click();
            }
            if (daily && (Array.isArray(data.monthly) || stage === 'daily') && !dailyTabOpened) {
                dailyTabOpened = true;
                if (daily.getAttribute('aria-selected') !== 'true') daily.click();
            }
            const dailyHistoryComplete = Boolean(daily&&previousWeek(data));
            return {state:'consumption', supply:path.slice(contractPrefix.length), dailyAvailable: Boolean(daily), dailyHistoryComplete,data};
        }
        return {state: path.startsWith(area) || path === '/area-riservata' ? 'signed-in' : 'waiting'};
    };
})();
