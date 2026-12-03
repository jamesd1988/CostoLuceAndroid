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
    private static final String UNIT = "(?:€|euro)\\s*/\\s*(?:kWh|(?:(?:kW|cliente)\\s*/\\s*)?(?:giorn[oi]|mes[ei]|ann[oi])|kW|cliente)\\b|%";
    private static final String QUANTITY_UNIT = "(?:\\s+(?:kWh|giorn[oi]|mes[ei]|kW|ann[oi]|€))?";
    private static final String VAT_COLUMN = "(?:\\s+(?:" + NUMBER + "\\s*%|\\(?V\\d{1,2}\\)?))?";
    private static final String END = VAT_COLUMN + "\\s+(" + NUMBER + ")(?:\\s*(?:€|euro))?" + VAT_COLUMN + "$";
    private static final Pattern UNIT_PRICE = pattern("^(.+?)\\s+(" + UNIT + ")\\s*(" + NUMBER + ")\\s+(?:(?:mesi|mese|giorni|giorno)\\s*)?(" + NUMBER + ")" + QUANTITY_UNIT + END);
    private static final Pattern PRICE_UNIT = pattern("^(.+?)\\s+(" + NUMBER + ")" + QUANTITY_UNIT + "\\s+(" + NUMBER + ")\\s*(" + UNIT + ")" + END);
    private static final Pattern QUANTITY_FIRST = pattern("^(.+?)\\s+(" + NUMBER + ")" + QUANTITY_UNIT + "\\s+(" + UNIT + ")\\s*(" + NUMBER + ")" + END);
    private static final Pattern UNIT_MARKER = pattern(UNIT);
    private static final Pattern TITLE = pattern("^(?:elementi di dettaglio|quadro di dettaglio|dettaglio degli importi fatturati|dettaglio dei corrispettivi|dettaglio importi della bolletta sintetica)(?:$|\\s+(?:della|dell[’']|per)\\b.*|\\s*[:·–-].*)");
    private static final Pattern HEADER = pattern("(?:prezz[oi]|corrispettiv[oi]|cost[oi])\\s+unitari[oi]\\b");
    private static final Pattern OTHER_CHARGE = pattern("^(?:totale|subtotale)\\b|\\b(?:canone (?:rai|tv)|deposito|ricalcol\\w*|conguagl\\w*|mora|arretrat\\w*|bonus|indennizz\\w*|rateizz\\w*)\\b");
    private static final Pattern OTHER_SUPPLY = pattern("^(?:spesa (?:per (?:la vendita di |il )?)?|fornitura (?:di )?)gas(?: naturale)?(?:\\s*[:·–-].*)?$");
    private static final Pattern COLUMN_HEADER = pattern("^Descrizione Cod\\. IVA Periodo di riferimento Unità di misura Quantità Totale$");
    private static final Pattern ENEL_POWER = pattern("^(.+?)\\s+(" + NUMBER + ")\\s+kW\\s+(" + NUMBER + ")\\s+mesi?\\s*(" + NUMBER + ")\\s+(" + NUMBER + ")$");
    private static final Pattern ENEL_IVA = pattern("^(IVA)\\s+(" + NUMBER + ")% su imponibile di euro (" + NUMBER + ")\\s*€\\s*(" + NUMBER + ")$");
    private static final Pattern ENEL_V1 = pattern("\\s+(V\\d{1,2})(?:\\s+dal (\\d{2}/\\d{2}/\\d{2,4}) al (\\d{2}/\\d{2}/\\d{2,4}))?$");
    private static final Pattern IREN_PERIOD = pattern("\\s+(\\d{2}/\\d{2}/\\d{4})\\s*[-–]\\s*(\\d{2}/\\d{2}/\\d{4})$");
    private static final Pattern IREN_IVA = pattern("^(IVA(?: AGEVOLATA| ORDINARIA)?)\\s*\\((" + NUMBER + ")%\\) su imponibile euro (" + NUMBER + ")\\s+(" + NUMBER + ")\\s*€?$");
    private static final Pattern SECTION = pattern("^(Spesa per .+|Componenti relative ai meccanismi perequativi|Oneri generali .+\\(Asos\\)|Rimanenti oneri generali \\(Arim\\)|Imposte e iva|Totale imposte Importo .+)$");
    private static final Pattern INVOICE_TOTAL = pattern("^Totale bolletta\\s+(" + NUMBER + ")\\s*€?$");
    private static final BigDecimal CENT = new BigDecimal("0.01");

    static final class Row {
        final String name, unit, period;
        final BigDecimal price, quantity, billed, calculated;
        String section = "";

        Row(String name, String unit, String price, String quantity, String billed) {
            Matcher fiscal = ENEL_V1.matcher(name);
            if (fiscal.find()) {
                this.name = name.substring(0, fiscal.start());
                period = fiscal.group(2) == null ? "" : fiscal.group(2) + " – " + fiscal.group(3);
            } else {
                Matcher dated = IREN_PERIOD.matcher(name);
                boolean dateFound = dated.find();
                this.name = dateFound ? name.substring(0, dated.start()) : name;
                period = dateFound ? dated.group(1) + " – " + dated.group(2) : "";
            }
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
            if (unit.endsWith("/kw")) return "Potenza del periodo indicato";
            if (unit.contains("/kw/")) return "Potenza × periodo";
            return "Quota fissa per il periodo";
        }

        boolean matches() {
            return billed.subtract(calculated).abs().compareTo(CENT) <= 0;
        }
    }

    final List<Row> rows = new ArrayList<>();
    int unrecognized;
    BigDecimal invoiceTotal;
    String provider = "";

    static PdfTariffPreview parse(String text) {
        PdfTariffPreview result = new PdfTariffPreview();
        boolean detail = false, table = false;
        String preceding = "", section = "";
        String[] lines = text.split("\\R");
        for (int i = 0; i < lines.length; i++) {
            String line = normalized(lines[i]);
            if (TITLE.matcher(line).matches()) {
                detail = true;
                table = false;
                continue;
            }
            if (OTHER_SUPPLY.matcher(line).matches()) {
                detail = table = false;
                continue;
            }
            if (detail && SECTION.matcher(line).matches()) section = line;
            if (detail && COLUMN_HEADER.matcher(line).matches()) result.provider = "enel";
            if (detail && line.toLowerCase(Locale.ROOT).startsWith("unità di misura costo unitario quantità totale iva"))
                result.provider = "iren";
            if (table) {
                Matcher total = INVOICE_TOTAL.matcher(line);
                if (total.matches()) {
                    result.invoiceTotal = number(total.group(1));
                    break;
                }
            }
            if (detail && !table && (HEADER.matcher(preceding + " " + line).find() || COLUMN_HEADER.matcher(line).matches())) {
                table = true;
                continue;
            }
            preceding = line;
            if (!table || OTHER_CHARGE.matcher(line).find()) continue;
            Row row = null;
            if (line.equals("€/kW di potenza") && i + 2 < lines.length
                    && normalized(lines[i + 2]).equals("impegnata/ mese")) {
                Matcher power = ENEL_POWER.matcher(normalized(lines[i + 1]));
                if (power.matches()) {
                    BigDecimal quantity = number(power.group(3)).multiply(number(power.group(4)));
                    row = new Row(power.group(1), "€/kW/mese", power.group(2), quantity.toPlainString(), power.group(5));
                    i += 2;
                }
            } else if (line.endsWith("(DISPbt, parte") && i + 2 < lines.length
                    && normalized(lines[i + 2]).equals("fissa)")) {
                row = parseRow(line + " fissa) " + normalized(lines[i + 1]));
                if (row != null) i += 2;
            } else {
                Matcher tax = ENEL_IVA.matcher(line);
                if (!tax.matches()) tax = IREN_IVA.matcher(line);
                if (tax.matches()) row = new Row(tax.group(1), "%", tax.group(2), tax.group(3), tax.group(4));
                else if (UNIT_MARKER.matcher(line).find()) row = parseRow(line);
                else continue;
            }
            if (row == null) result.unrecognized++;
            else {
                row.section = section;
                result.rows.add(row);
            }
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

    private static String normalized(String raw) {
        return raw.replace('\u00a0', ' ').replace('\u202f', ' ').replaceAll("\\s+", " ").trim();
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
        BigDecimal sum = BigDecimal.ZERO;
        String previousSection = "";
        for (Row row : rows) {
            if (row.matches()) verified++;
            sum = sum.add(row.billed);
            if (!row.section.isEmpty() && !row.section.equals(previousSection)) {
                text.append(row.section).append("\n\n");
                previousSection = row.section;
            }
            text.append(row.name).append(" · ").append(row.basis()).append('\n')
                    .append(row.period.isEmpty() ? "" : row.period + "\n")
                    .append(decimal(row.price)).append(' ').append(row.unit.equals("€/kwh") ? "€/kWh" : row.unit)
                    .append(" × ").append(decimal(row.quantity)).append(" → ").append(decimal(row.calculated)).append(" €")
                    .append(" · in fattura ").append(decimal(row.billed)).append(" €")
                    .append(row.matches() ? "\n\n" : " · Da verificare\n\n");
        }
        String total = invoiceTotal == null ? "" : "\nSomma delle righe: " + decimal(sum) + " € · Totale bolletta: "
                + decimal(invoiceTotal) + " €" + (sum.compareTo(invoiceTotal) == 0 ? " · Coincide" : " · Da verificare");
        return verified + " righe con importo verificato su " + rows.size()
                + (unrecognized == 0 ? "." : ". Altre righe da leggere: " + unrecognized + ".")
                + total + "\n\n" + text;
    }

    private PdfTariffPreview() {}
}
