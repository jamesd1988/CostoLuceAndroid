package com.costoluce.importatore;

import static org.junit.Assert.*;
import org.junit.Test;

public class InvoiceTariffPlanTest {
    private static final String TWO_MONTHS = """
            ELEMENTI DI DETTAGLIO
            SPESA PER LA MATERIA ENERGIA Importo € 34,00
            Unità di Misura Costo Unitario Quantità Totale IVA
            Prezzo di vendita di energia elettrica 01/01/2026 - 31/01/2026 Euro/kWh 0,10 100 10,00 10%
            Prezzo di vendita di energia elettrica 01/02/2026 - 28/02/2026 Euro/kWh 0,12 100 12,00 10%
            COM.E 01/01/2026 - 31/01/2026 Euro/cliente 4,00 1 4,00 10%
            COM.E 01/02/2026 - 28/02/2026 Euro/cliente 4,00 1 4,00 10%
            Imposte Domestici 01/01/2026 - 31/01/2026 Euro/kWh 0,02 100 2,00 10%
            Imposte Domestici 01/02/2026 - 28/02/2026 Euro/kWh 0,02 100 2,00 10%
            IVA AGEVOLATA (10%) su imponibile euro 34,00 3,40
            TOTALE BOLLETTA 37,40
            """;

    @Test public void recurringFeeIsImportedOnceAndUsesLatestUnitPrice() throws Exception {
        var plan = InvoiceTariffPlan.from(PdfTariffPreview.parse(TWO_MONTHS), "iren");
        assertEquals("2026-02", plan.getString("month"));
        assertEquals(.12, plan.getDouble("energy"), .000001);
        assertEquals(.02, plan.getDouble("excise"), .000001);
        assertFalse(plan.getBoolean("resident"));
        assertEquals(1, plan.getJSONArray("rows").length());
        assertEquals(4, plan.getJSONArray("rows").getJSONObject(0).getDouble("value"), .000001);
    }

    @Test public void incompleteTotalsDoNotReplaceRates() {
        assertThrows(IllegalArgumentException.class, () -> InvoiceTariffPlan.from(
                PdfTariffPreview.parse(TWO_MONTHS.replace("TOTALE BOLLETTA 37,40", "TOTALE BOLLETTA 40,00")), "iren"));
    }

    @Test public void changedComponentsDoNotPreventImportOfTheLatestMonth() throws Exception {
        String invoice = TWO_MONTHS.replace("COM.E 01/01/2026", "Quota precedente 01/01/2026")
                .replace("Euro/cliente 4,00 1 4,00 10%\nImposte",
                        "Euro/giorno 0,25 28 7,00 10%\nImposte")
                .replace("imponibile euro 34,00 3,40", "imponibile euro 37,00 3,70")
                .replace("TOTALE BOLLETTA 37,40", "TOTALE BOLLETTA 40,70");
        var plan = InvoiceTariffPlan.from(PdfTariffPreview.parse(invoice), "iren");
        var rows = plan.getJSONArray("rows");
        assertEquals(1, rows.length());
        assertEquals("COM.E", rows.getJSONObject(0).getString("name"));
        assertEquals("fixed", rows.getJSONObject(0).getString("type"));
        assertEquals(7, rows.getJSONObject(0).getDouble("value"), .000001);
    }

    @Test public void repeatedUnitPriceRemainsOneVariableRate() throws Exception {
        String invoice = TWO_MONTHS.replace("COM.E", "Trasporto").replace("Euro/cliente 4,00 1", "Euro/kWh 0,04 100");
        var rows = InvoiceTariffPlan.from(PdfTariffPreview.parse(invoice), "iren").getJSONArray("rows");
        assertEquals(1, rows.length());
        assertEquals("variable", rows.getJSONObject(0).getString("type"));
        assertEquals(.04, rows.getJSONObject(0).getDouble("value"), .000001);
    }

    @Test public void powerRateKeepsItsCategoryAfterConversionToMonthlyCost() throws Exception {
        String invoice = TWO_MONTHS.replace("COM.E", "Quota rete").replace("Euro/cliente 4,00 1", "Euro/kW/mese 2,00 2");
        var row = InvoiceTariffPlan.from(PdfTariffPreview.parse(invoice), "iren").getJSONArray("rows").getJSONObject(0);
        assertTrue(row.getBoolean("power"));
        assertEquals("fixed", row.getString("type"));
        assertEquals(4, row.getDouble("value"), .000001);
    }

    @Test public void mixedProvidersAndRepeatedSameMonthAreRejected() {
        assertThrows(IllegalArgumentException.class, () -> InvoiceTariffPlan.from(PdfTariffPreview.parse(TWO_MONTHS), "enel"));
        String repeated = TWO_MONTHS.replace("COM.E 01/02/2026 - 28/02/2026", "COM.E 01/01/2026 - 31/01/2026");
        assertThrows(IllegalArgumentException.class, () -> InvoiceTariffPlan.from(PdfTariffPreview.parse(repeated), "iren"));
    }
}
