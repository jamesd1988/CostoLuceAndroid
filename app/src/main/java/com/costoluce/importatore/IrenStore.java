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
        boolean receivedData = false;
        for (String section : new String[]{"monthly", "daily", "invoices"}) {
            JSONArray rows = incoming.optJSONArray(section);
            if (rows == null || rows.length() == 0) continue;
            snapshot.put(section, rows);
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

    private IrenStore() {}
}
