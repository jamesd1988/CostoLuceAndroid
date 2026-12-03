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

function request(url, method = 'GET', body) {
    const xhr = new FakeRequest();
    xhr.open(method, url);
    xhr.send(body);
    return xhr;
}
function snapshot() { return JSON.parse(browser.window.costoLuceIrenSnapshot()); }
request('/v3/api/login').complete({password: 'fixture'});
assert.deepEqual(snapshot(), {view: null});
request('/v3/api/getConsumi?contractId=test').complete(month);
assert.equal(snapshot().monthly[1].kwh, 12.5);
request('/v3/api/getConsumi?contractId=other').complete(month);
assert.equal(snapshot().monthly[1].kwh, 12.5);
request('/v3/api/getConsumi?contractId=test').complete(month);
const earlier = request('/v3/api/contatori2g/consumi?contractNumber=test');
request('/v3/api/contatori2g/consumi?contractNumber=test').complete(days);
earlier.complete({status: {codice: '000'}, consumi: []});
assert.equal(snapshot().daily.length, 2);
request('/v3/api/dettaglio-bolletta').complete(bill);
assert.equal(snapshot().bill.amount, 105.5);
request('/v3/api/dettaglio-bolletta').complete(bill, 401);
assert.equal(snapshot().bill, undefined);
assert.equal(snapshot().documentIdentity, undefined);
const pdfDocument = Buffer.from('%PDF-fixture').toString('base64');
const pdfResponse = {status:{codice:'000'},data:{document:pdfDocument}};
browser.window.costoLuceIrenExpectPdf('fixture-invoice');
request('/v3/api/downloadpdf','POST',JSON.stringify({codFattura:'other-invoice'})).complete(pdfResponse);
assert.equal(browser.window.costoLuceIrenPdfSize(),0);
request('/v3/api/downloadpdf','POST',JSON.stringify({codFattura:'fixture-invoice'})).complete(pdfResponse);
assert.equal(browser.window.costoLuceIrenPdfSize(),pdfDocument.length);
assert.equal(browser.window.costoLuceIrenPdfChunk(0,7),pdfDocument.slice(0,7));
browser.window.costoLuceIrenExpectPdf('fixture-invoice');
request('/v3/api/downloadpdfbpm?numeroFattura=fixture-invoice').complete(pdfResponse,403);
assert.equal(browser.window.costoLuceIrenPdfSize(),0);
request('/v3/api/downloadpdfbpm?numeroFattura=fixture-invoice').complete(pdfResponse);
assert.equal(browser.window.costoLuceIrenPdfSize(),pdfDocument.length);
assert.equal(JSON.stringify(snapshot()).includes(pdfDocument),false);
location.pathname = '/login';
assert.deepEqual(snapshot(), {});

async function checkPdfFetch() {
    const bytes = new TextEncoder().encode('%PDF-fixture').buffer;
    const fetchBrowser = {window:{},location:{...location,pathname:'/area-riservata/info-bolletta/test'},
        XMLHttpRequest:class {open(){} send(){}},URL,ArrayBuffer,btoa};
    fetchBrowser.window.top=fetchBrowser.window;
    fetchBrowser.window.fetch=async url=>({
        url:new URL(url,location.origin).href,ok:true,headers:new Headers({'content-type':'application/pdf'}),
        clone:()=>({arrayBuffer:async()=>bytes})
    });
    vm.runInNewContext(source,fetchBrowser);
    const portal=fetchBrowser.window;
    portal.costoLuceIrenExpectPdf('fixture-invoice');
    await portal.fetch('/v3/api/downloadpdfbpm?numeroFattura=wrong-invoice');
    await new Promise(setImmediate);
    assert.equal(portal.costoLuceIrenPdfSize(),0);
    await portal.fetch('/v3/api/downloadpdfbpm?numeroFattura=fixture-invoice');
    await new Promise(setImmediate);
    assert.equal(portal.costoLuceIrenPdfChunk(0,pdfDocument.length),pdfDocument);
    const request=portal.fetch('/v3/api/downloadpdfbpm?numeroFattura=fixture-invoice');
    portal.costoLuceIrenExpectPdf('other-invoice');
    await request;
    await new Promise(setImmediate);
    assert.equal(portal.costoLuceIrenPdfSize(),0);
}
checkPdfFetch().then(()=>console.log('Download IREN: PDF binario, fattura attesa e risposte tardive verificati.'))
    .catch(error=>{console.error(error);process.exitCode=1;});

