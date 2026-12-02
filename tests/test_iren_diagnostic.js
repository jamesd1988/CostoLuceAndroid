'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../app/src/main/assets/iren-diagnostic.js'), 'utf8');
const { responseKind, normalizeMonthly, normalizeDaily, normalizeBill, normalizeInvoices } = require('../app/src/main/assets/iren-diagnostic');

assert.equal(responseKind('/v3/api/getConsumi?contractId=test', 'GET'), 'monthly');
assert.equal(responseKind('https://other.invalid/v3/api/getConsumi', 'GET'), undefined);
assert.equal(responseKind('/v3/api/getConsumi', 'POST'), undefined);
assert.equal(responseKind('/v3/api/contatori2g/consumi-extra', 'GET'), undefined);
assert.equal(responseKind('/v3/api/login', 'GET'), undefined);
assert.equal(responseKind('/v3/api/archivio-bollette-p', 'POST'), 'invoices');
assert.equal(responseKind('/v3/api/archivio-bollette-p', 'GET'), undefined);

const month = {status: {codice: '000'}, data: [
    {2025: {12: {F1: '100', tipoLettura: 'Reale'}}},
    {2026: {9: {F1: '10,5', F2: '', F3: '2', tipoLettura: 'Reale'},
        10: {F1: '0', tipoLettura: 'Stimata'}, 11: {F1: ''}}}
]};
assert.deepEqual(normalizeMonthly(month), [
    {month: '2026-10', kwh: 0, type: 'Stimata'},
    {month: '2026-09', kwh: 12.5, type: 'Reale'},
    {month: '2025-12', kwh: 100, type: 'Reale'}
]);

assert.deepEqual(normalizeMonthly({data: month.data[1]}), normalizeMonthly(month).slice(0, 2));
assert.deepEqual(normalizeMonthly({data: []}), []);

const days = {status: {codice: '000'}, consumi: [
    {data: '2026-10-25T00:00:00.000+00:00', f1: 0, f2: 2, f3: 1.5, f4: 0.25},
    {data: '2026-10-23', f1: 0, f2: 0, f3: 0, f4: 0},
    {data: '2026-10-24', f1: 3}
]};
assert.deepEqual(normalizeDaily(days), [
    {date: '2026-10-23', kwh: 0}, {date: '2026-10-25', kwh: 3.75}
]);
assert.deepEqual(normalizeDaily({...days, status: {codice: '001'}}), []);

const bill = {data: {fatturaBean: {dataEmissione: '2026-11-20T00:00:00Z', importoFattura: 105.5, importoResiduo: 0},
    dettaglioFatturaObj: {importoAddebitoCanone: 9}}};
assert.deepEqual(normalizeBill(bill), {issued: '2026-11-20', amount: 105.5, outstanding: 0, tvFee: 9});
assert.equal(normalizeBill({data: {fatturaBean: {importoFattura: 101}}}).tvFee, null);
assert.equal(normalizeBill({data: {fatturaBean: {importoResiduo: 0}}}), null);

const archive = {status: {codice: '000'}, data: {fatture: [
    {commodity: 'ELE', nome: 'fake-1', dataEmissione: '05.11.2026', importoFattura: 105.5, importoResiduo: 0},
    {commodity: 'GAS', nome: 'fake-2', dataEmissione: '05.11.2026', importoFattura: 70},
    {commodity: 'ELE', flagMultiCommodity: 'Y', nome: 'fake-3', dataEmissione: '05.11.2026', importoFattura: 80}
]}};
assert.deepEqual(normalizeInvoices(archive), [{id: 'fake-1', issued: '2026-11-05', amount: 105.5}]);

class FakeRequest extends EventTarget {
    open(method, url) { this.responseURL = new URL(url, location.origin).href; }
    send() {}
    complete(payload, status = 200) {
        this.status = status;
        this.responseText = JSON.stringify(payload);
        this.dispatchEvent(new Event('loadend'));
    }
}

const location = {origin: 'https://clienti.irenyou.gruppoiren.it', pathname: '/area-riservata/info-contratto/test'};
const browser = {window: {}, location, XMLHttpRequest: FakeRequest, URL};
browser.window.top = browser.window;
vm.runInNewContext(source, browser);

function request(url, method = 'GET') {
    const xhr = new FakeRequest();
    xhr.open(method, url);
    xhr.send();
    return xhr;
}
function snapshot() { return JSON.parse(browser.window.costoLuceIrenSnapshot()); }
request('/v3/api/login').complete({password: 'fixture'});
assert.deepEqual(snapshot(), {view: null});
request('/v3/api/getConsumi').complete(month);
assert.equal(snapshot().monthly[1].kwh, 12.5);
const earlier = request('/v3/api/contatori2g/consumi');
request('/v3/api/contatori2g/consumi').complete(days);
earlier.complete({status: {codice: '000'}, consumi: []});
assert.equal(snapshot().daily.length, 2);
request('/v3/api/dettaglio-bolletta').complete(bill);
assert.equal(snapshot().bill.amount, 105.5);
request('/v3/api/dettaglio-bolletta').complete(bill, 401);
assert.equal(snapshot().bill, undefined);
location.pathname = '/login';
assert.deepEqual(snapshot(), {});
console.log('Diagnostica IREN: risposte, assenze e richieste concorrenti verificate.');
