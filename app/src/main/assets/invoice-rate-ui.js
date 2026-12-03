(() => {
    'use strict';
    const storageKey = () => irenSelected ? 'costoluce_rates_iren_v1' : 'costoluce_rates_v1';
    const backupKey = () => storageKey() + '_before_pdf';

    function showSource() {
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
        if (invoiceRateMonth) showImportedRows();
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

    window.refreshInvoiceRateSource = showSource;
    window.applyInvoiceTariffs = plan => {
        const provider = irenSelected ? 'iren' : 'enel';
        if (!plan || plan.provider !== provider) return 'La fornitura attiva è cambiata.';
        if (invoiceRateMonth && plan.month < invoiceRateMonth) return 'Le tariffe salvate provengono da una bolletta più recente.';
        try {
            const previous = {...serializedRates(), _confirmed: irenPriceReady};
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
                rates._meta[key].enabled = Object.prototype.hasOwnProperty.call(values,key);
            }
            if (!invoiceRateMonth) localStorage.setItem(backupKey(), JSON.stringify(previous));
            persist(rates);
            activate(rates);
            return 'Tariffe aggiornate. ' + (customKeys.length + Object.keys(values).length)
                + ' voci salvate in Tariffe e applicate alle stime.';
        } catch (_) {
            return 'Impossibile salvare le tariffe della bolletta.';
        }
    };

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