const autoSource = fs.readFileSync(require.resolve('../app/src/main/assets/iren-sync.js'), 'utf8');
const autoLocation = {pathname: '/login'};
let submitted = 0;
let clickListener;
class NodeFixture {
    constructor(textContent = '') {
        this.textContent = textContent;
        this.isConnected = true;
    }
    getClientRects() { return [1]; }
    dispatchEvent() {}
    closest() { return this.parent; }
    querySelector() { return this.child; }
    getAttribute(name) { return this[name]; }
}
class InputFixture extends NodeFixture {
    set value(value) { this.current = value; }
}
const email = new InputFixture();
const password = new InputFixture();
const submit = {getClientRects: () => [1], isConnected: true, click: () => submitted++};
const form = {querySelector: () => submit, contains: value => value === password};
email.parent = form;
const light = new NodeFixture();
light.child = {alt: 'Fornitura Luce'};
light.parent = light;
light.click = () => {
    clickListener({target: light});
    autoLocation.pathname = '/area-riservata/info-contratto/test-fixture';
};
const gas = new NodeFixture();
gas.child = {alt: 'Fornitura Gas'};
gas.click = () => assert.fail('gas selected');
let cards = [gas, light];
let dailyClicks = 0;
let nextPageClicks = 0;
let archiveControls = [];
let loginControls = [];
let weekCalendar = null;
const dailyTab = new NodeFixture('Dettaglio consumi');
dailyTab.click = () => dailyClicks++;
const otherTab = new NodeFixture('Consumi');
otherTab.setAttribute = () => {};
otherTab['aria-selected'] = 'true';
const monthlyTab = new NodeFixture('Storico consumi');
monthlyTab['aria-selected'] = 'true';
const fakeDom = {
    addEventListener: (event, listener) => { clickListener = listener; },
    querySelector: selector => selector === 'mat-datepicker-content mat-calendar' ? weekCalendar : selector === '#password' ? password : selector.startsWith('iren-login') ? form : email,
    querySelectorAll: selector => selector === '[role="tab"]' ? [otherTab, monthlyTab, dailyTab]
        : selector === 'button' ? archiveControls
        : selector.startsWith('button,') ? loginControls : cards
};
let autoData = {monthly:[{month:'2026-10',kwh:123}]};
const autoWindow = {costoLuceIrenSnapshot: () => JSON.stringify(autoData)};
autoWindow.top = autoWindow;
vm.runInNewContext(autoSource, {
    window: autoWindow, location: autoLocation, document: fakeDom, HTMLInputElement: InputFixture,
    Event, KeyboardEvent: Event, Element: NodeFixture, setTimeout: fn => fn()
});
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'login');
assert.equal(autoWindow.costoLuceIrenLogin('test@example.invalid', 'fixture-secret'), true);
assert.equal(submitted, 1);
assert.equal(email.current, 'test@example.invalid');
assert.equal(password.current, 'fixture-secret');
const declineCookies = new NodeFixture('Rifiuta');
const declineApp = new NodeFixture('Non adesso');
const acceptCookies = new NodeFixture('Accetta');
const downloadApp = new NodeFixture("Scarica l'app");
let cookieDismissals = 0;
let appDismissals = 0;
declineCookies.click = () => cookieDismissals++;
declineApp.click = () => appDismissals++;
acceptCookies.click = downloadApp.click = () => assert.fail('Unexpected login prompt action');
fakeDom.body = {textContent:'Usa il pulsante “Rifiuta” o chiudi questa informativa. Iren è ancora meglio nella sua app!'};
loginControls = [acceptCookies, declineCookies, downloadApp, declineApp];
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'waiting');
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'waiting');
assert.equal(cookieDismissals, 1);
assert.equal(appDismissals, 0);
fakeDom.body.textContent = 'Iren è ancora meglio nella sua app!';
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'waiting');
assert.equal(appDismissals, 1);
fakeDom.body.textContent = 'Accedi';
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'login');
submit.disabled = true;
assert.equal(autoWindow.costoLuceIrenLogin('test@example.invalid','fixture-secret'),false);
assert.equal(submitted,1);
form.textContent = 'Le credenziali inserite non sono corrette.';
assert.equal(autoWindow.costoLuceIrenStep('consumption').state,'invalid-login');
form.textContent = 'La tua utenza è stata bloccata.';
assert.equal(autoWindow.costoLuceIrenStep('consumption').state,'blocked-login');
form.textContent = '';
autoLocation.pathname = '/area-riservata/servizi-prodotti';
cards = [gas, light, light];
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'choose');
cards = [gas, light];
assert.equal(autoWindow.costoLuceIrenStep('consumption').state, 'contracts');
assert.equal(autoWindow.costoLuceIrenStep('consumption').supply, 'test-fixture');
assert.equal(dailyClicks, 1);
const priorWeek=new NodeFixture();
priorWeek.classList={contains:()=>false};
priorWeek['aria-label']='lunedì 16 novembre 2026';
let weekClicks=0;
priorWeek.click=()=>{weekClicks++;};
weekCalendar=new NodeFixture();
weekCalendar.querySelectorAll=()=>[priorWeek];
weekCalendar.dispatchEvent=()=>{};
autoData={dailyWeek:'2026-11-23',dailyLoading:false};
assert.equal(autoWindow.costoLuceIrenStep('consumption').dailyHistoryComplete,false);
assert.equal(weekClicks,1);
assert.equal(autoWindow.costoLuceIrenStep('consumption').dailyHistoryComplete,false);
assert.equal(weekClicks,1);
autoData.dailyWeek='2026-11-16';
priorWeek['aria-label']='lunedì 9 novembre 2026';
priorWeek.disabled=true;
assert.equal(autoWindow.costoLuceIrenStep('consumption').dailyHistoryComplete,true);
assert.equal(autoWindow.costoLuceIrenLogin('test@example.invalid', 'fixture-secret'), false);
const beforeTariff=dailyClicks;
assert.equal(autoWindow.costoLuceIrenStep('tariff-supply').supply,'test-fixture');
assert.equal(dailyClicks,beforeTariff);
autoLocation.pathname = '/area-riservata/spese';
const moreBills = new NodeFixture('Vedi di più');
moreBills.click = () => nextPageClicks++;
archiveControls = [moreBills];
autoData = {archivePages:1,archivePageTotal:2,archiveLoading:false};
assert.equal(autoWindow.costoLuceIrenStep('bills').archiveComplete,false);
assert.equal(autoWindow.costoLuceIrenStep('bills').archiveComplete,false);
assert.equal(nextPageClicks,1);
autoData.archivePages = 2;
archiveControls=[];
assert.equal(autoWindow.costoLuceIrenStep('bills').archiveComplete,true);
autoLocation.pathname = '/area-riservata/info-bolletta/fixture-invoice';
autoData = {documentIdentity:{id:'fixture-invoice',supply:'different',electrical:true}};
autoWindow.costoLuceIrenExpectPdf = () => {};
autoWindow.costoLuceIrenPdfSize = () => pdfDocument.length;
const requestedBill = {id:'fixture-invoice',supply:'fixture-supply'};
assert.equal(autoWindow.costoLuceIrenStep('tariff-document',requestedBill).state,'tariff-other-supply');
autoData.documentIdentity.supply = 'fixture-supply';
assert.equal(autoWindow.costoLuceIrenStep('tariff-document',requestedBill).state,'tariff-ready');
console.log('Aggiornamento IREN: accesso, selezione luce, consumi e paginazione fatture verificati con un portale simulato.');

