(() => {
    'use strict';
    const storageKey = () => irenSelected ? 'costoluce_rates_iren_v1' : 'costoluce_rates_v1';
    const backupKey = () => storageKey() + '_before_pdf';
    const activeProvider = () => irenSelected ? 'iren' : 'enel';
    let draft = null;

    function showSource() {
        if (draft && draft.provider !== activeProvider()) closeTariffPanel();
        byId('invoiceRateSource').textContent = invoiceRateMonth
            ? 'Tariffe in uso dalla bolletta di ' + italianMonth(Number(invoiceRateMonth.slice(0,4)), Number(invoiceRateMonth.slice(5,7)))
            : '';
        byId('restoreInvoiceRates').hidden = !invoiceRateMonth || !localStorage.getItem(backupKey());
    }

    function showImportedRows() {
        rateFilter = 'all';
        rateRowsExpanded = true;
        try { localStorage.setItem('costoluce_rate_filter_v2', rateFilter); } catch (_) {}
    }

    function activate(rates) {
        tariffs = {...initial};
        for (const key of Object.keys(initial)) tariffs[key] = rates[key];
        loadRateMeta(rates._meta);
        loadCustomRates(rates._custom);
        rateUndo = null;
        saveRateUndo();
        invoiceRateMonth = rates._invoiceMonth || '';
        if (invoiceRateMonth && rateFilter!=='summary') showImportedRows();
        byId('resident').checked = rates._resident;
        if (irenSelected) {
            irenPriceReady = rates._confirmed;
            byId('irenRateStatus').textContent = irenPriceReady ? 'Tariffe IREN pronte per le stime.' : '';
        }
        fillRates();
        recalc();
        showSource();
    }

    function persist(rates) {
        localStorage.setItem(storageKey(), JSON.stringify(rates));
        if (irenSelected) localStorage.setItem('costoluce_iren_prices_confirmed', rates._confirmed ? '1' : '0');
        else localStorage.setItem('costoluce_resident_v1', rates._resident ? '1' : '0');
    }

    function currentRates() {
        return {...serializedRates(), _confirmed: irenPriceReady};
    }

    function proposedRates(plan, previous) {
        const rates = {
            _invoiceMonth: plan.month,
            _resident: typeof plan.resident === 'boolean' ? plan.resident : previous._resident,
            _confirmed: true,
            _meta: defaultRateMeta(),
            _custom: plan.rows.map((row, i) => ({...row, id:'custom_pdf_' + i}))
        };
        const values = {energy:plan.energy, excise:plan.excise, vat:plan.vat};
        for (const key of Object.keys(initial)) {
            rates[key] = values[key] ?? 0;
            rates._meta[key].enabled = Object.prototype.hasOwnProperty.call(values, key);
        }
        return rates;
    }

    function comparisonRows(rates) {
        const rows = [...Object.keys(initial).filter(key => rates._meta[key].enabled).map(key => ({
            ...rates._meta[key], key, value:rates[key]
        })), ...rates._custom];
        return rows.map(({key,name,type,value}) => {
            const unit = type === 'fixed' ? '€/mese' : type === 'percent' ? '%' : '€/kWh';
            const label = normalizedOfferName(name);
            const alias = type === 'fixed' && billFixedRows.find(row => row.aliases.includes(label));
            const identity = ['energy','excise','vat','losses'].includes(key) ? key : (alias ? alias.id : label);
            return {name,unit,value,identity:identity + '|' + unit};
        });
    }

    const price = new Intl.NumberFormat('it-IT', {maximumFractionDigits:8});

    function renderComparison(previous, proposed) {
        const body = byId('invoicePreviewRows');
        body.replaceChildren();
        const current = comparisonRows(previous), next = comparisonRows(proposed);
        const unmatched = new Set(current);

        function append(before, after, label, name, changed) {
            const row = document.createElement('tr');
            const heading = document.createElement('th');
            heading.scope = 'row';
            heading.textContent = name;
            row.appendChild(heading);
            for (const entry of [before, after]) {
                const cell = document.createElement('td');
                const value = document.createElement('strong');
                value.textContent = entry ? (typeof entry.value === 'number' ? price.format(entry.value) : entry.value) : '—';
                cell.appendChild(value);
                if (entry?.unit) {
                    const unit = document.createElement('small');
                    unit.textContent = entry.unit;
                    cell.appendChild(unit);
                }
                row.appendChild(cell);
            }
            const status = document.createElement('small');
            row.lastChild.className = 'invoice-value-' + changed;
            status.textContent = label;
            row.lastChild.appendChild(status);
            body.appendChild(row);
        }

        for (const after of next) {
            const candidates = current.filter(row => row.identity === after.identity);
            const before = candidates.length === 1 && next.filter(row => row.identity === after.identity).length === 1
                ? candidates[0] : null;
            if (before) unmatched.delete(before);
            const samePrice = before?.value === after.value;
            const sameName = before?.name === after.name;
            append(before, after, !before ? 'Nuova' : !samePrice ? 'Aggiornata' : sameName ? 'Invariata' : 'Nome aggiornato',
                before && !sameName ? before.name + ' → ' + after.name : after.name,
                !before ? 'added' : samePrice && sameName ? 'same' : 'changed');
        }
        for (const before of unmatched) append(before, null, 'Rimossa', before.name, 'changed');
        if (previous._resident !== proposed._resident) {
            const state = rates => ({value:rates._resident ? 'Attiva' : 'Disattiva'});
            append(state(previous), state(proposed), 'Aggiornata', 'Agevolazione accisa', 'changed');
        }
        byId('invoicePreviewPeriod').textContent = (irenSelected ? 'IREN' : 'Enel') + ' · '
            + italianMonth(Number(proposed._invoiceMonth.slice(0,4)), Number(proposed._invoiceMonth.slice(5,7)));
    }

    window.refreshInvoiceRateSource = showSource;
    window.discardInvoiceTariffPreview = () => { draft = null; };
    window.previewInvoiceTariffs = plan => {
        if (!plan || plan.provider !== activeProvider()) return 'La fornitura attiva è cambiata.';
        if (invoiceRateMonth && plan.month < invoiceRateMonth) return 'Le tariffe salvate provengono da una bolletta più recente.';
        if (byId('page-rates').hidden) showView('rates');
        const previous = currentRates(), proposed = proposedRates(plan,previous);
        renderComparison(previous,proposed);
        byId('invoicePreviewNotice').textContent = '';
        draft = {provider:plan.provider, plan, previous, proposed};
        openTariffPanel('invoice-preview');
        return '';
    };

    byId('applyInvoiceTariffs').addEventListener('click', () => {
        if (!draft || draft.provider !== activeProvider()) return;
        const previous = currentRates();
        if (previous._invoiceMonth && draft.plan.month < previous._invoiceMonth) {
            byId('invoicePreviewNotice').textContent = 'Le tariffe salvate provengono da una bolletta più recente.';
            return;
        }
        if (JSON.stringify(previous) !== JSON.stringify(draft.previous)) {
            draft.previous = previous;
            draft.proposed = proposedRates(draft.plan,previous);
            renderComparison(previous,draft.proposed);
            byId('invoicePreviewNotice').textContent = 'Le tariffe attuali sono cambiate. Ricontrolla il confronto prima di applicare.';
            return;
        }
        try {
            if (!invoiceRateMonth) localStorage.setItem(backupKey(), JSON.stringify(previous));
            persist(draft.proposed);
            activate(draft.proposed);
            closeTariffPanel();
            const status = 'Tariffe aggiornate. ' + (customKeys.length + 3)
                + ' voci salvate in Tariffe e applicate alle stime.';
            byId('tariffPdfStatus').textContent = status;
            byId('rateStatus').textContent = status;
        } catch (_) {
            byId('invoicePreviewNotice').textContent = 'Impossibile salvare le tariffe della bolletta.';
        }
    });

    byId('restoreInvoiceRates').addEventListener('click', () => {
        try {
            const previous = JSON.parse(localStorage.getItem(backupKey()) || 'null');
            if (!previous) return;
            persist(previous);
            activate(previous);
        } catch (_) {
            byId('invoiceRateSource').textContent = 'Impossibile ripristinare le tariffe.';
        }
    });
    showSource();
})();
