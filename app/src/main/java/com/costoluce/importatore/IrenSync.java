package com.costoluce.importatore;

import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.SystemClock;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.InputStream;
import java.util.Collections;
import java.util.Scanner;

final class IrenSync {
    private final MainActivity host;
    private final FrameLayout container;
    private final boolean tariffOnly;
    private LinearLayout overlay;
    private FrameLayout browserSlot;
    private String message = "";
    private static final String HOST = "clienti.irenyou.gruppoiren.it";
    private static final String ORIGIN = "https://" + HOST;
    private static final String AREA = "/area-riservata/";
    private static final long TIMEOUT = 300_000;
    private final Handler timer = new Handler(android.os.Looper.getMainLooper());
    private final JSONObject incoming = new JSONObject();
    private WebView portal;
    private TextView status;
    private JSONObject account;
    private String authProfile;
    private boolean submitted;
    private boolean manualLogin;
    private boolean portalAuthenticated;
    private long verificationOpened;
    private boolean openingContracts;
    private boolean multipleSupplies;
    private boolean finished;
    private boolean callbackPending;
    private String stage = "consumption";
    private long started;
    private long onContract;
    private long onBills;
    private long historyProgressAt;
    private String lastWeek = "";
    private int archivePages;
    private String historyNote = "";
    private final java.util.ArrayDeque<String> tariffCandidates = new java.util.ArrayDeque<>();
    private String tariffInvoice;
    private long tariffDeadline;

    IrenSync(MainActivity host, FrameLayout container) {
        this(host, container, false);
    }

    IrenSync(MainActivity host, FrameLayout container, boolean tariffOnly) {
        this.host = host;
        this.container = container;
        this.tariffOnly = tariffOnly;
        if (tariffOnly) stage = "tariff-supply";
    }

