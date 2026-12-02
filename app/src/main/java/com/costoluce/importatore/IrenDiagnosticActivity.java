package com.costoluce.importatore;

import android.app.Activity;
import android.app.AlertDialog;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.IOException;
import java.io.InputStream;
import java.text.NumberFormat;
import java.util.Collections;
import java.util.Locale;

public final class IrenDiagnosticActivity extends Activity {
    private static final String HOST = "clienti.irenyou.gruppoiren.it";
    private static final String ORIGIN = "https://" + HOST;
    private static final int BACKGROUND = 0xff081d34;
    private static final int TEXT = 0xffeef6ff;
    private WebView portal;
    private final JSONObject staged = new JSONObject();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        boolean importMode = getIntent().getBooleanExtra("import", false);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BACKGROUND);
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

        LinearLayout header = new LinearLayout(this);
        header.setGravity(android.view.Gravity.CENTER_VERTICAL);
        root.addView(header);
        Button close = button("Chiudi", this::finish);
        header.addView(close);
        TextView title = label(importMode ? "Aggiorna da IREN" : "Diagnostica IREN · beta", 18);
        title.setPadding(dp(8), dp(6), dp(8), dp(6));
        header.addView(title);

        TextView status = label(importMode ? "Apri lo Storico consumi della fornitura luce o l’archivio Bollette. Poi tocca Usa nei grafici." : "Accedi a IrenYou. Apri lo storico, il dettaglio giornaliero e una bolletta luce, poi tocca Leggi dati.", 13);
        status.setPadding(dp(12), dp(4), dp(12), dp(8));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            status.setText("Aggiorna Android System WebView o Chrome per avviare la diagnostica IREN.");
            return;
        }

        final String script;
        try (InputStream input = getAssets().open("iren-diagnostic.js");
             java.util.Scanner reader = new java.util.Scanner(input, "UTF-8")) {
            reader.useDelimiter("\\A");
            script = reader.next().replace("\uFEFF", "");
        } catch (IOException | java.util.NoSuchElementException exception) {
            status.setText("Diagnostica IREN non disponibile in questa installazione.");
            return;
        }

        portal = new WebView(this);
        portal.setSaveEnabled(false);
        if (Build.VERSION.SDK_INT >= 26) {
            portal.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        }
        WebSettings settings = portal.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        portal.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame() || isOfficial(request.getUrl())) return false;
                status.setText("Questa finestra apre le pagine del portale ufficiale IrenYou.");
                return true;
            }
        });
        WebViewCompat.addDocumentStartJavaScript(portal, script, Collections.singleton(ORIGIN));
        root.addView(portal, new LinearLayout.LayoutParams(-1, 0, 1));
        if (importMode) {
            LinearLayout links = new LinearLayout(this);
            links.addView(button("Forniture", () -> navigate("/area-riservata/servizi-prodotti")),
                    new LinearLayout.LayoutParams(0, -2, 1));
            links.addView(button("Bollette", () -> navigate("/area-riservata/spese")),
                    new LinearLayout.LayoutParams(0, -2, 1));
            root.addView(links);
        }
        root.addView(button(importMode ? "Usa nei grafici" : "Leggi dati", () -> readSnapshot(importMode)));
        portal.loadUrl(ORIGIN + "/login");
    }

    private boolean isOfficial(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getHost())
                && (url.getPort() == -1 || url.getPort() == 443);
    }

    private void navigate(String path) {
        collect(snapshot -> {
            stage(snapshot);
            portal.loadUrl(ORIGIN + path);
        });
    }

    private void readSnapshot(boolean importMode) {
        collect(snapshot -> {
            if (!importMode) {
                showSnapshot(snapshot);
                return;
            }
            stage(snapshot);
            if (IrenStore.update(this, staged)) {
                setResult(RESULT_OK);
                finish();
            } else {
                new AlertDialog.Builder(this).setMessage("Apri Storico consumi della fornitura luce o Bollette, attendi il caricamento e riprova.")
                        .setPositiveButton("Chiudi", null).show();
            }
        });
    }

    private void stage(JSONObject snapshot) throws JSONException {
        for (String section : new String[]{"monthly", "daily", "invoices"}) {
            JSONArray rows = snapshot.optJSONArray(section);
            if (rows != null && rows.length() > 0) staged.put(section, rows);
        }
        staged.put("view", snapshot.optString("view", ""));
    }

    private interface SnapshotAction {
        void run(JSONObject snapshot) throws JSONException;
    }

    private void collect(SnapshotAction action) {
        String url = portal.getUrl();
        if (url == null || !isOfficial(Uri.parse(url))) return;
        portal.evaluateJavascript(
                "typeof window.costoLuceIrenSnapshot==='function'?window.costoLuceIrenSnapshot():'{}'",
                result -> {
                    if (isFinishing() || isDestroyed()) return;
                    try {
                        Object decoded = new JSONTokener(result == null ? "null" : result).nextValue();
                        JSONObject snapshot = decoded instanceof String ? new JSONObject((String) decoded) : new JSONObject();
                        action.run(snapshot);
                    } catch (JSONException exception) {
                        new AlertDialog.Builder(this).setMessage("Risposta IrenYou non leggibile.").setPositiveButton("Chiudi", null).show();
                    }
                });
    }

    private void showSnapshot(JSONObject snapshot) throws JSONException {
        NumberFormat energy = NumberFormat.getNumberInstance(Locale.ITALY);
        energy.setMaximumFractionDigits(3);
        NumberFormat euros = NumberFormat.getCurrencyInstance(Locale.ITALY);
        StringBuilder report = new StringBuilder("Storico consumi");
        JSONArray months = snapshot.optJSONArray("monthly");
        if (months == null || months.length() == 0) report.append("\nApri Storico consumi nella fornitura luce.");
        else for (int i = 0; i < Math.min(3, months.length()); i++) {
            JSONObject month = months.getJSONObject(i);
            report.append('\n').append(month.getString("month")).append("   ")
                    .append(energy.format(month.getDouble("kwh"))).append(" kWh");
            if (!month.isNull("type")) report.append(" · ").append(month.getString("type"));
        }

        report.append("\n\nDettaglio giornaliero");
        JSONArray days = snapshot.optJSONArray("daily");
        if (days == null || days.length() == 0) report.append("\nApri Dettaglio consumi e scegli una settimana.");
        else {
            double total = 0;
            for (int i = 0; i < days.length(); i++) {
                JSONObject day = days.getJSONObject(i);
                double kwh = day.getDouble("kwh");
                total += kwh;
                report.append('\n').append(day.getString("date")).append("   ")
                        .append(energy.format(kwh)).append(" kWh");
            }
            report.append("\nTotale delle ").append(days.length()).append(" giornate ricevute   ")
                    .append(energy.format(total)).append(" kWh");
        }

        report.append("\n\nDettaglio bolletta");
        JSONObject bill = snapshot.optJSONObject("bill");
        if (bill == null) report.append("\nApri il dettaglio di una bolletta luce emessa.");
        else {
            report.append("\nEmessa il ").append(bill.isNull("issued") ? "—" : bill.getString("issued"));
            report.append("\nImporto fattura   ").append(euros.format(bill.getDouble("amount")));
            report.append("\nDa pagare   ").append(bill.isNull("outstanding") ? "—" : euros.format(bill.getDouble("outstanding")));
            report.append("\nAddebito canone   ").append(bill.isNull("tvFee") ? "non indicato" : euros.format(bill.getDouble("tvFee")));
        }

        ScrollView scroll = new ScrollView(this);
        TextView contents = new TextView(this);
        contents.setText(report);
        contents.setTextSize(15);
        contents.setTextIsSelectable(true);
        contents.setPadding(dp(24), dp(12), dp(24), dp(16));
        scroll.addView(contents);
        new AlertDialog.Builder(this).setTitle("Dati letti da IrenYou").setView(scroll)
                .setPositiveButton("Chiudi", null).show();
    }

    private TextView label(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(TEXT);
        return view;
    }

    private Button button(String text, Runnable click) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setOnClickListener(view -> click.run());
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override protected void onDestroy() {
        if (portal != null) {
            if (portal.getParent() instanceof LinearLayout) {
                ((LinearLayout) portal.getParent()).removeView(portal);
            }
            portal.destroy();
            portal = null;
        }
        super.onDestroy();
    }
}
