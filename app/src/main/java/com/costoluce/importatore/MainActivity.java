package com.costoluce.importatore;

import android.app.Activity;
import android.app.AlertDialog;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.os.Handler;
import android.os.Looper;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.TextView;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** UI locale e WebView separata per la consultazione SPID/CIE sperimentale. */
public final class MainActivity extends Activity {
    private static final String HOME = "file:///android_asset/index.html";
    static final String REFRESH_IREN_WIDGET = "com.costoluce.cloud.action.REFRESH_IREN_WIDGET";
    private static final String PORTAL = "https://www.consumienergia.it/portaleConsumi/";
    private static final int PICK_CSV = 411;
    private static final int PICK_INVOICE = 412;
    private static final int PICK_TARIFF_PDF = 413;
    private static final int MAX_FILE_BYTES = 1_500_000;
    private WebView web;
    private android.widget.FrameLayout calculatorContainer;
    private IrenSync irenSync;
    private EnelAccountDialog accountDialog;
    private int preferredMonths = 2;
    private int preferredAnchor = 10;
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private boolean enelBusy = false;
    private boolean tariffFetchBusy;
    private boolean areraBusy = false, areraRequested = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private int enelRequestId = 0;
    private android.window.OnBackInvokedCallback backCallback;
    private boolean handlingBack;


    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if(android.os.Build.VERSION.SDK_INT>=33){
            backCallback=()->handleBackNavigation(true);
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,backCallback);
        }
        if(android.os.Build.VERSION.SDK_INT>=30){getWindow().setDecorFitsSystemWindows(false);getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);}
        try {
            web = new WebView(this);
            web.setBackgroundColor(android.graphics.Color.rgb(10,25,40));
            WebSettings settings = web.getSettings();
            settings.setTextZoom(Math.round(100*getResources().getConfiguration().fontScale));
            settings.setJavaScriptEnabled(true); // Necessario per il calcolatore e per il portale.
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(true); // Solo per asset locali del calcolatore.
            settings.setAllowFileAccessFromFileURLs(false);
            settings.setAllowUniversalAccessFromFileURLs(false);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            web.setWebViewClient(new PortalRouter(this));
            web.loadUrl(HOME);
            android.widget.FrameLayout container = new android.widget.FrameLayout(this);
            container.setBackgroundColor(android.graphics.Color.rgb(3,19,41));
            container.addView(web,new android.widget.FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
            // Insets belong to the native container: WebView content ignores View padding.
            container.setOnApplyWindowInsetsListener((view,insets) -> {
                int top=insets.getSystemWindowInsetTop(),bottom=insets.getSystemWindowInsetBottom();
                int left=insets.getSystemWindowInsetLeft(),right=insets.getSystemWindowInsetRight();
                if(android.os.Build.VERSION.SDK_INT>=30){
                    android.graphics.Insets bars=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
                    top=bars.top;bottom=bars.bottom;left=bars.left;right=bars.right;
                }
                view.setPadding(left,top,right,bottom);return insets;
            });
            calculatorContainer = container;
            setContentView(container);
            container.requestApplyInsets();
        } catch (RuntimeException | LinkageError error) {
            // Diagnostica visibile senza PC se WebView non riesce ad inizializzarsi.
            TextView diagnostic = new TextView(this);
            diagnostic.setText("Costo Luce: errore di avvio WebView.\n\n" +
                    error.getClass().getSimpleName() + ": " + String.valueOf(error.getMessage()));
            diagnostic.setPadding(28, 36, 28, 28);
            setContentView(diagnostic);
        }
    }

    boolean handleUrl(String url) {
        if (url == null) return false;
        final Uri uri;
        try { uri = Uri.parse(url); } catch (Exception e) { return false; }
        if (!"costoluce".equalsIgnoreCase(uri.getScheme())) return false;
        String action = uri.getHost();
        if ("iren-verify".equals(action)) {
            if (isCalculatorPage() && irenSync != null) irenSync.showPortal();
            return true;
        }
        if ("iren-sync".equals(action)) {
            if (isCalculatorPage() && IrenStore.isSelected(this)) {
                startIrenSync();
            }
            return true;
        }
        if ("widget-iren".equals(action)) {
            if (isCalculatorPage()) IrenStore.saveWidget(this, uri.getQueryParameter("data"));
            return true;
        }
        if("enel-invoice-profile".equals(action)){if(web!=null&&HOME.equals(web.getUrl()))showInvoiceProfile();return true;}
        if ("invoice-import".equals(action)) {
            if(web!=null&&HOME.equals(web.getUrl())){
                Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);pick.addCategory(Intent.CATEGORY_OPENABLE);pick.setType("application/pdf");
                try{startActivityForResult(pick,PICK_INVOICE);}catch(ActivityNotFoundException missing){deliverInvoices("Selettore PDF non disponibile.");}
            }return true;
        }
        if ("tariff-pdf".equals(action)) {
            if (isCalculatorPage()) openTariffPdf();
            return true;
        }
        if ("tariff-latest".equals(action)) {
            if (isCalculatorPage()) fetchLatestTariffPdf();
            return true;
        }
        if ("arera-check".equals(action)) {
            if (isCalculatorPage()) checkArera(true);
            return true;
        }
        if("widget-cost".equals(action)){
            if(web!=null&&HOME.equals(web.getUrl()))CostoLuceWidgetProvider.saveCompactCostMode(this,uri.getQueryParameter("mode"));
            return true;
        }
        if ("display-unit".equals(action)) {
            if (web != null && HOME.equals(web.getUrl())) CostoLuceWidgetProvider.saveUnit(this,uri.getQueryParameter("unit"));
            return true;
        }
        if ("widget-config".equals(action)) {
            // Configuration is allowed before any consumption exists. Only the
            // bundled local calculator may send tariffs to the widget.
            if (!isCalculatorPage() || IrenStore.isSelected(this))
                return true;
            boolean success = false;
            try {
                int months = Integer.parseInt(uri.getQueryParameter("months"));
                String rates = uri.getQueryParameter("rates");
                boolean resident = "1".equals(uri.getQueryParameter("resident"));
                success = CostoLuceWidgetProvider.saveConfiguration(this, months, rates, resident,requestAnchor(uri));
                if(success){preferredMonths=months;preferredAnchor=requestAnchor(uri);}
            } catch (RuntimeException ignored) { }
            boolean enelReady = new EnelCredentialStore(this).hasSaved();
            boolean automatic = "1".equals(uri.getQueryParameter("auto"));
            String message = !success
                ? "Non riesco a trasferire le tariffe al widget: controlla i valori."
                : enelReady
                    ? "Widget sincronizzato automaticamente. Premi ↻ sulla Home per nuovi kWh."
                    : "Widget sincronizzato. Per recuperare nuovi kWh, collega Enel e salva le credenziali cifrate.";
            if (!automatic || !success) {
                web.evaluateJavascript("window.onWidgetSaveStatus("
                        + JSONObject.quote(message) + ", " + (success ? "true" : "false") + ");", null);
            }
            return true;
        }
        if ("widget-save".equals(action)) {
            // Only the locally packaged calculator may send the summary.
            // Never accept data from the embedded external ARERA portal.
            if (!isCalculatorPage() || IrenStore.isSelected(this))
                return true;
            boolean success = false;
            try {
                double kwh = Double.parseDouble(uri.getQueryParameter("kwh"));
                double euro = Double.parseDouble(uri.getQueryParameter("euro"));
                int months = Integer.parseInt(uri.getQueryParameter("months"));
                String rates = uri.getQueryParameter("rates");
                boolean resident = "1".equals(uri.getQueryParameter("resident"));
                success = CostoLuceWidgetProvider.saveSnapshot(this, kwh, euro, months,
                        uri.getQueryParameter("source"), uri.getQueryParameter("period"),
                        rates, resident, uri.getQueryParameter("monthly"),requestAnchor(uri));
            } catch (RuntimeException ignored) {
                // Invalid input: do not store or log any arbitrary content.
            }
            boolean automatic = "1".equals(uri.getQueryParameter("auto"));
            String message = success
                ? "Widget sincronizzato automaticamente con i consumi e le tariffe."
                : "Non riesco a trasferire i consumi al widget: controlla le tariffe.";
            if (!automatic || !success) {
                web.evaluateJavascript("window.onWidgetSaveStatus("
                        + JSONObject.quote(message) + ", " + (success ? "true" : "false") + ");", null);
            }
            return true;
        }
        if ("enel-history".equals(action)) {
            if(web==null||!HOME.equals(web.getUrl())||enelBusy||IrenStore.isSelected(this))return true;
            CostoLuceWidgetProvider.WidgetConfiguration c=CostoLuceWidgetProvider.readConfiguration(this);
            if(c==null||!CostoLuceWidgetProvider.annualHistoryDue(this,c.months,c.anchor))return true;
            if(!new EnelCredentialStore(this).hasSaved()){enelStatus("Collega Enel e salva le credenziali cifrate per recuperare lo storico annuale.",false);return true;}
            preferredMonths=c.months;preferredAnchor=c.anchor;
            try{EnelConnector.Credentials credentials=new EnelCredentialStore(this).read();if(credentials!=null)downloadEnel(credentials,false);else enelStatus("Configura Enel per recuperare lo storico annuale.",false);}
            catch(Exception unavailable){enelStatus("Credenziali salvate non disponibili: configura Enel per recuperare lo storico annuale.",true);}
            return true;
        }
        if ("enel-month".equals(action)) {
            try {
                int year=Integer.parseInt(uri.getQueryParameter("year")),month=Integer.parseInt(uri.getQueryParameter("month"));
                if(year==0||month==0)throw new IllegalArgumentException("Mese non valido");
                EnelConnector.requestedMonthRange(year,month,java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("Europe/Rome")));
                if(enelBusy){enelStatus("Una sincronizzazione è già in corso. Attendi il completamento e riprova.",false);return true;}
                CostoLuceWidgetProvider.WidgetConfiguration config=CostoLuceWidgetProvider.readConfiguration(this);
                if(config!=null){preferredMonths=config.months;preferredAnchor=config.anchor;}
                EnelConnector.Credentials credentials=new EnelCredentialStore(this).read();
                if(credentials==null){enelStatus("Configura Enel e salva le credenziali, poi ripremi Aggiorna questo mese.",false);showEnelConfiguration();}
                else downloadEnel(credentials,false,year,month);
            }catch(Exception error){enelStatus("Impossibile recuperare il mese: verifica la selezione e la configurazione Enel.",true);}
            return true;
        }
        if ("enel-sync".equals(action)) {
            preferredMonths = "1".equals(uri.getQueryParameter("months")) ? 1 : "3".equals(uri.getQueryParameter("months")) ? 3 : 2;
            preferredAnchor=requestAnchor(uri);
            startEnelSync(); return true;
        }
        if ("enel-config".equals(action)) { showEnelConfiguration(); return true; }
        if ("enel-clear".equals(action)) { confirmRemoveCredentials(); return true; }
        if ("enel-check".equals(action)) { checkEnelPublic(); return true; }
        if ("sync".equals(action)) {
            preferredMonths = "1".equals(uri.getQueryParameter("months")) ? 1 : "3".equals(uri.getQueryParameter("months")) ? 3 : 2;
            preferredAnchor=requestAnchor(uri);
            openPortalInsideApp(); return true;
        }
        if ("portal".equals(action)) { openPortalInExternalBrowser(); return true; }
        if ("home".equals(action)) { returnHome(); return true; }
        if ("import".equals(action)) { selectConsumptionFile(); return true; }
        if ("captured".equals(action)) {
            // Accettare un risultato solo se la WebView si trova sul portale ufficiale.
            if (web != null && PortalRouter.isOfficial(web.getUrl())) {
                String raw = uri.getLastPathSegment();
                if (raw != null && raw.matches("[0-9]{1,8}(\\.[0-9]{1,3})?")) {
                    try {
                        double kwh = Double.parseDouble(raw);
                        if (kwh > 0 && kwh < 1_000_000) web.loadUrl(HOME + "#portal=" + raw);
                    } catch (NumberFormatException ignored) { }
                }
            }
            return true;
        }
        return false;
    }

    /** Restore the latest validated widget value when the user opens the app. */
    void restoreWidgetSnapshot() {
        if (web == null || web.getUrl() == null || !web.getUrl().startsWith(HOME)) return;
        deliverIren();
        deliverInvoices(InvoiceStore.status(this));
        deliverArera(AreraRepository.state(this,""),false);
        checkArera(false);
        web.evaluateJavascript("window.onHistoryNative("+CostoLuceWidgetProvider.archive(this).toString()+","+CostoLuceWidgetProvider.prefs(this).getLong("history_at",0L)+");",null);
        JSONObject snapshot = CostoLuceWidgetProvider.getLatestSnapshot(this);
        JSONObject config = CostoLuceWidgetProvider.getWidgetConfiguration(this);
        web.evaluateJavascript("window.onWidgetNativeState("
                + (config == null ? "null" : config.toString()) + ","
                + (snapshot == null ? "null" : snapshot.toString()) + ");", null);
        if (enelBusy) enelStatus("Sincronizzazione Enel in corso…", false);
        if (pendingIrenWidgetRefresh) {
            pendingIrenWidgetRefresh = false;
            if (IrenStore.isSelected(this)) startIrenSync();
        }
    }

    private void showInvoiceProfile(){
        try{
            EnelConnector.Credentials old=new EnelCredentialStore(this).read();if(old==null){showEnelConfiguration();return;}
            EditText field=new EditText(this);field.setHint("Codice fiscale intestatario Enel");field.setSingleLine(true);field.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);field.setText(old.fiscalCode);
            AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Dati archivio Enel")
                .setMessage("Se l'archivio richiede il codice fiscale, inserisci quello dell'intestatario. Rimane cifrato con le credenziali già salvate; è trasmesso solo a Enel.").setView(field).setNegativeButton("Annulla",null).setPositiveButton("Salva e aggiorna",null).create();
            dialog.setOnShowListener(unused->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
                try{EnelConnector.Credentials next=new EnelConnector.Credentials(old.username,old.password,old.pod,old.userNumber,field.getText().toString());next.validate();new EnelCredentialStore(this).save(next);dialog.dismiss();downloadEnel(next,false);}catch(Exception invalid){field.setError("Codice fiscale non valido o impossibile salvare.");}
            }));dialog.show();
        }catch(Exception unavailable){deliverInvoices("Credenziali salvate non disponibili: configura Enel.");}
    }
    private void deliverInvoices(String message){
        if(web!=null&&HOME.equals(web.getUrl()))web.evaluateJavascript("window.onInvoicesNative&&window.onInvoicesNative("+InvoiceStore.read(this).toString()+","+JSONObject.quote(message)+");",null);
    }
    private void importInvoice(Uri uri){
        deliverInvoices("Lettura del PDF Enel sul dispositivo…");
        background.execute(()->{
            try{
                IssuedInvoice invoice = InvoiceDocuments.read(this, readInvoicePdf(uri));
                if(!isFinishing())runOnUiThread(()->{
                    if(web==null||!HOME.equals(web.getUrl()))return;
                    new AlertDialog.Builder(this).setTitle("Fattura Enel riconosciuta")
                        .setMessage("Periodo: "+invoice.from+" – "+invoice.to+"\nElettricità: "+String.format(java.util.Locale.ITALY,"%.2f €",invoice.electricityCents/100.0)+"\nFuori totale elettricità (canone TV/altre voci): "+String.format(java.util.Locale.ITALY,"%.2f €",(invoice.payableCents-invoice.electricityCents)/100.0)+"\n\nControlla i dati con il documento. Il PDF non viene conservato o inviato a servizi esterni.")
                        .setNegativeButton("Annulla",(dialog,which)->deliverInvoices("Importazione annullata."))
                        .setPositiveButton("Importa fattura",(dialog,which)->{
                            try{InvoiceStore.save(this,invoice);deliverInvoices("Fattura archiviata. Gli importi emessi non cambiano con le tariffe; il periodo corrente resta una stima.");}
                            catch(Exception invalid){deliverInvoices(invalid.getMessage());}
                        }).show();
                });
            }catch(Exception failure){if(!isFinishing())runOnUiThread(()->deliverInvoices(failure instanceof IllegalArgumentException?failure.getMessage():"PDF non importato: formato non supportato o documento non leggibile. Nessun importo inventato."));}
        });
    }

    private byte[] readInvoicePdf(Uri uri) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IOException("Documento non leggibile.");
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (bytes.size() + read > 6_000_000) throw new IOException("PDF troppo grande.");
                bytes.write(buffer, 0, read);
            }
        }
        return bytes.toByteArray();
    }

    private void previewTariffPdf(Uri uri) {
        if (tariffFetchBusy) {
            tariffStatus("Una lettura della bolletta è già in corso.");
            return;
        }
        tariffFetchBusy = true;
        tariffStatus("Lettura del PDF…");
        boolean iren = IrenStore.isSelected(this);
        background.execute(() -> {
            try {
                PdfTariffPreview preview = readPdfTariffs(readInvoicePdf(uri));
                uiHandler.post(() -> finishManualTariffPreview("PDF caricato", preview, iren));
            } catch (Exception unreadable) {
                uiHandler.post(() -> finishManualTariffPreview(
                        "PDF non leggibile. Seleziona un documento non protetto, entro 6 MB e 30 pagine.", null, iren));
            }
        });
    }

    private void finishManualTariffPreview(String message, PdfTariffPreview preview, boolean iren) {
        tariffFetchBusy = false;
        tariffStatus("");
        showTariffPdfComparison(message, preview, iren);
    }

    private PdfTariffPreview readPdfTariffs(byte[] pdf) throws Exception {
        return PdfTariffPreview.parse(InvoiceDocuments.readText(this, pdf, true));
    }

    private void openTariffPdf() {
        if (tariffFetchBusy) {
            tariffStatus("Una lettura della bolletta è già in corso.");
            return;
        }
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("application/pdf");
        try { startActivityForResult(pick, PICK_TARIFF_PDF); }
        catch (ActivityNotFoundException missing) { showTariffPdfResult("Selettore PDF non disponibile."); }
    }

    private void tariffStatus(String message) {
        if (isCalculatorPage()) web.evaluateJavascript("document.getElementById('tariffPdfStatus').textContent="
                + JSONObject.quote(message), null);
    }

    private void fetchLatestTariffPdf() {
        if (tariffFetchBusy || enelBusy || irenSync != null) {
            tariffStatus("Un aggiornamento è già in corso.");
            return;
        }
        if (IrenStore.isSelected(this)) {
            if (!IrenStore.credentials(this).hasSaved() || calculatorContainer == null) {
                showTariffPdfResult("Collega IREN nelle impostazioni oppure carica il PDF.");
                return;
            }
            tariffFetchBusy = true;
            irenSync = new IrenSync(this, calculatorContainer, true);
            irenSync.start();
            return;
        }
        if (!new EnelCredentialStore(this).hasSaved()) {
            showTariffPdfResult("Collega Enel nelle impostazioni oppure carica il PDF.");
            return;
        }
        tariffFetchBusy = true;
        tariffStatus("Recupero dell’ultima bolletta Enel…");
        background.execute(() -> {
            EnelInvoices.TariffResult result;
            try {
                EnelConnector.Credentials account = new EnelCredentialStore(this).read();
                result = EnelConnector.fetchLatestTariffs(account, (pdf, invoiceId) -> {
                    String text = InvoiceDocuments.readText(this, pdf, true);
                    String number = EnelInvoices.canonical(invoiceId);
                    if (!java.util.regex.Pattern.compile("(?<![0-9])0*" + number + "(?![0-9])").matcher(text).find())
                        throw new IOException("Documento diverso dalla bolletta richiesta.");
                    return PdfTariffPreview.parse(text);
                });
            } catch (Exception unavailable) {
                result = new EnelInvoices.TariffResult(
                        "Impossibile recuperare l’ultima bolletta Enel. Puoi caricare il PDF di dettaglio.", null);
            }
            final EnelInvoices.TariffResult latest = result;
            uiHandler.post(() -> {
                tariffFetchBusy = false;
                tariffStatus("");
                showTariffPdfComparison(latest.message, latest.preview, false);
            });
        });
    }

    void onIrenTariffPdf(byte[] pdf) {
        irenSync = null;
        tariffStatus("Lettura del PDF IREN…");
        background.execute(() -> {
            try {
                PdfTariffPreview preview = readPdfTariffs(pdf);
                uiHandler.post(() -> finishIrenTariffPreview("Ultima bolletta IREN", preview));
            } catch (Exception unreadable) {
                uiHandler.post(() -> finishIrenTariffPreview(
                        "Il PDF IREN non è leggibile. Puoi caricare il PDF di dettaglio.", null));
            }
        });
    }

    void onIrenTariffFailure(String message) {
        finishIrenTariffPreview(message, null);
    }

    private void finishIrenTariffPreview(String message, PdfTariffPreview preview) {
        irenSync = null;
        tariffFetchBusy = false;
        tariffStatus("");
        showTariffVerification(false);
        onIrenSyncStatus("", false, false, false);
        showTariffPdfComparison(message, preview, true);
    }

    private void showTariffPdfComparison(String title, PdfTariffPreview preview, boolean iren) {
        if (!isCalculatorPage() || isFinishing() || IrenStore.isSelected(this) != iren) return;
        if (preview == null || preview.rows.isEmpty()) {
            showTariffPdfResult(preview == null ? title
                    : "Mancano i prezzi unitari. Carica il PDF degli Elementi di dettaglio della bolletta luce.");
            return;
        }
        try {
            JSONObject plan = InvoiceTariffPlan.from(preview, iren ? "iren" : "enel");
            web.evaluateJavascript("window.previewInvoiceTariffs&&window.previewInvoiceTariffs(" + plan + ")", response -> {
                if (IrenStore.isSelected(this) != iren) return;
                String status = "Impossibile mostrare il confronto delle tariffe.";
                try {
                    Object decoded = new org.json.JSONTokener(response == null ? "null" : response).nextValue();
                    if (decoded instanceof String) status = (String) decoded;
                } catch (org.json.JSONException invalid) { /* Use the default comparison error. */ }
                if (!status.isEmpty()) showTariffPdfResult(status);
            });
        } catch (Exception invalid) {
            String status = "Tariffe ancora da aggiornare. " + (invalid instanceof IllegalArgumentException
                    ? invalid.getMessage() : "Profilo della bolletta non utilizzabile.");
            tariffStatus(status);
            showTariffPdfResult(status);
        }
    }

    private void showTariffPdfResult(String message) {
        if (isFinishing() || isDestroyed() || !isCalculatorPage()) return;
        new AlertDialog.Builder(this).setTitle("Tariffe dalla bolletta")
                .setMessage(message).setNegativeButton("Carica PDF", (dialog, button) -> openTariffPdf())
                .setPositiveButton("Chiudi", null).show();
    }

    private boolean isCalculatorPage() {
        String url=web==null?null:web.getUrl();
        return url!=null&&(HOME.equals(url)||url.startsWith(HOME+"#"));
    }

    private void deliverArera(JSONObject data,boolean checked) {
        if(isCalculatorPage())web.evaluateJavascript("window.onAreraCatalog&&window.onAreraCatalog("+data.toString()+","+checked+");",null);
    }

    private void checkArera(boolean force) {
        if(areraBusy){areraRequested|=force;return;}
        if(!force&&!AreraRepository.due(this))return;
        areraRequested=force;
        areraBusy=true;
        background.execute(()->{
            JSONObject result=AreraRepository.refresh(this);
            uiHandler.post(()->{areraBusy=false;deliverArera(result,areraRequested);areraRequested=false;});
        });
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null && web.getProgress() == 100) restoreWidgetSnapshot();
        refreshIrenFromWidget(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        refreshIrenFromWidget(intent);
        if (intent != null && "com.costoluce.cloud.action.OPEN_WIDGET".equals(intent.getAction())) {
            restoreWidgetSnapshot();
        }
    }

    private void refreshIrenFromWidget(Intent intent) {
        if (intent == null || !REFRESH_IREN_WIDGET.equals(intent.getAction())) return;
        intent.setAction(null);
        if (!IrenStore.isSelected(this)) return;
        // The local calculator may still be loading on a cold launch.
        pendingIrenWidgetRefresh = true;
        if (web != null && web.getProgress() == 100) restoreWidgetSnapshot();
    }

    private boolean pendingIrenWidgetRefresh;

    private void startIrenSync() {
        if (irenSync != null || tariffFetchBusy || calculatorContainer == null) return;
        if (!IrenStore.credentials(this).hasSaved()) {
            showEnelConfiguration();
            return;
        }
        irenSync = new IrenSync(this, calculatorContainer);
        irenSync.start();
    }

    void onIrenSyncStatus(String message, boolean running, boolean verification, boolean error) {
        if (tariffFetchBusy) {
            tariffStatus(message);
            showTariffVerification(verification);
        }
        CostoLuceWidgetProvider.refreshIrenStatus(this, running);
        if (isCalculatorPage()) web.evaluateJavascript("window.onIrenSyncStatus&&window.onIrenSyncStatus("
                + JSONObject.quote(message)+","+running+","+verification+","+error+");",null);
    }

    private void showTariffVerification(boolean visible) {
        if (isCalculatorPage()) web.evaluateJavascript("document.getElementById('tariffIrenVerify').hidden=" + !visible, null);
    }

    void onIrenSyncFinished(String message, boolean error) {
        irenSync = null;
        deliverIren();
        onIrenSyncStatus(message,false,false,error);
    }

    private void deliverIren() {
        if (isCalculatorPage()) web.evaluateJavascript("window.onIrenNative&&window.onIrenNative("+IrenStore.isSelected(this)+","+IrenStore.read(this)+");",null);
    }

    private void enelStatus(String message, boolean error) {
        if (web == null || web.getUrl() == null || !web.getUrl().startsWith(HOME)) return;
        web.evaluateJavascript("window.onEnelStatus(" + JSONObject.quote(message) + ", " + (error ? "true" : "false") + "," + enelBusy + ");", null);
    }

    private void startEnelSync() {
        if (enelBusy) { enelStatus("Una sincronizzazione è già in corso.", false); return; }
        try {
            EnelConnector.Credentials credentials = new EnelCredentialStore(this).read();
            if (credentials != null) { downloadEnel(credentials, false); return; }
        } catch (Exception e) {
            enelStatus("Credenziali cifrate non più leggibili. Configura nuovamente Enel Energia.", true);
        }
        enelStatus("Collega il tuo account Enel per aggiornare i dati.", false);
        showEnelConfiguration();
    }

    private void checkEnelPublic() {
        if (enelBusy) { enelStatus("Altra operazione in corso. Riapri l'app se non risponde.", true); return; }
        enelBusy=true;
        enelStatus("Verifica della sola pagina pubblica Enel, senza usare alcuna credenziale...", false);
        background.execute(() -> {
            String result; boolean error;
            try { result=EnelConnector.checkPublicLogin();error=result.contains("non espone"); }
            catch (IOException e) { result="Verifica rete Enel fallita: " + e.getClass().getSimpleName() + ". " + e.getMessage(); error=true; }
            catch (RuntimeException e) { result="Verifica pubblica fallita: " + e.getClass().getSimpleName(); error=true; }
            final String message=result; final boolean isError=error;
            if(!isFinishing()) runOnUiThread(() -> { enelBusy=false; enelStatus(message,isError); });
        });
    }

    private EditText formField(LinearLayout parent, String hint, int inputType) {
        EditText edit = new EditText(this);
        edit.setHint(hint);
        edit.setInputType(inputType);
        edit.setSingleLine(true);
        parent.addView(edit, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        return edit;
    }

    private void showEnelConfiguration() {
        if(enelBusy || (accountDialog!=null&&accountDialog.isShowing()))return;
        EnelConnector.Credentials savedCredentials=null;
        EnelCredentialStore store=new EnelCredentialStore(this);
        String warning=null;
        try{savedCredentials=store.read();}
        catch(Exception unavailable){warning="Credenziali salvate non leggibili: inseriscile nuovamente. Nessun dato è stato cancellato.";}
        accountDialog=new EnelAccountDialog(this,savedCredentials,store.hasSaved(),warning,
                (credentials,remember)->{
                    if(web!=null)web.evaluateJavascript("showView('home')",null);
                    downloadEnel(credentials,remember);
                },()->{
                    if(web!=null)web.evaluateJavascript("showView('settings');openSettingsPanel('account')",null);
                });
        accountDialog.onProviderChanged(ignored->restoreWidgetSnapshot());
        accountDialog.onIrenRefresh(this::startIrenSync);
        accountDialog.setOnDismissListener(ignored->accountDialog=null);
        accountDialog.show();
    }

    private void downloadEnel(EnelConnector.Credentials credentials, boolean persistIfValid) {
        downloadEnel(credentials,persistIfValid,0,0);
    }
    private void downloadEnel(EnelConnector.Credentials credentials, boolean persistIfValid,int detailYear,int detailMonth) {
        if (enelBusy) return;
        enelBusy=true;
        final int requestId = ++enelRequestId;
        enelStatus("Inizio collegamento Enel. Durata massima prevista: circa 90 secondi...", false);
        final int selectedMonths=preferredMonths;
        final int selectedAnchor=preferredAnchor;
        CostoLuceWidgetProvider.markAnnualHistoryAttempt(this,selectedMonths,selectedAnchor);
        // This UI watchdog guarantees visible feedback even when an HTTP library blocks.
        uiHandler.postDelayed(() -> {
            if(enelBusy && enelRequestId == requestId && !isFinishing()) {
                enelStatus("Collegamento Enel non completato entro 100 secondi. La richiesta potrebbe essere bloccata dal login o dalla rete. Chiudi e riapri l'app prima di riprovare.", true);
            }
        }, 100000);
        background.execute(() -> {
            try {
                EnelConnector.Result result=EnelConnector.fetch(credentials,selectedMonths,selectedAnchor,true, phase -> {
                    if (!isFinishing()) runOnUiThread(() -> {
                        if (enelRequestId == requestId && enelBusy) enelStatus(phase, false);
                    });
                }, pdf->InvoiceDocuments.read(this,pdf),InvoiceStore.forPod(this,credentials.pod),detailYear,detailMonth);
                String invoiceMessage=InvoiceStore.accept(this,result.invoiceOutcome);
                boolean historySaved=CostoLuceWidgetProvider.saveHistory(this,result);
                if(persistIfValid&&(historySaved||result.consumptionAvailable||(result.invoiceOutcome!=null&&result.invoiceOutcome.checked)))new EnelCredentialStore(this).save(credentials);
                if(!result.consumptionAvailable){
                    if(!isFinishing())runOnUiThread(()->{
                        if(enelRequestId!=requestId)return;
                        enelBusy=false;
                        deliverInvoices(invoiceMessage);
                        if(web!=null)web.evaluateJavascript("window.onHistoryNative("+CostoLuceWidgetProvider.archive(this)+","+CostoLuceWidgetProvider.prefs(this).getLong("history_at",0L)+","+historySaved+");",null);
                        enelStatus(historySaved?"Storico consumi aggiornato. Enel non ha ancora restituito letture per il periodo corrente.":invoiceMessage+" Consumi non acquisiti. Le letture già salvate sono conservate.",false);
                    });
                    return;
                }
                // Keep the Home widget and the in-app consumption summary in sync
                // when the user already configured the widget with tariff data.
                if (CostoLuceWidgetProvider.readConfiguration(this) != null) {
                    try { CostoLuceWidgetProvider.saveResultFromEnel(this, result, selectedMonths); }
                    catch (Exception ignored) { /* The in-app result must still be shown. */ }
                }
                if(!isFinishing()) runOnUiThread(() -> {
                    if (enelRequestId != requestId) return;
                    enelBusy=false;
                    if(web != null && web.getUrl() != null && web.getUrl().startsWith(HOME)) {
                        try {
                            org.json.JSONObject detail=new org.json.JSONObject();
                            detail.put("syncResult",true);
                            detail.put("syncedAt",System.currentTimeMillis());
                            detail.put("kwh",result.kwh);
                            detail.put("months",selectedMonths);
                            detail.put("anchor",selectedAnchor);
                            detail.put("period",result.period);
                            org.json.JSONArray monthly=new org.json.JSONArray();
                            for(EnelConnector.MonthUsage m : result.monthly) {
                                org.json.JSONObject row=new org.json.JSONObject();
                                row.put("year",m.year);
                                row.put("month",m.month);
                                row.put("kwh",m.kwh);
                                row.put("days",m.days);
                                row.put("expectedDays",m.expectedDays);
                                row.put("hourSamples",m.hourSamples);
                                row.put("future",m.future);
                                row.put("lastMeasuredDay",m.lastMeasuredDay);
                                monthly.put(row);
                            }
                            detail.put("monthly",monthly);
                            web.evaluateJavascript("window.onHistoryNative("+CostoLuceWidgetProvider.archive(this).toString()+","+CostoLuceWidgetProvider.prefs(this).getLong("history_at",0L)+");",null);
                            web.evaluateJavascript("window.onEnelConsumption("+detail.toString()+");",null);
                            deliverInvoices(invoiceMessage);
                        } catch(org.json.JSONException e) {
                            enelStatus("Errore nella visualizzazione del riepilogo mensile.",true);
                        }
                    }
                });
            } catch (Exception error) {
                // Do not print credentials, HTTP bodies, tokens or authenticated URLs.
                String msg=error instanceof java.io.IOException ? error.getMessage()
                        : "Dati Enel non disponibili o formato inatteso. La sincronizzazione automatica non è confermata.";
                if(!isFinishing()) runOnUiThread(() -> {
                    if (enelRequestId != requestId) return;
                    enelBusy=false;
                    enelStatus("Collegamento interrotto: " + msg, true);
                });
            }
        });
    }

    private void confirmRemoveCredentials() {
        new AlertDialog.Builder(this).setTitle("Scollegare Enel?")
                .setMessage("Le credenziali cifrate saranno eliminate dal telefono.")
                .setNegativeButton("Annulla", null)
                .setPositiveButton("Scollega", (d,w) -> {
                    new EnelCredentialStore(this).clear();
                    enelStatus("Collegamento Enel rimosso dal dispositivo.", false);
                }).show();
    }

    int getPreferredMonths() { return preferredMonths; }
    private int requestAnchor(Uri uri){
        try{String raw=uri.getQueryParameter("anchor");int a=raw==null?CostoLuceWidgetProvider.prefs(this).getInt("billing_anchor",10):Integer.parseInt(raw);return a>=1&&a<=12?a:0;}catch(Exception e){return 0;}
    }

    void openPortalInsideApp() {
        if (web != null) web.loadUrl(PORTAL);
    }

    void returnHome() {
        if (web != null) web.loadUrl(HOME);
    }

    void openPortalInExternalBrowser() {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(PORTAL))); }
        catch (ActivityNotFoundException ignored) { /* Accessibile da WebView. */ }
    }

    void selectConsumptionFile() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        try { startActivityForResult(intent, PICK_CSV); }
        catch (ActivityNotFoundException e) { sendImportError("Selettore file non disponibile."); }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if(requestCode==PICK_INVOICE){if(resultCode==RESULT_OK&&data!=null&&data.getData()!=null)importInvoice(data.getData());return;}
        if (requestCode == PICK_TARIFF_PDF) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) previewTariffPdf(data.getData());
            return;
        }
        if (requestCode != PICK_CSV || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        try (InputStream input = getContentResolver().openInputStream(data.getData())) {
            if (input == null) throw new IOException("Impossibile aprire il documento.");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (out.size() + read > MAX_FILE_BYTES) throw new IOException("File troppo grande (massimo 1,5 MB).");
                out.write(buffer, 0, read);
            }
            String csv = new String(out.toByteArray(), StandardCharsets.UTF_8);
            // Quote del payload: nessuna esecuzione JS derivante dal file.
            if (web != null) web.evaluateJavascript("window.onFileSelected(" + JSONObject.quote(csv) + ");", null);
        } catch (Exception e) { sendImportError(e.getMessage()); }
    }

    private void sendImportError(String message) {
        if (web != null) web.evaluateJavascript("window.onImportError(" +
                JSONObject.quote(message == null ? "Errore apertura file" : message) + ");", null);
    }

    /** The system no longer invokes onBackPressed on Android 16 with target 36. */
    private void handleBackNavigation(boolean modern){
        if (irenSync != null && irenSync.hidePortal()) return;
        if(handlingBack||isFinishing()||isDestroyed())return;
        if(web!=null&&!HOME.equals(web.getUrl())&&!String.valueOf(web.getUrl()).startsWith(HOME+"#")){returnHome();return;}
        if(web==null){leaveCalculator(modern);return;}
        handlingBack=true;
        web.evaluateJavascript("Boolean(window.closeTopTariffDialog&&window.closeTopTariffDialog())",closed->{
            handlingBack=false;
            if(!"true".equals(closed)&&!isFinishing()&&!isDestroyed())leaveCalculator(modern);
        });
    }
    private void leaveCalculator(boolean modern){
        if(modern){if(isTaskRoot())moveTaskToBack(true);else finish();}
        else super.onBackPressed();
    }
    @Override public void onBackPressed(){handleBackNavigation(false);}

    @Override protected void onDestroy() {
        if(android.os.Build.VERSION.SDK_INT>=33&&backCallback!=null){getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);backCallback=null;}

        if(irenSync!=null){irenSync.dispose();irenSync=null;CostoLuceWidgetProvider.refreshIrenStatus(this,false);}
        if(accountDialog!=null)accountDialog.dismiss();
        background.shutdownNow();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