const {adapt} = require('../app/src/main/assets/iren-history');
const {build} = require('../app/src/main/assets/daily');
const {readReference} = require('../app/src/main/assets/projection');
const desktopNow = new Date(2026, 11, 2);
const adapted = adapt({
    monthly:[{month:'2026-11',kwh:123.5,type:'Reale'}],
    daily:Array.from({length:7},(_,i)=>({date:'2026-11-'+(23+i),kwh:9})),
    invoices:[{issued:'2026-11-05',amount:131.13}]
}, desktopNow);
assert.equal(adapted.history[0].kwh,123.5);
assert.equal(adapted.archive[0].status,'issued-date');
assert.equal(adapted.archive[0].value,131.13);
assert.equal(build(adapted.history,2026,11,desktopNow).days[22].kwh,9);
assert.equal(readReference(adapted.history,desktopNow).available,true);
const {calculate}=require('../app/src/main/assets/projection');
const forecast=calculate({rows:adapted.history,period:[{year:2026,month:12}],today:desktopNow,price:kwh=>({total:6+.3*kwh,variable:.3*kwh,fixed:6})});
assert.equal(forecast.available,true);
assert.equal(forecast.kwh,279);
assert.equal(forecast.value,89.7);
assert.equal(forecast.observedKwh,0);
const missingDay=adapted.history.map(row=>({...row,daily:row.daily.filter(entry=>entry.day!==25)}));
assert.equal(readReference(missingDay,desktopNow).available,false);
