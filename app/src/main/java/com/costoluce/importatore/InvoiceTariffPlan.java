package com.costoluce.importatore;

import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONObject;

/** Converts reconciled calendar-month invoice rows to the calculator's rate model. */
final class InvoiceTariffPlan {
    private static final BigDecimal ZERO = BigDecimal.ZERO;
    private static final BigDecimal ONE = BigDecimal.ONE;

    static JSONObject from(PdfTariffPreview invoice, String provider) throws Exception {
        require(provider.equals(invoice.provider), "Il PDF appartiene a un altro gestore o il gestore è incerto.");
        require(invoice.invoiceTotal != null && invoice.unrecognized == 0 && !invoice.rows.isEmpty(),
                "Il dettaglio della bolletta è incompleto.");
        BigDecimal sum = ZERO, vat = null, vatBase = null;
        YearMonth current = null;
        String section = null;
        Map<YearMonth, Map<String, PdfTariffPreview.Row>> periods = new TreeMap<>();
        for (PdfTariffPreview.Row row : invoice.rows) {
            require(row.matches() && row.price.signum() >= 0 && row.quantity.signum() >= 0,
                    "Ci sono importi o rettifiche da verificare.");
            sum = sum.add(row.billed);
            if ("%".equals(row.unit)) {
                require(vat == null && name(row).startsWith("iva") && row.price.compareTo(new BigDecimal("100")) <= 0,
                        "La fattura contiene più aliquote o basi IVA da verificare.");
                vat = row.price;
                vatBase = row.quantity;
                continue;
            }
            if (!row.section.equals(section)) {
                current = null;
                section = row.section;
            }
            if (!row.period.isEmpty()) current = readFullMonth(row.period);
            require(current != null, "Una voce non ha un mese di competenza riconoscibile.");
            Map<String, PdfTariffPreview.Row> entries = periods.computeIfAbsent(current, ignored -> new LinkedHashMap<>());
            String key = row.section.toLowerCase(Locale.ROOT) + "|" + name(row) + "|" + row.unit;
            require(entries.putIfAbsent(key, row) == null, "Più righe uguali nello stesso mese: verifica il dettaglio.");
        }
        require(sum.compareTo(invoice.invoiceTotal) == 0 && vat != null && !periods.isEmpty(),
                "La somma delle voci non coincide con il totale bolletta.");
        BigDecimal taxable = invoice.rows.stream().filter(row -> !"%".equals(row.unit))
                .map(row -> row.billed).reduce(ZERO, BigDecimal::add);
        require(taxable.compareTo(vatBase) == 0, "La fattura contiene importi con trattamento IVA diverso.");

        BigDecimal power = null;
        Boolean resident = null;
        JSONObject profile = null;
        YearMonth previous = null;
        java.util.Set<String> previousKeys = null;
        for (Map.Entry<YearMonth, Map<String, PdfTariffPreview.Row>> period : periods.entrySet()) {
            require(previous == null || previous.plusMonths(1).equals(period.getKey()), "I mesi di competenza non sono consecutivi.");
            previous = period.getKey();
            Map<String, PdfTariffPreview.Row> entries = period.getValue();
            require(previousKeys == null || previousKeys.equals(entries.keySet()),
                    "Le componenti della tariffa cambiano tra i mesi fatturati.");
            previousKeys = entries.keySet();
            PdfTariffPreview.Row energy = unique(entries, true), excise = unique(entries, false);
            require(energy != null && "€/kwh".equals(energy.unit) && energy.quantity.signum() > 0
                    && excise != null && "€/kwh".equals(excise.unit),
                    "Energia monoraria o accisa mensile non identificabile.");
            if (excise.quantity.compareTo(energy.quantity) != 0) {
                double reduced = WidgetPricing.taxableMonthly(energy.quantity.doubleValue());
                require(Math.abs(excise.quantity.doubleValue() - reduced) <= 0.01,
                        "La base dell’accisa non corrisponde al profilo del calcolatore.");
                require(resident == null || resident, "Il regime dell’accisa cambia nel periodo fatturato.");
                resident = true;
            } else if (energy.quantity.compareTo(new BigDecimal("370")) < 0) {
                require(resident == null || !resident, "Il regime dell’accisa cambia nel periodo fatturato.");
                resident = false;
            }
            JSONArray rates = new JSONArray();
            for (PdfTariffPreview.Row row : entries.values()) {
                if (row == energy || row == excise) continue;
                BigDecimal value = row.price;
                boolean fixed;
                if ("€/kwh".equals(row.unit)) {
                    fixed = false;
                    if ("perdite di rete".equals(name(row))) {
                        value = value.multiply(row.quantity).divide(energy.quantity, MathContext.DECIMAL64);
                    } else {
                        require(row.quantity.compareTo(energy.quantity) == 0,
                                "Ci sono fasce o scaglioni che richiedono un calcolo separato.");
                    }
                } else if ("€/kw".equals(row.unit) || "€/kw/mese".equals(row.unit)) {
                    fixed = true;
                    require(row.quantity.signum() > 0 && (power == null || power.compareTo(row.quantity) == 0),
                            "La potenza impegnata cambia nel periodo fatturato.");
                    power = row.quantity;
                    value = value.multiply(power);
                } else {
                    require(("€/cliente".equals(row.unit) || "€/cliente/mese".equals(row.unit) || "€/mese".equals(row.unit))
                            && row.quantity.compareTo(ONE) == 0, "Una quota non è esprimibile per un mese intero.");
                    fixed = true;
                }
                require(value.compareTo(new BigDecimal("1000")) <= 0, "Prezzo unitario fuori intervallo.");
                if (value.signum() != 0) rates.put(new JSONObject().put("name", displayName(row))
                        .put("value", value.doubleValue()).put("type", fixed ? "fixed" : "variable"));
            }
            require(rates.length() <= 30 && energy.price.compareTo(new BigDecimal("1000")) <= 0
                    && excise.price.compareTo(new BigDecimal("1000")) <= 0, "Il profilo supera i limiti del calcolatore.");
            // Each calendar month has its own rows. The last month supplies the next estimate.
            profile = new JSONObject().put("provider", provider).put("month", period.getKey().toString())
                    .put("energy", energy.price.doubleValue()).put("excise", excise.price.doubleValue())
                    .put("vat", vat.doubleValue()).put("rows", rates);
        }
        if (resident != null) profile.put("resident", resident);
        return profile;
    }

