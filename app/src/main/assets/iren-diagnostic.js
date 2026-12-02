(() => {
    'use strict';

    const origin = 'https://clienti.irenyou.gruppoiren.it';
    const endpoints = new Map([
        ['/v3/api/getConsumi', 'monthly'],
        ['/v3/api/contatori2g/consumi', 'daily'],
        ['/v3/api/dettaglio-bolletta', 'bill']
    ]);

    function responseKind(url, method) {
        try {
            const parsed = new URL(url, origin);
            return method.toUpperCase() === 'GET' && parsed.origin === origin
                ? endpoints.get(parsed.pathname) : undefined;
        } catch {
            return undefined;
        }
    }

    function number(value) {
        if (typeof value === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(value.trim())) {
            value = Number(value.trim().replace(',', '.'));
        }
        return Number.isFinite(value) ? value : null;
    }

    function bands(record, keys) {
        const values = keys.map(key => number(record?.[key]));
        if (!values.some(value => value !== null) || values.some(value => value !== null && value < 0)) return null;
        return values.reduce((total, value) => total + (value ?? 0), 0);
    }

    function normalizeMonthly(payload) {
        // IrenYou sends a list of year maps. Also accept a single year map.
        const groups = Array.isArray(payload?.data) ? payload.data : [payload?.data];
        const monthsByDate = new Map();
        for (const group of groups) {
            for (const entry of readMonthGroup(group)) monthsByDate.set(entry.month, entry);
        }
        return Array.from(monthsByDate.values())
            .sort((a, b) => b.month.localeCompare(a.month)).slice(0, 3);
    }

    function readMonthGroup(group) {
        return Object.entries(group || {})
            .filter(([year, months]) => /^\d{4}$/.test(year) && months && typeof months === 'object')
            .flatMap(([year, months]) => Object.entries(months).flatMap(([month, row]) => {
                if (!/^(0?[1-9]|1[0-2])$/.test(month)) return [];
                const kwh = bands(row, ['F1', 'F2', 'F3']);
                if (kwh === null) return [];
                const type = row.tipoLettura === 'Stimata' ? 'Stimata' : row.tipoLettura === 'Reale' ? 'Reale' : null;
                return [{ month: year + '-' + month.padStart(2, '0'), kwh, type }];
            }));
    }

    function normalizeDaily(payload) {
        if (payload?.status?.codice !== '000' || !Array.isArray(payload.consumi)) return [];
        const days = new Map();
        for (const row of payload.consumi) {
            const date = typeof row?.data === 'string' ? row.data.match(/^\d{4}-\d{2}-\d{2}(?=T|$)/)?.[0] : null;
            const values = ['f1', 'f2', 'f3', 'f4'].map(key => number(row?.[key]));
            if (date && values.every(value => value !== null && value >= 0)) {
                days.set(date, { date, kwh: values.reduce((sum, value) => sum + value, 0) });
            }
        }
        return Array.from(days.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-7);
    }

    function normalizeBill(payload) {
        const bill = payload?.data?.fatturaBean;
        const amount = number(bill?.importoFattura);
        if (amount === null) return null;
        const issued = typeof bill.dataEmissione === 'string'
            ? bill.dataEmissione.match(/^(\d{4}-\d{2}-\d{2}|\d{2}[/.\-]\d{2}[/.\-]\d{4})(?=T|\s|$)/)?.[0] : null;
        return {
            issued: issued || null,
            amount,
            outstanding: number(bill.importoResiduo),
            tvFee: number(payload.data.dettaglioFatturaObj?.importoAddebitoCanone)
        };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { responseKind, normalizeMonthly, normalizeDaily, normalizeBill };
    }
    if (typeof window === 'undefined' || location.origin !== origin || window !== window.top) return;

    const snapshot = {};
    const parsers = { monthly: normalizeMonthly, daily: normalizeDaily, bill: normalizeBill };
    const latestRequest = {};
    const nativeOpen = XMLHttpRequest.prototype.open;
    const nativeSend = XMLHttpRequest.prototype.send;
    const observed = new WeakMap();
    XMLHttpRequest.prototype.open = function (method, url) {
        const result = nativeOpen.apply(this, arguments);
        observed.delete(this);
        const kind = responseKind(url, method);
        if (kind) observed.set(this, kind);
        return result;
    };
    XMLHttpRequest.prototype.send = function () {
        const kind = observed.get(this);
        if (kind) {
            const request = (latestRequest[kind] || 0) + 1;
            latestRequest[kind] = request;
            delete snapshot[kind];
            this.addEventListener('loadend', () => {
                if (latestRequest[kind] !== request || this.status < 200 || this.status >= 300
                    || responseKind(this.responseURL, 'GET') !== kind) return;
                try {
                    const payload = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
                    snapshot[kind] = parsers[kind](payload);
                } catch {
                    // Ignore responses that are not usable data from the observed route.
                }
            }, { once: true });
        }
        return nativeSend.apply(this, arguments);
    };

    Object.defineProperty(window, 'costoLuceIrenSnapshot', {
        value: () => location.pathname.startsWith('/area-riservata/') ? JSON.stringify(snapshot) : '{}'
    });
})();
