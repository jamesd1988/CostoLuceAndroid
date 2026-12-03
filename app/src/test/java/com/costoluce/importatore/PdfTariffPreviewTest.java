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

    @Test public void verifiesEnelRowsWithWrappedColumnCells() {
        PdfTariffPreview result = PdfTariffPreview.parse("""
                Dettaglio importi della bolletta sintetica per l'ENERGIA ELETTRICA
                Prezzo
                Descrizione Cod. IVA Periodo di riferimento Unità di misura Quantità Totale
                unitario
                Quota fissa V1 dal 01/01/26 al 31/01/26 €/cliente/ mese 2,0000 mesi 1 2,00
                Componente di dispacciamento (DISPbt, parte
                V1 €/cliente/ mese 0,10 mesi 1 0,10
                fissa)
                €/kW di potenza
                Quota potenza V1 dal 01/01/26 al 31/01/26 1,50 kW 3,0 mesi1 4,50
                impegnata/ mese
                IVA 10% su imponibile di euro 6,60 € 0,66
                """);
        assertEquals(4, result.rows.size());
        assertEquals(0, result.unrecognized);
        assertEquals("Componente di dispacciamento (DISPbt, parte fissa)", result.rows.get(1).name);
        assertEquals("01/01/26 – 31/01/26", result.rows.get(2).period);
        for (PdfTariffPreview.Row row : result.rows) assertTrue(row.name, row.matches());
    }

    @Test public void readsIrenPeriodUnitsAndReconcilesTheInvoice() {
        PdfTariffPreview result = PdfTariffPreview.parse("""
                Prezzo medio 0,200 €/kWh
                ELEMENTI DI DETTAGLIO
                SPESA PER LA MATERIA ENERGIA Importo € 26,00
                Unità di Misura Costo Unitario Quantità Totale IVA
                Componente COM.E 01/01/2026 - 31/01/2026 Euro/cliente 12,00 1 12,00 10%
                Energia 01/01/2026 - 31/01/2026 Euro/kWh 0,14 100 14,00 10%
                SPESA PER IL TRASPORTO Importo € 4,50
                Componente potenza 01/01/2026 - 31/01/2026 Euro/kW 1,50 3,0 4,50 10%
                IVA AGEVOLATA (10%) su imponibile euro 30,50 3,05
                TOTALE BOLLETTA 33,55
                """);
        assertEquals(4, result.rows.size());
        assertEquals(0, result.unrecognized);
        assertEquals("Componente COM.E", result.rows.get(0).name);
        assertEquals("€/cliente", result.rows.get(0).unit);
        assertEquals("€/kw", result.rows.get(2).unit);
        assertEquals("01/01/2026 – 31/01/2026", result.rows.get(2).period);
        for (PdfTariffPreview.Row row : result.rows) assertTrue(row.name, row.matches());
        assertTrue(result.message().contains("Totale bolletta: 33,55 € · Coincide"));
    }
}
