package com.costoluce.importatore;

import android.app.Activity;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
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

public final class IrenSyncActivity extends Activity {
    private static final String HOST = "clienti.irenyou.gruppoiren.it";
    private static final String ORIGIN = "https://" + HOST;
    private static final String AREA = "/area-riservata/";
    private static final long TIMEOUT = 100_000;
    private final Handler timer = new Handler(android.os.Looper.getMainLooper());
    private final JSONObject incoming = new JSONObject();
    private WebView portal;
    private TextView status;
    private JSONObject account;
    private boolean submitted;
    private boolean openingContracts;
    private boolean multipleSupplies;
    private boolean finished;
    private boolean callbackPending;
    private String stage = "consumption";
    private long started;
    private long onContract;
    private long onBills;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xff081d34);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }
        setContentView(root);
        Button close = new Button(this);
        close.setText("Chiudi");
        close.setAllCaps(false);
        close.setOnClickListener(view -> finish());
        root.addView(close);
        status = new TextView(this);
        status.setTextColor(0xffeef6ff);
        status.setTextSize(15);
        int padding = Math.round(14 * getResources().getDisplayMetrics().density);
        status.setPadding(padding, padding, padding, padding);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status);
        status.setText("Accesso a IrenYou in corso…");

        try {
            account = IrenStore.credentials(this).readJson();
            if (account == null) {
                fail("Inserisci l’email e la password IREN nelle impostazioni.");
                return;
            }
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                    || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                fail("Aggiorna Android System WebView o Chrome per collegare IREN.");
                return;
            }
            portal = new WebView(this);
            WebViewCompat.setProfile(portal, account.getString("profile"));
            portal.setSaveEnabled(false);
            if (Build.VERSION.SDK_INT >= 26) portal.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            WebSettings settings = portal.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            portal.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return request.isForMainFrame() && !official(request.getUrl().toString());
                }
            });
            WebViewCompat.addDocumentStartJavaScript(portal, script("iren-diagnostic.js") + "\n" + script("iren-sync.js"),
                    Collections.singleton(ORIGIN));
            root.addView(portal, new LinearLayout.LayoutParams(-1, 0, 1));
            portal.loadUrl(ORIGIN + "/login");
            started = SystemClock.elapsedRealtime();
            timer.postDelayed(this::tick, 600);
        } catch (Exception unavailable) {
            fail("Impossibile avviare IrenYou. Verifica le credenziali salvate e riprova.");
        }
    }

    private String script(String name) throws Exception {
        try (InputStream input = getAssets().open(name); Scanner reader = new Scanner(input, "UTF-8")) {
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
        if (finished || isFinishing() || portal == null) return;
        long now = SystemClock.elapsedRealtime();
        if (now - started >= TIMEOUT) {
            complete("IrenYou non ha completato tutte le richieste.");
            return;
        }
        if (!callbackPending && official(portal.getUrl())) {
            callbackPending = true;
            portal.evaluateJavascript("typeof costoLuceIrenStep==='function'?JSON.stringify(costoLuceIrenStep("
                    + JSONObject.quote(stage) + ")):'{}'", result -> {
                callbackPending = false;
                if (finished || isFinishing()) return;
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
                if (!submitted && account != null && "/login".equals(Uri.parse(portal.getUrl()).getPath())) {
                    submitted = true;
                    String email = JSONObject.quote(account.getString("email"));
                    String secret = JSONObject.quote(account.getString("password"));
                    portal.evaluateJavascript("window.costoLuceIrenLogin(" + email + "," + secret + ")", accepted -> {
                        if ("false".equals(accepted)) submitted = false;
                        else account = null;
                    });
                    status.setText("Accesso a IrenYou. Se il portale chiede una verifica, completala qui.");
                }
                break;
            case "signed-in":
                if (!openingContracts) {
                    openingContracts = true;
                    status.setText("Ricerca della fornitura luce…");
                    portal.loadUrl(ORIGIN + AREA + "servizi-prodotti");
                }
                break;
            case "choose":
                multipleSupplies = true;
                status.setText("Hai più forniture luce. Tocca quella da aggiornare.");
                break;
            case "consumption":
                readConsumption(update);
                break;
            case "bills":
                readBills(update.optJSONObject("data"));
                break;
            default:
                break;
        }
    }

    private void readConsumption(JSONObject update) throws JSONException {
        boolean isFirstPoll = onContract == 0;
        long now = SystemClock.elapsedRealtime();
        if (isFirstPoll) {
            onContract = now;
            status.setText("Lettura dei consumi IREN…");
        }
        incoming.put("supply", update.getString("supply"));
        JSONObject data = update.optJSONObject("data");
        copy(data, "monthly");
        copy(data, "daily");
        boolean hasMonthly = data != null && data.optJSONArray("monthly") != null;
        boolean hasDaily = data != null && data.optJSONArray("daily") != null;
        if (now - onContract > 10_000) stage = "daily";
        if (!hasMonthly && now - onContract < 20_000) return;
        if (update.optBoolean("dailyAvailable") && !hasDaily && now - onContract < 30_000) return;
        if (multipleSupplies) {
            complete("Per più forniture luce vengono aggiornati i consumi della fornitura selezionata.");
            return;
        }
        stage = "bills";
        onBills = now;
        status.setText("Lettura delle bollette emesse…");
        portal.loadUrl(ORIGIN + AREA + "spese");
    }

    private void readBills(JSONObject data) throws JSONException {
        copy(data, "invoices");
        if (data != null && data.optJSONArray("invoices") != null) {
            complete(incoming.has("monthly") ? "" : "Storico mensile IREN assente per questa richiesta.");
        } else if (SystemClock.elapsedRealtime() - onBills > 20_000) {
            complete("Archivio bollette IREN non disponibile per questa richiesta.");
        }
    }

    private void copy(JSONObject data, String key) throws JSONException {
        if (data == null) return;
        JSONArray values = data.optJSONArray(key);
        if (values != null && values.length() > 0) incoming.put(key, values);
    }

    private void complete(String note) {
        try {
            if (IrenStore.update(this, incoming)) {
                finished = true;
                timer.removeCallbacksAndMessages(null);
                if (!note.isEmpty()) android.widget.Toast.makeText(this, note, android.widget.Toast.LENGTH_LONG).show();
                finish();
                return;
            }
        } catch (JSONException invalid) {
            fail("Impossibile salvare i dati IREN.");
            return;
        }
        fail(note.isEmpty() ? "Nessun dato IREN ricevuto. Verifica l’accesso e la fornitura luce." : note);
    }

    private void fail(String message) {
        finished = true;
        account = null;
        status.setText(message + " I dati salvati restano disponibili.");
        timer.removeCallbacksAndMessages(null);
    }

    @Override protected void onDestroy() {
        finished = true;
        account = null;
        timer.removeCallbacksAndMessages(null);
        if (portal != null) {
            if (portal.getParent() instanceof LinearLayout) ((LinearLayout) portal.getParent()).removeView(portal);
            portal.destroy();
            portal = null;
        }
        super.onDestroy();
    }
}
