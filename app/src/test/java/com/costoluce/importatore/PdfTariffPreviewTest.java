package com.costoluce.importatore;

import org.junit.Test;

import static org.junit.Assert.*;

public class PdfTariffPreviewTest {
    @Test public void verifiesQuantitiesAndKeepsSameNamedChargesSeparate() {
        PdfTariffPreview result = PdfTariffPreview.parse("""
                Elementi di dettaglio
                Descrizione Unità Prezzo unitario Quantità Importo
                Trasporto €/kWh 0,14 200 28,00 €
                Trasporto €/giorno 0,30 60 18,00 €
                Trasporto euro/kW/mese 1,50 6 9,00 €
                IVA 55,00 10,00 % 5,50 €
                Bonus sociale €/giorno -0,20 60 -12,00 €
                """);
        assertEquals(4, result.rows.size());
        assertEquals("Trasporto", result.rows.get(0).name);
        assertEquals("Dipende dai kWh", result.rows.get(0).basis());
        assertEquals("Quota fissa per il periodo", result.rows.get(1).basis());
        assertEquals("Potenza × periodo", result.rows.get(2).basis());
        for (PdfTariffPreview.Row row : result.rows) assertTrue(row.name, row.matches());
        assertTrue(result.message().contains("4 righe con importo verificato su 4"));
    }

    @Test public void acceptsColumnOrdersAndFlagsInconsistentAmounts() {
        PdfTariffPreview result = PdfTariffPreview.parse("""
                Dettaglio degli importi fatturati
                Voce Quantità Corrispettivo unitario Importo
                Quota energia F1 1.200,50 kWh 0,12200 €/kWh 146,46
                Commercializzazione 2 mesi €/mese 10,00 20,00
                Imposta 200 0,0227 €/kWh 7,54
                Riga incompleta €/kWh 0,10
                """);
        assertEquals(3, result.rows.size());
        assertTrue(result.rows.get(0).matches());
        assertEquals("Quota energia F1", result.rows.get(0).name);
        assertTrue(result.rows.get(1).matches());
        assertFalse(result.rows.get(2).matches());
        assertEquals(1, result.unrecognized);
    }

    @Test public void excludesSyntheticBillPricesAndGasSection() {
        PdfTariffPreview result = PdfTariffPreview.parse("""
                Scontrino dell'energia
                Quota consumi 99 kWh 0,2100 €/kWh 20,79
                Elementi di dettaglio
                Descrizione Quantità Prezzo unitario Totale
                Quota fissa euro/mese 1,23 1 1,23
                Spesa per il gas naturale
                Quota fissa euro/mese 2,34 1 2,34
                """);
        assertEquals(1, result.rows.size());
        assertTrue(result.rows.get(0).matches());
        assertTrue(PdfTariffPreview.parse("Elementi di dettaglio\nPrezzo medio\nQuota € / kWh 0,2 200 40").rows.isEmpty());
    }
}