    static boolean supportsDocumentStart() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
    }

    static boolean supportsIsolatedProfile() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
    }

    static String compatibilityIssue() {
        boolean scripts = supportsDocumentStart();
        boolean profiles = supportsIsolatedProfile();
        if (scripts && profiles) return null;
        String missing = !scripts && !profiles ? "avvio degli script e sessioni isolate"
                : !scripts ? "avvio degli script" : "sessioni isolate";
        String providerVersion = "";
        if (Build.VERSION.SDK_INT >= 26) {
            android.content.pm.PackageInfo provider = WebView.getCurrentWebViewPackage();
            if (provider != null && provider.versionName != null) providerVersion = " · " + provider.versionName;
        }
        return "WebView" + providerVersion + " non supporta " + missing
                + ". Aggiorna Android System WebView dal Play Store.";
    }

    void start() {
        browserSlot = new FrameLayout(host);
        browserSlot.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        container.addView(browserSlot, 0, new FrameLayout.LayoutParams(-1, -1));
        progress("Accesso a IrenYou in corso…", false);
        try {
            account = IrenStore.credentials(host).readJson();
            if (account == null) {
                fail("Inserisci l’email e la password IREN nelle impostazioni.");
                return;
            }
            String issue = compatibilityIssue();
            if (issue != null) {
                fail(issue);
                return;
            }
            portal = new WebView(host);
            authProfile = account.getString("profile");
            WebViewCompat.setProfile(portal, authProfile);
            portal.setSaveEnabled(false);
            portal.setFocusable(false);
            if (Build.VERSION.SDK_INT >= 26) portal.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            WebSettings settings = portal.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            portal.setWebViewClient(new WebViewClient() {
                @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    if (view == portal && !finished)
                        fail("La pagina IrenYou si è chiusa. Riapri la lettura della bolletta e riprova.");
                    return true;
                }

                @Override public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                    if (request.isForMainFrame()) {
                        timer.post(() -> {
                            if (!finished) fail("IrenYou non è raggiungibile. Controlla la connessione e riprova.");
                        });
                    }
                }

                @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse response) {
                    if (!request.isForMainFrame()) return;
                    int status = response.getStatusCode();
                    if (status == 429 || status >= 500) timer.post(() -> {
                        if (!finished) fail("IrenYou è temporaneamente indisponibile. Riprova più tardi.");
                    });
                }

                @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return request.isForMainFrame() && !official(request.getUrl().toString());
                }
            });
            WebViewCompat.addDocumentStartJavaScript(portal, script("iren-diagnostic.js") + "\n" + script("iren-sync.js"),
                    Collections.singleton(ORIGIN));
            browserSlot.addView(portal, new FrameLayout.LayoutParams(-1, -1));
            portal.loadUrl(ORIGIN + "/login");
            started = SystemClock.elapsedRealtime();
            timer.postDelayed(this::tick, 600);
        } catch (Exception unavailable) {
            fail("Impossibile avviare IrenYou. Verifica le credenziali salvate e riprova.");
        }
    }

    private String script(String name) throws Exception {
        try (InputStream input = host.getAssets().open(name); Scanner reader = new Scanner(input, "UTF-8")) {
            reader.useDelimiter("\\A");
            return reader.next().replace("\uFEFF", "");
        }
    }

    private static boolean official(String address) {
        if (address == null) return false;
        Uri url = Uri.parse(address);
        return "https".equals(url.getScheme()) && HOST.equals(url.getHost())
                && (url.getPort() == -1 || url.getPort() == 443);
    }

    private void tick() {
        if (finished || host.isFinishing() || portal == null) return;
        long now = SystemClock.elapsedRealtime();
        if (!portalAuthenticated) {
            long sinceVerification = verificationOpened == 0 ? 0 : now - verificationOpened;
            if (now - started >= 75_000 && (verificationOpened == 0 || sinceVerification >= 90_000)) {
                fail("IrenYou non ha completato l’accesso. Riprova e apri la verifica per vedere la richiesta del portale.");
                return;
            }
            if (now - started >= 12_000) {
                progress("In attesa dell’accesso a IrenYou.", true);
            }
        }
        if (now - started >= TIMEOUT) {
            if (tariffOnly) fail("IrenYou non ha completato il recupero del PDF.");
            else complete("IrenYou non ha completato tutte le richieste.");
            return;
        }
        if ("tariff-document".equals(stage) && now >= tariffDeadline) {
            fail("IrenYou non ha restituito il PDF della bolletta selezionata.");
            return;
        }
        if (!callbackPending && official(portal.getUrl())) {
            callbackPending = true;
            String target = tariffInvoice == null ? "null" : "{id:" + JSONObject.quote(tariffInvoice)
                    + ",supply:" + JSONObject.quote(incoming.optString("supply")) + "}";
            portal.evaluateJavascript("typeof costoLuceIrenStep==='function'?JSON.stringify(costoLuceIrenStep("
                    + JSONObject.quote(stage) + "," + target + ")):'{}'", result -> {
                callbackPending = false;
                if (finished || host.isFinishing()) return;
                try {
                    Object decoded = new org.json.JSONTokener(result == null ? "null" : result).nextValue();
                    if (decoded instanceof String) advance(new JSONObject((String) decoded));
                } catch (JSONException invalid) {
                    complete("Risposta IrenYou non leggibile.");
                }
            });
        }
        if (!finished) timer.postDelayed(this::tick, 700);
    }

    private void advance(JSONObject update) throws JSONException {
        switch (update.optString("state")) {
            case "login":
                if (!manualLogin && !submitted && account != null && "/login".equals(Uri.parse(portal.getUrl()).getPath())) {
                    submitted = true;
                    String email = JSONObject.quote(account.getString("email"));
                    String secret = JSONObject.quote(account.getString("password"));
                    portal.evaluateJavascript("window.costoLuceIrenLogin(" + email + "," + secret + ")", accepted -> {
                        if (!"true".equals(accepted)) submitted = false;
                        else account = null;
                    });
                }
                break;
            case "invalid-login":
                fail("IrenYou ha rifiutato l’accesso. Controlla email e password in Impostazioni.");
                break;
            case "blocked-login":
                fail("IrenYou segnala il blocco temporaneo dell’account. Attendi prima di riprovare.");
                break;
            case "signed-in":
                portalAuthenticated = true;
                if (!openingContracts) {
                    openingContracts = true;
                    progress("Ricerca della fornitura luce…", false);
                    portal.loadUrl(ORIGIN + AREA + "servizi-prodotti");
                }
                break;
            case "choose":
                multipleSupplies = true;
                progress("Scegli quale fornitura luce aggiornare.", true);
                showPortal();
                break;
            case "consumption":
                readConsumption(update);
                break;
            case "bills":
                readBills(update);
                break;
            case "tariff-other-supply":
                openNextTariffInvoice();
                break;
            case "tariff-ready":
                int length = update.optInt("bytes");
                if (tariffOnly && length > 0 && length <= 8_000_000) {
                    callbackPending = true;
                    readPdfChunk(new StringBuilder(length), length);
                }
                break;
            default:
                break;
        }
    }

    private void readConsumption(JSONObject update) throws JSONException {
        if (tariffOnly) {
            incoming.put("supply", Uri.decode(update.getString("supply")));
            openBills();
            return;
        }
        boolean isFirstPoll = onContract == 0;
        long now = SystemClock.elapsedRealtime();
        if (isFirstPoll) {
            onContract = now;
            historyProgressAt = now;
            progress("Lettura dei consumi IREN…", false);
        }
        incoming.put("supply", update.getString("supply"));
        JSONObject data = update.optJSONObject("data");
        copy(data, "monthly");
        copy(data, "daily");
        boolean hasMonthly = data != null && data.optJSONArray("monthly") != null;
        boolean hasDaily = data != null && data.optJSONArray("daily") != null;
        if (now - onContract > 10_000) stage = "daily";
        if (!hasMonthly && now - onContract < 20_000) return;
        String week = data == null ? "" : data.optString("dailyWeek");
        if (!week.isEmpty() && !week.equals(lastWeek)) {
            lastWeek = week;
            historyProgressAt = now;
            progress("Storico consumi IREN · settimana dal " + week + "…", false);
        }
        if (update.optBoolean("dailyAvailable") && !update.optBoolean("dailyHistoryComplete")) {
            if (now - historyProgressAt < 25_000 && now - started < 240_000) return;
            historyNote = hasDaily ? "Storico giornaliero recuperato fino all’ultima settimana raggiunta."
                    : "Dettaglio giornaliero IREN non disponibile.";
        }
        if (multipleSupplies) {
            complete("Per più forniture luce vengono aggiornati i consumi della fornitura selezionata.");
            return;
        }
        openBills();
    }

    private void openBills() {
        stage = "bills";
        onBills = SystemClock.elapsedRealtime();
        progress("Lettura delle bollette emesse…", false);
        portal.loadUrl(ORIGIN + AREA + "spese");
    }

    private void readBills(JSONObject update) throws JSONException {
        JSONObject data = update.optJSONObject("data");
        copy(data, "invoices");
        int pages = data == null ? 0 : data.optInt("archivePages");
        if (pages > archivePages) {
            archivePages = pages;
            onBills = SystemClock.elapsedRealtime();
            progress("Lettura delle bollette emesse · pagina " + pages + "…", false);
        }
        if (update.optBoolean("archiveComplete")) {
            if (tariffOnly) {
                JSONArray invoices = incoming.optJSONArray("invoices");
                java.util.List<JSONObject> latestFirst = new java.util.ArrayList<>();
                for (int i = 0; invoices != null && i < invoices.length(); i++) {
                    JSONObject row = invoices.optJSONObject(i);
                    if (row != null && row.optString("id").matches("[A-Za-z0-9_-]{1,64}")
                            && row.optDouble("amount", -1) >= 0) latestFirst.add(row);
                }
                latestFirst.sort((a, b) -> b.optString("issued").compareTo(a.optString("issued")));
                for (JSONObject row : latestFirst) tariffCandidates.add(row.optString("id"));
                openNextTariffInvoice();
            } else complete(historyNote);
        } else if (SystemClock.elapsedRealtime() - onBills > 35_000) {
            if (tariffOnly) fail("IrenYou non ha completato la lettura dell’archivio.");
            else complete((historyNote + " Archivio fatture IREN aggiornato solo in parte.").trim());
        }
    }

    private void openNextTariffInvoice() {
        tariffInvoice = tariffCandidates.poll();
        if (tariffInvoice == null) {
            fail("Nessuna bolletta luce trovata per la fornitura IREN selezionata.");
            return;
        }
        stage = "tariff-document";
        tariffDeadline = SystemClock.elapsedRealtime() + 35_000;
        progress("Recupero del PDF dell’ultima bolletta IREN…", false);
        portal.loadUrl(ORIGIN + AREA + "info-bolletta/" + Uri.encode(tariffInvoice));
    }

    private void readPdfChunk(StringBuilder base64, int total) {
        int length = Math.min(64_000, total - base64.length());
        portal.evaluateJavascript("window.costoLuceIrenPdfChunk(" + base64.length() + "," + length + ")", raw -> {
            if (finished || host.isFinishing()) return;
            try {
                Object decoded = new org.json.JSONTokener(raw).nextValue();
                if (!(decoded instanceof String) || ((String) decoded).length() != length)
                    throw new IllegalArgumentException("PDF incompleto");
                base64.append((String) decoded);
                if (base64.length() < total) {
                    readPdfChunk(base64, total);
                    return;
                }
                JSONObject current = IrenStore.credentials(host).readJson();
                if (!IrenStore.isSelected(host) || current == null || !authProfile.equals(current.optString("profile")))
                    throw new IllegalStateException("Fornitura cambiata");
                byte[] pdf = java.util.Base64.getDecoder().decode(base64.toString());
                if (pdf.length < 5 || pdf.length > 6_000_000 || pdf[0] != '%' || pdf[1] != 'P'
                        || pdf[2] != 'D' || pdf[3] != 'F' || pdf[4] != '-')
                    throw new IllegalArgumentException("PDF non valido");
                dispose();
                host.onIrenTariffPdf(pdf);
            } catch (Exception invalid) {
                fail("Il PDF IREN non è leggibile.");
            }
        });
    }

    private void copy(JSONObject data, String key) throws JSONException {
        if (data == null) return;
        JSONArray values = data.optJSONArray(key);
        if (values != null && values.length() > 0) incoming.put(key, values);
    }

    private void complete(String note) {
        try {
            JSONObject current = IrenStore.credentials(host).readJson();
            if (current == null || !authProfile.equals(current.optString("profile"))) {
                fail("L’account IREN è cambiato durante l’aggiornamento.");
                return;
            }
            if (IrenStore.update(host, incoming)) {
                dispose();
                JSONArray monthly = incoming.optJSONArray("monthly");
                JSONArray daily = incoming.optJSONArray("daily");
                JSONArray invoices = incoming.optJSONArray("invoices");
                String counts = "Ricevuti da IrenYou · mesi " + count(monthly)
                        + " · giorni " + count(daily) + " · fatture luce " + count(invoices) + ".";
                host.onIrenSyncFinished(note.isEmpty() ? counts : counts + " " + note, false);
                return;
            }
        } catch (Exception invalid) {
            fail("Impossibile salvare i dati IREN.");
            return;
        }
        fail(note.isEmpty() ? "Nessun dato IREN ricevuto. Verifica l’accesso e la fornitura luce." : note);
    }

    private void progress(String text, boolean verification) {
        if (text.equals(message)) return;
        message = text;
        if (status != null) status.setText(text);
        host.onIrenSyncStatus(text, true, verification, false);
    }

    void showPortal() {
        if (finished || portal == null || overlay != null) return;
        if (!portalAuthenticated) {
            manualLogin = true;
            verificationOpened = SystemClock.elapsedRealtime();
        }
        overlay = new LinearLayout(host);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setBackgroundColor(0xff081d34);
        Button close = new Button(host);
        close.setText("Torna all’app");
        close.setAllCaps(false);
        close.setOnClickListener(view -> hidePortal());
        overlay.addView(close);
        status = new TextView(host);
        status.setTextColor(0xffeef6ff);
        status.setText(message);
        overlay.addView(status);
        browserSlot.removeView(portal);
        portal.setFocusable(true);
        overlay.addView(portal, new LinearLayout.LayoutParams(-1, 0, 1));
        container.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
    }

    boolean hidePortal() {
        if (overlay == null) return false;
        overlay.removeView(portal);
        container.removeView(overlay);
        overlay = null;
        status = null;
        portal.setFocusable(false);
        browserSlot.addView(portal, new FrameLayout.LayoutParams(-1, -1));
        return true;
    }

    private static int count(JSONArray rows) { return rows == null ? 0 : rows.length(); }

    private void fail(String text) {
        dispose();
        if (tariffOnly) host.onIrenTariffFailure(text);
        else host.onIrenSyncFinished(text + " I dati salvati restano disponibili.", true);
    }

    void dispose() {
        finished = true;
        account = null;
        timer.removeCallbacksAndMessages(null);
        if (portal != null) {
            hidePortal();
            browserSlot.removeView(portal);
            portal.destroy();
            portal = null;
        }
        if (browserSlot != null) container.removeView(browserSlot);
    }
}
