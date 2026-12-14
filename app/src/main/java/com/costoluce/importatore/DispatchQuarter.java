package com.costoluce.importatore;

import java.time.YearMonth;
import java.util.Locale;
import java.util.regex.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import org.json.JSONObject;

/** Terna and ARERA publish cents/kWh. E-Light capacity includes losses, monthly capacity does not. */
final class DispatchQuarter {
    private static final String[] MONTH={"gennaio","aprile","luglio","ottobre"};
    private static final String[] ORD={"primo","secondo","terzo","quarto"};
    static int index(YearMonth m){return (m.getMonthValue()-1)/3;}
    static String key(YearMonth m){return m.getYear()+"-Q"+(index(m)+1);}
    static String terna(YearMonth m){
        return String.format(Locale.ROOT,"https://dati.terna.it/-/media/project/terna/dati/corrispettivi/corrispettivi-dispacciamento-ai-sensi-del-tide/%d/%02d/01/avviso_udd_pubblicazione_%dq%d.pdf",m.getYear(),index(m)*3+1,index(m)+1,m.getYear());
    }
    private static String clean(String s){return s.toLowerCase(Locale.ITALY).replaceAll("[\\s\\u00a0]+"," ");}
    private static boolean title(String s,YearMonth m){
        return s.matches(".*trimestre 1[°º]? "+MONTH[index(m)]+" .{1,32}"+m.getYear()+".*maggior tutela.*");
    }
    static String act(String html,YearMonth m){
        Matcher links=Pattern.compile("href=\"(/atti-e-provvedimenti/dettaglio/\\d{2}/\\d+-\\d{2})\"").matcher(html);
        while(links.find()){
            String block=html.substring(links.end(),Math.min(html.length(),links.end()+2400)).split("</a>",2)[0];
            if(title(clean(block),m))return "https://www.arera.it"+links.group(1);
        }
        throw new IllegalArgumentException("Delibera non disponibile");
    }
    static String document(String html){
        Matcher link=Pattern.compile("href=\"(/fileadmin/allegati/docs/\\d{2}/\\d+-20\\d\\d-R-eel\\.pdf)\"",Pattern.CASE_INSENSITIVE).matcher(html);
        if(!link.find())throw new IllegalArgumentException("PDF ARERA non disponibile");
        return "https://www.arera.it"+link.group(1);
    }
    private static BigDecimal cents(String text,String pattern){
        Matcher match=Pattern.compile(pattern).matcher(text);
        if(!match.find())throw new IllegalArgumentException("Valore non riconosciuto");
        BigDecimal value=new BigDecimal(match.group(1).replace(',','.')).movePointLeft(2);
        if(match.find()||value.signum()<=0||value.doubleValue()>.20)throw new IllegalArgumentException("Valore non univoco");
        return value;
    }
    private static JSONObject monthlyRates(YearMonth month,String text,BigDecimal base)throws Exception{
        String[] names={"gennaio","febbraio","marzo","aprile","maggio","giugno","luglio","agosto","settembre","ottobre","novembre","dicembre"};
        Matcher section=Pattern.compile("il valore del corrispettivo capacità di cui.{1,280}?è pari a: (.{1,550}?)i predetti valori non comprendono le perdite").matcher(text);
        if(!section.find())throw new IllegalArgumentException("Tabella capacità mensile assente");
        String table=section.group(1);
        if(section.find())throw new IllegalArgumentException("Tabella capacità ambigua");
        JSONObject result=new JSONObject();
        YearMonth start=month.withMonth(index(month)*3+1);
        for(int i=0;i<3;i++){
            YearMonth current=start.plusMonths(i);
            BigDecimal capacity=cents(table,"[abc]\\) ([0-9]+,[0-9]+) c€/kwh per il mese di "+names[current.getMonthValue()-1]+" "+current.getYear()+"[.;]");
            BigDecimal rate=base.add(capacity).multiply(new BigDecimal("1.10")).setScale(8,RoundingMode.HALF_UP);
            result.put(current.toString(),new JSONObject().put("capacity",capacity.doubleValue()).put("rate",rate.doubleValue()));
        }
        return result;
    }
    static JSONObject parse(YearMonth month,String t,String a)throws Exception{
        String header=clean(a.substring(0,Math.min(800,a.length())));
        if(!title(header,month))throw new IllegalArgumentException("Periodo ARERA errato");
        BigDecimal base=cents(clean(t),"relativo al "+ORD[index(month)]+" trimestre "+month.getYear()+".{0,450}?pari a: ([0-9]+,[0-9]+) centesimi di euro/kwh");
        BigDecimal capacity=cents(clean(a),"corrispettivo mercato capacità, ponendolo pari a ([0-9]+,[0-9]+) c€/kwh");
        JSONObject result=new JSONObject().put("base",base.doubleValue()).put("capacity",capacity.doubleValue())
            .put("rate",base.multiply(new BigDecimal("1.10")).add(capacity).setScale(6,RoundingMode.HALF_UP).doubleValue());
        // Older or reformatted monthly tables must not invalidate the quarterly calculation.
        try{result.put("monthly",monthlyRates(month,clean(a),base));}
        catch(IllegalArgumentException unavailable){result.put("monthly",new JSONObject());}
        return result;
    }
}
