package com.costoluce.importatore;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.util.Calendar;
import java.util.TimeZone;

/** Public, unauthenticated tariff catalogue. Checking never modifies the user's rates. */
final class AreraRepository {
    static final long DAY=24*60*60*1000L;
    static String source(int year){return "https://www.arera.it/fileadmin/area_operatori/prezzi_e_tariffe/Corrispettivi_libero_elettrico_domestico_"+year+".xlsx";}
    private static SharedPreferences prefs(Context c){return c.getSharedPreferences("costoluce_arera_catalog_v1",Context.MODE_PRIVATE);}
    static boolean due(Context c){long delta=System.currentTimeMillis()-prefs(c).getLong("attempt",0);return delta<0||delta>=DAY;}
    static JSONObject state(Context c,String error){
        JSONObject result=new JSONObject();SharedPreferences p=prefs(c);
        try{result.put("quarters",new JSONObject(p.getString("quarters","{}")));result.put("months",new JSONObject(p.getString("catalog","{}")));result.put("checkedAt",p.getLong("checked",0));result.put("error",error);}
        catch(Exception ignored){}return result;
    }
    static JSONObject refresh(Context c){
        long now=System.currentTimeMillis();prefs(c).edit().putLong("attempt",now).apply();
        int year=Calendar.getInstance(TimeZone.getTimeZone("Europe/Rome")).get(Calendar.YEAR);
        refreshDispatch(c);
        try{
            JSONObject data=AreraTable.parse(download(source(year)),year);
            // Keep older downloaded years at January's rollover, without substituting a past year for a missing current one.
            JSONObject merged=new JSONObject(prefs(c).getString("catalog","{}"));
            java.util.Iterator<String> keys=data.keys();while(keys.hasNext()){String k=keys.next();merged.put(k,data.get(k));}
            prefs(c).edit().putString("catalog",merged.toString()).putLong("checked",now).apply();
            return state(c,"");
        }catch(Exception e){
            // Public source only: this diagnostic never contains account information.
            android.util.Log.w("CostoLuceARERA","Public catalogue year="+year+": "+e.getClass().getSimpleName()+": "+e.getMessage());
            return state(c,"Controllo ARERA non riuscito: conservati gli ultimi dati scaricati. Nessuna tariffa modificata.");
        }
    }
    private static String page(String url)throws Exception{
        return new String(download(url),java.nio.charset.StandardCharsets.UTF_8);
    }
    private static void refreshDispatch(Context c){
        java.time.YearMonth now=java.time.YearMonth.now(java.time.ZoneId.of("Europe/Rome"));
        try{
            JSONObject saved=new JSONObject(prefs(c).getString("quarters","{}"));
            String list=null;
            for(int offset:new int[]{0,3,-3}){
                java.time.YearMonth month=now.plusMonths(offset);
                String key=DispatchQuarter.key(month);
                JSONObject cached=saved.optJSONObject(key);
                if(cached!=null&&cached.has("monthly")||offset==3&&now.getMonthValue()%3!=0)continue;
                try{
                    if(list==null)list=page("https://www.arera.it/atti-e-provvedimenti?keyword=Cpstgd");
                    String pdf=DispatchQuarter.document(page(DispatchQuarter.act(list,month)));
                    String a=InvoiceDocuments.readText(c,download(pdf),true);
                    String t=InvoiceDocuments.readText(c,download(DispatchQuarter.terna(month)),true);
                    saved.put(key,DispatchQuarter.parse(month,t,a).put("source",pdf));
                    prefs(c).edit().putString("quarters",saved.toString()).apply();
                }catch(Exception e){android.util.Log.i("CostoLuceARERA","CDispD non disponibile "+key);}
            }
        }catch(Exception ignored){}
    }
    private static byte[] download(String address)throws Exception{
        HttpsURLConnection connection=(HttpsURLConnection)new URL(address).openConnection();
        connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(15000);connection.setReadTimeout(15000);
        connection.setRequestProperty("User-Agent","Mozilla/5.0 (Linux; Android) CostoLuce/6.13.0");
        connection.setRequestProperty("Accept","text/html,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream;q=0.9");
        try{
            int status=connection.getResponseCode();
            if(status!=200)throw new IOException("Fonte pubblica HTTP "+status);
            try(InputStream input=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buffer=new byte[8192];int n;while((n=input.read(buffer))!=-1){if(out.size()+n>2_000_000)throw new IOException("File troppo grande");out.write(buffer,0,n);}return out.toByteArray();
            }
        }finally{connection.disconnect();}
    }
}
