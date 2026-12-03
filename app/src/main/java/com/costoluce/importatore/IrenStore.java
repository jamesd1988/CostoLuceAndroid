package com.costoluce.importatore;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Keeps IrenYou snapshots separate from the Enel archive and widget preferences. */
final class IrenStore {
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("iren_sync_v1", Context.MODE_PRIVATE);
    }

    static boolean isSelected(Context context) {
        return prefs(context).getBoolean("selected", false);
    }

    static void select(Context context, boolean selected) {
        prefs(context).edit().putBoolean("selected", selected).apply();
        CostoLuceWidgetProvider.refresh(context);
    }

    static JSONObject widget(Context context) {
        try {
            return new JSONObject(prefs(context).getString("widget", "{}"));
        } catch (JSONException invalid) {
            return new JSONObject();
        }
    }

    static void saveWidget(Context context, String input) {
        if (!isSelected(context) || input == null || input.length() > 12_000) return;
        try {
            JSONObject state = new JSONObject(input);
            if (state.optLong("updatedAt", -1) != read(context).optLong("updatedAt", 0)) return;
            java.time.YearMonth.parse(state.getString("first"));
            java.time.YearMonth.parse(state.getString("last"));
            for (String key : new String[]{"kwhRows", "eurRows", "billRows"}) {
                if (state.getJSONArray(key).length() > 4) return;
            }
            prefs(context).edit().putString("widget", state.toString()).apply();
            CostoLuceWidgetProvider.refresh(context);
        } catch (JSONException | java.time.DateTimeException invalid) {
            // A malformed summary cannot replace the previous widget data.
        }
    }

    static boolean currentWidgetPeriod(JSONObject state) {
        String current = java.time.YearMonth.now(java.time.ZoneId.of("Europe/Rome")).toString();
        return current.compareTo(state.optString("first", "9999-12")) >= 0
                && current.compareTo(state.optString("last", "0000-01")) <= 0;
    }

    static JSONObject read(Context context) {
        try {
            return new JSONObject(prefs(context).getString("snapshot", "{}"));
        } catch (JSONException invalid) {
            return new JSONObject();
        }
    }

    static boolean update(Context context, JSONObject incoming) throws JSONException {
        JSONObject snapshot = read(context);
        String supply = incoming.optString("supply");
        if (!supply.isEmpty() && !supply.equals(snapshot.optString("supply"))) snapshot = new JSONObject();
        if (!supply.isEmpty()) snapshot.put("supply", supply);
        boolean receivedData = false;
        for (String section : new String[]{"monthly", "daily", "invoices"}) {
            JSONArray rows = incoming.optJSONArray(section);
            if (rows == null || rows.length() == 0) continue;
            String key = "monthly".equals(section) ? "month" : "daily".equals(section) ? "date" : "id";
            snapshot.put(section, mergeRows(snapshot.optJSONArray(section), rows, key));
            snapshot.put("view", section);
            receivedData = true;
        }
        if (receivedData) {
            String preferred = incoming.optString("view");
            if ("invoices".equals(preferred) && incoming.optJSONArray(preferred) != null
                    && incoming.optJSONArray(preferred).length() > 0) snapshot.put("view", preferred);
            snapshot.put("updatedAt", System.currentTimeMillis());
            prefs(context).edit().putString("snapshot", snapshot.toString()).apply();
        }
        return receivedData;
    }

    private static JSONArray mergeRows(JSONArray previous, JSONArray latest, String rowKey) {
        java.util.Map<String, JSONObject> rows = new java.util.LinkedHashMap<>();
        for (JSONArray group : new JSONArray[]{previous, latest}) {
            if (group == null) continue;
            for (int i = 0; i < group.length(); i++) {
                JSONObject row = group.optJSONObject(i);
                if (row == null) continue;
                String id = row.optString(rowKey);
                if (!id.isEmpty()) rows.put(id, row);
            }
        }
        return new JSONArray(rows.values());
    }

    static EnelCredentialStore credentials(Context context) {
        return new EnelCredentialStore(context, "iren_secure_settings", "costoluce.iren.v1");
    }

    static void saveAccount(Context context, String email, String password) throws Exception {
        EnelCredentialStore store = credentials(context);
        JSONObject previous;
        try { previous = store.readJson(); } catch (Exception unreadable) { previous = null; }
        boolean sameAccount = previous != null && email.equalsIgnoreCase(previous.optString("email"));
        boolean sameCredentials = sameAccount && password.equals(previous.optString("password"));
        String profile = sameCredentials ? previous.getString("profile") : "iren-" + java.util.UUID.randomUUID();
        store.saveJson(new JSONObject().put("email", email).put("password", password).put("profile", profile));
        if (!sameCredentials) deleteProfile(previous);
        if (!sameAccount) clearSnapshots(context);
    }

    static void removeAccount(Context context) {
        EnelCredentialStore store = credentials(context);
        try { deleteProfile(store.readJson()); } catch (Exception unavailable) { /* Clear encrypted settings below. */ }
        store.clear();
        clearSnapshots(context);
    }

    private static void clearSnapshots(Context context) {
        prefs(context).edit().remove("snapshot").remove("widget").apply();
        CostoLuceWidgetProvider.refresh(context);
    }

    private static void deleteProfile(JSONObject account) {
        if (account == null || !androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.MULTI_PROFILE)) return;
        String profile = account.optString("profile");
        if (!profile.startsWith("iren-")) return;
        try {
            androidx.webkit.ProfileStore.getInstance().deleteProfile(profile);
        } catch (IllegalStateException | IllegalArgumentException unavailable) {
            // A WebView might still be closing. The app will not reuse this profile name.
        }
    }

    private IrenStore() {}
}
