package com.costoluce.importatore;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reads verifiable line items from an electricity invoice's detailed price table. */
final class PdfTariffPreview {
    private static final String NUMBER = "[+−-]?(?:\\d{1,3}(?:\\.\\d{3})+,\\d+|\\d+(?:[,.]\\d+)?)";
    private static final String UNIT = "(?:€|euro)\\s*/\\s*(?:kWh|(?:kW\\s*/\\s*)?(?:giorn[oi]|mes[ei]|ann[oi]))|%";
    private static final String QUANTITY_UNIT = "(?:\\s+(?:kWh|giorn[oi]|mes[ei]|kW|ann[oi]|€))?";
    private static final String VAT_COLUMN = "(?:\\s+(?:" + NUMBER + "\\s*%|\\(?V\\d{1,2}\\)?))?";
    private static final String END = VAT_COLUMN + "\\s+(" + NUMBER + ")(?:\\s*(?:€|euro))?" + VAT_COLUMN + "$";
    private static final Pattern UNIT_PRICE = pattern("^(.+?)\\s+(" + UNIT + ")\\s*(" + NUMBER + ")\\s+(" + NUMBER + ")" + QUANTITY_UNIT + END);
    private static final Pattern PRICE_UNIT = pattern("^(.+?)\\s+(" + NUMBER + ")" + QUANTITY_UNIT + "\\s+(" + NUMBER + ")\\s*(" + UNIT + ")" + END);
    private static final Pattern QUANTITY_FIRST = pattern("^(.+?)\\s+(" + NUMBER + ")" + QUANTITY_UNIT + "\\s+(" + UNIT + ")\\s*(" + NUMBER + ")" + END);
    private static final Pattern UNIT_MARKER = pattern(UNIT);
    private static final Pattern TITLE = pattern("^(?:elementi di dettaglio|quadro di dettaglio|dettaglio degli importi fatturati|dettaglio dei corrispettivi|dettaglio importi della bolletta sintetica)(?:$|\\s+(?:della|dell[’']|per)\\b.*|\\s*[:·–-].*)");
    private static final Pattern HEADER = pattern("(?:prezz[oi]|corrispettiv[oi]|cost[oi])\\s+unitari[oi]\\b");
    private static final Pattern OTHER_CHARGE = pattern("^(?:totale|subtotale)\\b|\\b(?:canone (?:rai|tv)|deposito|ricalcol\\w*|conguagl\\w*|mora|arretrat\\w*|bonus|indennizz\\w*|rateizz\\w*)\\b");
    private static final Pattern OTHER_SUPPLY = pattern("^(?:spesa (?:per (?:la vendita di |il )?)?|fornitura (?:di )?)gas(?: naturale)?(?:\\s*[:·–-].*)?$");
    private static final BigDecimal CENT = new BigDecimal("0.01");

    static final class Row {
        final String name, unit;
        final BigDecimal price, quantity, billed, calculated;

        Row(String name, String unit, String price, String quantity, String billed) {
            this.name = name;
            this.unit = unit.replaceAll("\\s+", "").toLowerCase(Locale.ROOT).replace("euro", "€");
            this.price = number(price);
            this.quantity = number(quantity);
            this.billed = number(billed);
            BigDecimal product = this.price.multiply(this.quantity);
            if ("%".equals(this.unit)) product = product.movePointLeft(2);
            calculated = product.setScale(2, RoundingMode.HALF_UP);
        }

        String basis() {
            if ("%".equals(unit)) return "Percentuale sull’imponibile";
            if (unit.endsWith("/kwh")) return "Dipende dai kWh";
            if (unit.contains("/kw/")) return "Potenza × periodo";
            return "Quota fissa per il periodo";
        }

        boolean matches() {
            return billed.subtract(calculated).abs().compareTo(CENT) <= 0;
        }
    }

    final List<Row> rows = new ArrayList<>();
    int unrecognized;

    static PdfTariffPreview parse(String text) {
        PdfTariffPreview result = new PdfTariffPreview();
        boolean detail = false, table = false;
        String preceding = "";
        for (String raw : text.split("\\R")) {
            String line = raw.replace('\u00a0', ' ').replace('\u202f', ' ').replaceAll("\\s+", " ").trim();
            if (TITLE.matcher(line).matches()) {
                detail = true;
                table = false;
                continue;
            }
            if (OTHER_SUPPLY.matcher(line).matches()) {
                detail = table = false;
                continue;
            }
            if (detail && !table && HEADER.matcher(preceding + " " + line).find()) {
                table = true;
                continue;
            }
            preceding = line;
            if (!table || !UNIT_MARKER.matcher(line).find() || OTHER_CHARGE.matcher(line).find()) continue;
            Row row = parseRow(line);
            if (row == null) result.unrecognized++;
            else result.rows.add(row);
        }
        return result;
    }

    private static Row parseRow(String line) {
        Matcher row = PRICE_UNIT.matcher(line);
        if (row.matches()) return new Row(row.group(1), row.group(4), row.group(3), row.group(2), row.group(5));
        row = QUANTITY_FIRST.matcher(line);
        if (row.matches()) return new Row(row.group(1), row.group(3), row.group(4), row.group(2), row.group(5));
        row = UNIT_PRICE.matcher(line);
        return row.matches() ? new Row(row.group(1), row.group(2), row.group(3), row.group(4), row.group(5)) : null;
    }

    private static BigDecimal number(String value) {
        String plain = value.replace('−', '-');
        if (plain.indexOf(',') >= 0) plain = plain.replace(".", "").replace(',', '.');
        return new BigDecimal(plain);
    }

    private static Pattern pattern(String expression) {
        return Pattern.compile(expression, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    private static String decimal(BigDecimal value) {
        return value.toPlainString().replace('.', ',');
    }

    String message() {
        if (rows.isEmpty()) return "Non ho trovato righe verificabili con quantità, prezzo unitario e importo. "
                + "Seleziona il PDF degli Elementi di dettaglio della bolletta luce.";
        StringBuilder text = new StringBuilder();
        int verified = 0;
        for (Row row : rows) {
            if (row.matches()) verified++;
            text.append(row.name).append(" · ").append(row.basis()).append('\n')
                    .append(decimal(row.price)).append(' ').append(row.unit.equals("€/kwh") ? "€/kWh" : row.unit)
                    .append(" × ").append(decimal(row.quantity)).append(" → ").append(decimal(row.calculated)).append(" €")
                    .append(" · in fattura ").append(decimal(row.billed)).append(" €")
                    .append(row.matches() ? "\n\n" : " · Da verificare\n\n");
        }
        return verified + " righe con importo verificato su " + rows.size()
                + (unrecognized == 0 ? "." : ". Altre righe da leggere: " + unrecognized + ".")
                + "\n\n" + text;
    }

    private PdfTariffPreview() {}
}
