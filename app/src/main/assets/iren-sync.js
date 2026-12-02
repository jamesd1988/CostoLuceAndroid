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
        setTimeout(() => {
            if (location.pathname === '/login' && form.submit.isConnected && !form.submit.disabled) form.submit.click();
        }, 120);
        return true;
    };

    window.costoLuceIrenStep = stage => {
        const path = location.pathname.replace(/\/$/, '');
        const result = () => JSON.parse(window.costoLuceIrenSnapshot?.() || '{}');
        if (path === '/login') return {state: loginForm() ? 'login' : 'waiting'};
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
            return {state:'consumption', supply:path.slice(contractPrefix.length), dailyAvailable: Boolean(daily), data};
        }
        return {state: path.startsWith(area) || path === '/area-riservata' ? 'signed-in' : 'waiting'};
    };
})();
