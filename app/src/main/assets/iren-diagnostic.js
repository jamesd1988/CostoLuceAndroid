(() => {
    'use strict';

    const origin = 'https://clienti.irenyou.gruppoiren.it';
    const endpoints = new Map([
        ['/v3/api/getConsumi', 'monthly'],
        ['/v3/api/contatori2g/consumi', 'daily'],
        ['/v3/api/dettaglio-bolletta', 'bill'],
        ['/v3/api/archivio-bollette-p', 'invoices']
    ]);

    function responseKind(url, method) {
        try {
            const parsed = new URL(url, origin);
            if (parsed.origin !== origin) return undefined;
            const kind = endpoints.get(parsed.pathname);
            return method.toUpperCase() === (kind === 'invoices' ? 'POST' : 'GET') ? kind : undefined;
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

    function normalizeMonthly(payload, limit = 3) {
        // IrenYou sends a list of year maps. Also accept a single year map.
        const groups = Array.isArray(payload?.data) ? payload.data : [payload?.data];
        const monthsByDate = new Map();
        for (const group of groups) {
            for (const entry of readMonthGroup(group)) monthsByDate.set(entry.month, entry);
        }
        return Array.from(monthsByDate.values())
            .sort((a, b) => b.month.localeCompare(a.month)).slice(0, limit);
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

    function issuedDate(value) {
        if (typeof value !== 'string') return null;
        value = value.trim();
        const iso = value.match(/^(\d{4}-\d{2}-\d{2})(?=T|\s|$)/);
        if (iso) return iso[1];
        const local = value.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
        return local ? local[3] + '-' + local[2] + '-' + local[1] : null;
    }

    function normalizeInvoices(payload) {
        if (payload?.status?.codice !== '000' || !Array.isArray(payload.data?.fatture)) return [];
        const bills = [];
        for (const row of payload.data.fatture) {
            if (String(row?.commodity || '').toUpperCase() !== 'ELE' || row.flagMultiCommodity === 'Y') continue;
            const issued = issuedDate(row.dataEmissione);
            const amount = number(row.importoFattura);
            const id = typeof row.nome === 'string' ? row.nome : '';
            if (issued && amount !== null && id.length > 0 && id.length <= 64) bills.push({id, issued, amount});
        }
        return bills;
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { responseKind, normalizeMonthly, normalizeDaily, normalizeBill, normalizeInvoices };
    }
    if (typeof window === 'undefined' || location.origin !== origin || window !== window.top) return;

    const snapshot = {};
    const invoicesById = new Map();
    const daysByDate = new Map();
    const parsers = { monthly: payload => normalizeMonthly(payload, Infinity), daily: normalizeDaily, bill: normalizeBill, invoices: normalizeInvoices };
    const latestRequest = {};
    const nativeOpen = XMLHttpRequest.prototype.open;
    const nativeSend = XMLHttpRequest.prototype.send;
    const observed = new WeakMap();
    let tariffInvoice = '', tariffDocument = '', tariffGeneration = 0;
    window.costoLuceIrenExpectPdf = id => { tariffInvoice = id; tariffDocument = ''; tariffGeneration++; };
    window.costoLuceIrenPdfSize = () => tariffDocument.length;
    window.costoLuceIrenPdfChunk = (offset, length) => tariffDocument.slice(offset, offset + length);

    function tariffDownloadMatch(entry, body) {
        if (!entry || !tariffInvoice) return;
        const {url,method} = entry;
        const post = url.pathname === '/v3/api/downloadpdf' && method === 'POST';
        const get = url.pathname === '/v3/api/downloadpdfbpm' && method === 'GET';
        if (!post && !get) return;
        let id;
        try { id = post ? JSON.parse(body)?.codFattura : url.searchParams.get('numeroFattura'); }
        catch (_) { return; }
        if (String(id) === tariffInvoice) return tariffGeneration;
    }

    function saveTariffPdf(payload, generation) {
        if (tariffGeneration !== generation) return;
        let document;
        if (payload instanceof ArrayBuffer) {
            const bytes = new Uint8Array(payload);
            if (bytes.length > 6_000_000 || bytes.length < 5
                    || String.fromCharCode(...bytes.slice(0,5)) !== '%PDF-') return;
            let binary = '';
            for (let offset=0; offset<bytes.length; offset+=16_384)
                binary += String.fromCharCode(...bytes.subarray(offset,offset+16_384));
            document = btoa(binary);
        } else if (payload?.status?.codice === '000') {
            document = payload.data?.document;
        }
        if (typeof document === 'string' && /^JVBERi[0-3]/.test(document) && document.length <= 8_000_000)
            tariffDocument = document;
    }

    function observeTariffDownload(request, entry, body) {
        const generation = tariffDownloadMatch(entry,body);
        if (generation === undefined) return;
        request.addEventListener('loadend', () => {
            if (tariffGeneration !== generation || request.status < 200 || request.status >= 300) return;
            try {
                const destination = new URL(request.responseURL);
                if (destination.origin !== origin || destination.pathname !== entry.url.pathname) return;
                if (request.responseType === 'blob') {
                    if (request.response?.size <= 6_000_000)
                        request.response.arrayBuffer().then(pdf=>saveTariffPdf(pdf,generation)).catch(()=>{});
                    return;
                }
                if (request.responseType === 'arraybuffer') {
                    saveTariffPdf(request.response,generation);
                    return;
                }
                const response = request.responseType === 'json' ? request.response : JSON.parse(request.responseText);
                saveTariffPdf(response,generation);
            } catch (_) { /* Missing or unusable PDF. */ }
        }, {once:true});
    }

    const nativeFetch = window.fetch;
    if (typeof nativeFetch === 'function') window.fetch = function(input, options) {
        const generation = tariffGeneration;
        let url, method, body;
        try {
            url = new URL(input?.url || input, origin);
            method = String(options?.method || input?.method || 'GET').toUpperCase();
            if (tariffInvoice && url.origin === origin &&
                    ['/v3/api/downloadpdf','/v3/api/downloadpdfbpm'].includes(url.pathname)) {
                body = options?.body ?? (method==='POST' && typeof input?.clone==='function'
                    ? input.clone().text() : '');
            }
        } catch (_) { /* Leave unsupported requests to the browser. */ }
        const pending = nativeFetch.apply(this, arguments);
        if (body !== undefined) pending.then(async response => {
            const destination = new URL(response.url);
            if (!response.ok || destination.origin !== origin || destination.pathname !== url.pathname
                    || generation !== tariffGeneration || tariffDownloadMatch({url,method},await body)!==generation) return;
            const binary = /^(application\/pdf|application\/octet-stream)\b/i.test(response.headers.get('content-type')||'');
            const limit = binary ? 6_000_000 : 8_100_000;
            if (Number(response.headers.get('content-length'))>limit) return;
            const copy = response.clone();
            saveTariffPdf(binary ? await copy.arrayBuffer() : await copy.json(),generation);
        }).catch(()=>{});
        return pending;
    };

    XMLHttpRequest.prototype.open = function (method, url) {
        const result = nativeOpen.apply(this, arguments);
        observed.delete(this);
        const kind = responseKind(url, method);
        try {
            const parsed = new URL(url, origin);
            if (parsed.origin === origin) observed.set(this, {kind, url:parsed, method:method.toUpperCase()});
        } catch (_) { /* No matching request. */ }
        return result;
    };
    function matchesSupply(kind,url) {
        if (kind !== 'monthly' && kind !== 'daily') return true;
        const contractPath = location.pathname.match(/^\/area-riservata\/info-contratto\/([^/]+)\/?$/);
        const queryKey = kind === 'monthly' ? 'contractId' : 'contractNumber';
        return Boolean(contractPath) && decodeURIComponent(contractPath[1]) === url.searchParams.get(queryKey);
    }
    XMLHttpRequest.prototype.send = function () {
        const entry = observed.get(this);
        observeTariffDownload(this, entry, arguments[0]);
        if (entry?.kind) {
            const {kind,url} = entry;
            if (!matchesSupply(kind,url)) return nativeSend.apply(this, arguments);
            const request = (latestRequest[kind] || 0) + 1;
            latestRequest[kind] = request;
            if (kind === 'invoices') snapshot.archiveLoading = true;
            else if (kind === 'daily') snapshot.dailyLoading = true;
            else {
                delete snapshot[kind];
                if (kind === 'bill') delete snapshot.documentIdentity;
            }
            this.addEventListener('loadend', () => {
                if (latestRequest[kind] !== request) return;
                if (kind === 'invoices') snapshot.archiveLoading = false;
                if (kind === 'daily') snapshot.dailyLoading = false;
                if (this.status < 200 || this.status >= 300
                    || responseKind(this.responseURL, kind === 'invoices' ? 'POST' : 'GET') !== kind) return;
                if (!matchesSupply(kind,url)) return;
                try {
                    const payload = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
                    if (kind === 'daily') {
                        const week = url.searchParams.get('startDate');
                        if (/^20\d{2}-\d{1,2}-\d{1,2}$/.test(week || '')) {
                            const [year, month, day] = week.split('-').map(Number);
                            snapshot.dailyWeek = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
                        }
                        if (payload?.status?.codice === '000') {
                            for (const day of normalizeDaily(payload)) daysByDate.set(day.date, day);
                            snapshot.daily = Array.from(daysByDate.values());
                        }
                        return;
                    }
                    if (kind !== 'invoices') {
                        snapshot[kind] = parsers[kind](payload);
                        if (kind === 'bill') {
                            const bill = payload?.data?.fatturaBean;
                            snapshot.documentIdentity = bill ? {
                                id: String(bill.nome || ''),
                                supply: String(bill.idFornituraDwh || ''),
                                electrical: String(bill.commodity || '').toUpperCase() === 'ELE'
                                    && bill.flagMultiCommodity !== 'Y'
                            } : null;
                        }
                        return;
                    }
                    if (payload?.status?.codice !== '000' || !Array.isArray(payload.data?.fatture)) return;
                    for (const invoice of normalizeInvoices(payload)) invoicesById.set(invoice.id, invoice);
                    snapshot.invoices = Array.from(invoicesById.values());
                    snapshot.archivePages = (snapshot.archivePages || 0) + 1;
                    const count = Number(payload.data.pageTotal);
                    snapshot.archivePageTotal = Number.isSafeInteger(count) && count >= 0 ? count : null;
                } catch {
                    // Ignore responses that are not usable data from the observed route.
                }
            }, { once: true });
        }
        return nativeSend.apply(this, arguments);
    };

    Object.defineProperty(window, 'costoLuceIrenSnapshot', {
        value: () => {
            if (!location.pathname.startsWith('/area-riservata/')) return '{}';
            const view = location.pathname === '/area-riservata/spese' ? 'invoices' : null;
            return JSON.stringify({...snapshot, view});
        }
    });
})();