    private static PdfTariffPreview.Row unique(Map<String, PdfTariffPreview.Row> entries, boolean energy) {
        PdfTariffPreview.Row result = null;
        for (PdfTariffPreview.Row row : entries.values()) {
            String name = name(row);
            boolean match = energy ? ("energia".equals(name) || "prezzo di vendita di energia elettrica".equals(name))
                    : ("accisa sull'energia elettrica".equals(name) || "imposte domestici".equals(name));
            if (match) {
                if (result != null) return null;
                result = row;
            }
        }
        return result;
    }

    private static String name(PdfTariffPreview.Row row) {
        return row.name.trim().toLowerCase(Locale.ROOT).replace('’', '\'');
    }

    private static String displayName(PdfTariffPreview.Row row) {
        String name = row.name.trim();
        if (name.startsWith("Quota ")) {
            String section = row.section.toLowerCase(Locale.ROOT);
            if (section.contains("(asos)")) name = "ASOS · " + name;
            else if (section.contains("(arim)")) name = "ARIM · " + name;
            else if (section.contains("perequativi")) name = "Perequazione · " + name;
            else if (section.contains("rete elettrica")) name = "Rete · " + name;
        }
        return name.length() <= 60 ? name : name.substring(0, 60).trim();
    }

    private static YearMonth readFullMonth(String period) {
        String[] parts = period.split(" – ");
        LocalDate start = date(parts[0]), end = date(parts[1]);
        YearMonth month = YearMonth.from(start);
        require(start.getDayOfMonth() == 1 && end.equals(month.atEndOfMonth()), "La voce copre una frazione di mese o più mesi.");
        return month;
    }

    private static LocalDate date(String value) {
        String[] fields = value.split("/");
        int year = Integer.parseInt(fields[2]);
        return LocalDate.of(year < 100 ? 2000 + year : year, Integer.parseInt(fields[1]), Integer.parseInt(fields[0]));
    }

    private static void require(boolean valid, String reason) {
        if (!valid) throw new IllegalArgumentException(reason);
    }

    private InvoiceTariffPlan() {}
}
