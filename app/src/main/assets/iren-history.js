/* Adapt the IrenYou archive to the same chart model used by Enel. */
(function (scope) {
    'use strict';
    function adapt(snapshot, today) {
        const months = new Map();
        const now = today.getFullYear() * 12 + today.getMonth() + 1;
        const valid = value => Number.isFinite(value) && value >= 0;
        function readMonth(iso) {
            if (typeof iso !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(iso)) return null;
            const [year, month] = iso.split('-').map(Number);
            return year * 12 + month <= now ? {year, month} : null;
        }
        for (const row of snapshot.monthly || []) {
            const period = readMonth(row.month);
            if (!period || !valid(row.kwh)) continue;
            const current = period.year * 12 + period.month === now;
            months.set(row.month,{...period,kwh:row.kwh,available:true,
                source:'iren',reading:row.type,partial:current || row.type !== 'Reale',daily:[]});
        }
        for (const row of snapshot.daily || []) {
            if (typeof row.date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(row.date) || !valid(row.kwh)) continue;
            const key = row.date.slice(0,7), period = readMonth(key), day = Number(row.date.slice(8));
            if (!period || day < 1 || day > new Date(period.year,period.month,0).getDate()) continue;
            if (period.year * 12 + period.month === now && day > today.getDate()) continue;
            if (!months.has(key)) months.set(key,{...period,kwh:0,available:true,source:'iren',partial:true,dailyOnly:true,daily:[]});
            const month = months.get(key);
            if (month.daily.some(entry=>entry.day===day)) continue;
            month.daily.push({day,kwh:row.kwh,source:'iren',published:true,complete:false});
            if (month.dailyOnly) month.kwh += row.kwh;
        }
        const archive = (snapshot.invoices || []).flatMap(row => {
            if (typeof row.issued !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(row.issued) || !Number.isFinite(row.amount)) return [];
            const [year,month,day] = row.issued.split('-').map(Number);
            if (month<1 || month>12 || day<1 || day>new Date(year,month,0).getDate()) return [];
            const label = new Intl.DateTimeFormat('it-IT',{day:'numeric',month:'short'}).format(new Date(year,month-1,day));
            return [{year,month,label,years:String(year),value:row.amount,available:true,partial:false,status:'issued-date',issued:row.issued}];
        }).sort((a,b)=>a.issued.localeCompare(b.issued));
        return { history: Array.from(months.values()), archive };
    }

    if (typeof module === 'object' && module.exports) module.exports = {adapt};
    if (typeof document === 'undefined') return;

    let updatedAt = 0;
    scope.buildIrenWidgetState = (today = new Date()) => {
        const period = selectedPeriod(months, today);
        const first = period[0], last = period[period.length - 1];
        const dateKey = ({year, month}) => year + '-' + String(month).padStart(2, '0');
        const usage = calculateCurrentBillProjection(today, true);
        const forecast = calculateCurrentBillProjection(today);
        const chart = (rows, key) => rows.slice(-4).map(row => ({
            year: row.year, month: row.month, endYear: row.endYear, label: row.label,
            available: row.available && Number.isFinite(row[key]), irenValue: row[key],
            partial: Boolean(row.partial), status: row.status === 'issued-date' ? 'issued' : row.status
        }));
        return {
            updatedAt, first: dateKey(first), last: dateKey(last),
            period: period.map(row => italianMonth(row.year, row.month)).join(' + '),
            kwh: byId('kwh').value === '' ? null : Number(byId('kwh').value),
            cost: irenPriceReady && byId('kwh').value !== '' ? lastCalculatedCost : null,
            projectedKwh: usage.available ? usage.kwh : null,
            projectedCost: forecast.available ? forecast.value : null,
            forecastNote: usage.available ? 'Proiezione basata su sette giorni pubblicati da IrenYou.' : usage.reason,
            kwhRows: chart(monthlyHistory(today), 'kwh'),
            eurRows: chart(monthlyEuroHistory(today), 'value'),
            billRows: chart(irenArchive.concat(billingHistory(today).slice(-1)), 'value')
        };
    };

    scope.onIrenNative = (active,snapshot) => {
        const changed = irenSelected !== active;
        if (changed) {
            historyRows = []; issuedInvoices = [];
            byId('kwh').value = ''; lastEnelImport = false; lastEnelMonthly = [];
            hasWidgetInput = false; widgetSource = 'manuale'; widgetPeriod = '';
            lastWidgetSyncUrl = '';
        }
        if (changed && active) {
            enelRatesState = {rates:serializedRates(), months, billingAnchor};
            let saved = {};
            try {
                saved = JSON.parse(localStorage.getItem('costoluce_rates_iren_v1') || '{}');
                irenPriceReady = localStorage.getItem('costoluce_iren_prices_confirmed') === '1';
            } catch (_) { irenPriceReady = false; }
            tariffs = {...initial};
            for (const key of Object.keys(initial)) if (Number.isFinite(saved?.[key])) tariffs[key] = saved[key];
            loadRateMeta(saved?._meta); loadCustomRates(saved?._custom);
            invoiceRateMonth = saved?._invoiceMonth || '';
            if (typeof saved?._resident === 'boolean') byId('resident').checked = saved._resident;
        }
        irenSelected = active;
        updatedAt = active ? (snapshot.updatedAt || 0) : 0;
        if (changed && active) {
            const count = Number(localStorage.getItem('costoluce_months_iren_v1'));
            const anchor = Number(localStorage.getItem('costoluce_anchor_iren_v1'));
            setMonths([1,2,3].includes(count)?count:1, anchor>=1&&anchor<=12?anchor:1);
        } else if (changed && enelRatesState) {
            const saved = enelRatesState.rates;
            tariffs = {...initial};
            for (const key of Object.keys(initial)) if (Number.isFinite(saved[key])) tariffs[key] = saved[key];
            loadRateMeta(saved._meta); loadCustomRates(saved._custom);
            invoiceRateMonth = saved._invoiceMonth || '';
            if (typeof saved._resident === 'boolean') byId('resident').checked = saved._resident;
            setMonths(enelRatesState.months,enelRatesState.billingAnchor);
            enelRatesState = null;
        }
        byId('irenRateSetup').hidden = !active;
        byId('irenRateStatus').textContent = irenPriceReady ? 'Tariffe IREN confermate per le stime.' : '';
        if (changed) {
            rateRowsExpanded = Boolean(invoiceRateMonth);
            fillRates();
        }
        if (typeof scope.refreshInvoiceRateSource === 'function') scope.refreshInvoiceRateSource();
        document.querySelector('#openAccountSettings small').textContent = 'Gestore selezionato · ' + (active?'IREN':'Enel');
        if (typeof scope.setIrenSyncMode === 'function') scope.setIrenSyncMode(active, snapshot.updatedAt || 0);
        if (!active && !changed) return;
        if (active) {
            const model = adapt(snapshot,new Date());
            historyRows = model.history;
            irenArchive = model.archive;
        }
        recalc();
        if (typeof renderConsumptionDetails === 'function' && !byId('page-consumption').hidden) renderConsumptionDetails();
        if (typeof renderDailyMonth === 'function' && !byId('page-daily').hidden) renderDailyMonth();
    };
})(typeof window === 'object' ? window : globalThis);
