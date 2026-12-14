package com.costoluce.importatore;

import java.time.YearMonth;
import org.junit.Test;
import org.json.JSONObject;
import static org.junit.Assert.*;

public class DispatchQuarterTest {
    private static final String T="relativo al quarto trimestre 2026 TIDE) è pari a: 0,9888000 centesimi di Euro/kWh";
    private static final String A="AGGIORNAMENTO, PER IL TRIMESTRE 1° OTTOBRE – 31 DICEMBRE 2026, MAGGIOR TUTELA. Il corrispettivo mercato capacità, ponendolo pari a 0,6193 c€/kWh";
    @Test public void actualQuarters()throws Exception{
        assertEquals(.017070,DispatchQuarter.parse(YearMonth.of(2026,11),T,A).getDouble("rate"),1e-10);
        assertEquals(.025043,DispatchQuarter.parse(YearMonth.of(2026,8),T.replace("quarto","terzo").replace("0,9888000","1,0501000"),A.replace("OTTOBRE","LUGLIO").replace("31 DICEMBRE","30 SETTEMBRE").replace("0,6193","1,3492")).getDouble("rate"),1e-10);
    }
    @Test(expected=IllegalArgumentException.class) public void wrongYear()throws Exception{
        DispatchQuarter.parse(YearMonth.of(2027,10),T,A);
    }
    @Test(expected=IllegalArgumentException.class) public void ambiguousCapacity()throws Exception{
        DispatchQuarter.parse(YearMonth.of(2026,10),T,A+" "+A);
    }
    @Test public void irenUsesMonthlyCapacityWithLossesOnce()throws Exception{
        String table="Il valore del corrispettivo capacità di cui ai commi 34.8, 41.9 e 48.9 è pari a: "+
            "a) 0,3423 c€/kWh per il mese di ottobre 2026; b) 0,3423 c€/kWh per il mese di novembre 2026; "+
            "c) 0,9243 c€/kWh per il mese di dicembre 2026. I predetti valori non comprendono le perdite";
        YearMonth m=YearMonth.of(2026,12);
        JSONObject q=DispatchQuarter.parse(m,T,A+" "+table);
        JSONObject rates=q.getJSONObject("monthly");
        assertEquals(.0146421,rates.getJSONObject("2026-10").getDouble("rate"),1e-10);
        assertEquals(.0146421,rates.getJSONObject("2026-11").getDouble("rate"),1e-10);
        assertEquals(.0210441,rates.getJSONObject("2026-12").getDouble("rate"),1e-10);
        assertEquals(.017070,q.getDouble("rate"),1e-10);
        assertEquals(0,DispatchQuarter.parse(m,T,A+" "+table.replace("dicembre","gennaio")).getJSONObject("monthly").length());
        assertEquals(0,DispatchQuarter.parse(m,T,A+" "+table.replace("non comprendono","comprendono")).getJSONObject("monthly").length());
    }
    @Test public void widgetAcrossYears()throws Exception{
        JSONObject rates=new JSONObject();
        for(String k:"energy losses balancing transport equalization asos arim excise".split(" "))rates.put(k,0);
        rates.put("vat",10).put("dispatch",.017070).put("_meta",new JSONObject().put("dispatch",new JSONObject().put("quarters",new JSONObject().put("2026-Q4",.017070).put("2027-Q1",.02))));
        WidgetPricing p=WidgetPricing.parse(rates.toString(),true);
        assertEquals(1.8777,p.monthlyCost(100,2026,12),1e-8);
        assertEquals(2.2,p.monthlyCost(100,2027,1),1e-8);
        assertEquals(4.0777,p.periodCost(200,2,0,2,"[{year:2026,month:12,kwh:100},{year:2027,month:1,kwh:100}]"),1e-8);
    }
}
