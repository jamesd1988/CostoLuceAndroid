/* Dashboard for IrenYou snapshots. Enel continues to use its existing history. */
(() => {
    'use strict';
    const consumption = 'monthly';
    const labels = { monthly: 'kWh', daily: 'Giorni', invoices: 'Bollette' };
    const number = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });
    const money = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
    const monthDate = new Intl.DateTimeFormat('it-IT', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const fullDate = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeZone: 'UTC' });
    let mode = consumption;
    let snapshot = {};
    let selected = false;

    const create = (tag, className, value) => {
        const node = document.createElement(tag);
        node.className = className;
        if (value) node.textContent = value;
        return node;
    };
    const panel = create('div', 'iren-dashboard');
    const sync = create('section', 'sync-bar');
    const copy = create('div', 'sync-copy');
    copy.append(create('span', 'sync-kicker', 'DATI IREN'));
    const updated = create('div', 'sync-line');
    copy.append(updated);
    const refresh = create('a', 'mainbtn', 'Aggiorna');
    refresh.href = 'costoluce://iren-sync';
    sync.append(copy, refresh);
    const card = create('section', 'card history-card');
    const heading = create('div', 'chart-heading');
    const title = create('strong', '', 'IrenYou');
    const tabs = create('div', 'mini-seg');
    const controls = {};
    for (const [key, label] of Object.entries(labels)) {
        const button = create('button', '', label);
        button.type = 'button';
        button.addEventListener('click', () => { mode = key; render(); });
        controls[key] = button;
        tabs.append(button);
    }
    heading.append(title, tabs);
    const notes = create('p', 'chart-note');
    const plot = create('div', 'history-viewport iren-plot');
    plot.tabIndex = 0;
    plot.setAttribute('role', 'region');
    plot.setAttribute('aria-label', 'Grafico IREN scorrevole');
    const chart = create('div', 'history-chart');
    const empty = create('p', 'chart-note');
    plot.append(chart);
    card.append(heading, plot, empty, notes);
    panel.append(sync, card);

    function render() {
        const bills = mode === 'invoices';
        const rows = Array.isArray(snapshot[mode]) ? snapshot[mode].slice() : [];
        const dateOf = row => bills ? row.issued : mode === 'daily' ? row.date : row.month + '-01';
        rows.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
        const amountOf = row => bills ? row.amount : row.kwh;
        const max = Math.max(1, ...rows.map(row => Math.abs(amountOf(row))));
        updated.textContent = snapshot.updatedAt
            ? 'Aggiornati il ' + new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short' }).format(snapshot.updatedAt)
            : 'Nessuna sincronizzazione';
        for (const [key, button] of Object.entries(controls)) {
            button.classList.toggle('active', mode === key);
            button.setAttribute('aria-pressed', String(mode === key));
        }
        notes.textContent = bills
            ? 'Importo originale da IrenYou per data di emissione, inclusi eventuali addebiti presenti in fattura.'
            : mode === 'daily' ? 'Letture della settimana selezionata in IrenYou.' : 'Consumi mensili riportati da IrenYou.';
        empty.textContent = 'Tocca Aggiorna e apri ' + (bills ? 'Bollette' : mode === 'daily' ? 'Dettaglio consumi' : 'Storico consumi') + ' in IrenYou.';
        empty.hidden = rows.length > 0;
        plot.hidden = rows.length === 0;
        chart.replaceChildren();
        chart.style.width = 'calc(' + Math.max(1, rows.length / 4) * 100 + '%)';
        for (const row of rows) {
            const amount = amountOf(row);
            const date = new Date(dateOf(row) + 'T00:00:00Z');
            const col = create('div', 'history-col' + (row.type === 'Stimata' ? ' current' : ''));
            const track = create('div', 'history-track');
            track.append(create('strong', '', bills ? money.format(amount) : number.format(amount) + ' kWh'));
            const bar = create('div', 'history-bar');
            bar.style.height = Math.abs(amount) / max * 115 + 'px';
            if (amount < 0) bar.classList.add('iren-credit');
            track.append(bar);
            const period = create('span', 'history-label', (mode === 'monthly' ? monthDate : fullDate).format(date));
            const status = create('small', 'history-status', bills ? (amount < 0 ? 'Credito' : 'Fatturata') : (row.type || ''));
            col.append(track, period, status);
            chart.append(col);
        }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { plot.scrollLeft = plot.scrollWidth; });
    }

    function showForView(view) {
        if (!selected || (view !== 'home' && view !== 'consumption')) return;
        byId('page-' + view).prepend(panel);
        if (view === 'consumption' && mode === 'invoices') mode = consumption;
        render();
    }

    window.onIrenNative = (active, data) => {
        const changed = selected !== active;
        const imported = active && data && data.updatedAt !== snapshot.updatedAt;
        selected = active;
        snapshot = data || {};
        document.body.classList.toggle('iren-selected', active);
        const accountSubtitle = document.querySelector('#openAccountSettings small');
        accountSubtitle.textContent = active ? 'Gestore selezionato · IREN' : 'Gestore selezionato · Enel';
        if (changed) mode = consumption;
        if (imported && Object.prototype.hasOwnProperty.call(labels, snapshot.view)) mode = snapshot.view;
        if (!byId('page-home').hidden) showForView('home');
        else if (!byId('page-consumption').hidden) showForView('consumption');
    };
    window.showIrenForView = showForView;
})();
