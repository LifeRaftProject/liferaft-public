package page.liferaft.host;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.*;
import java.net.*;
import java.util.*;

public final class HostService extends Service {
    static volatile String status="Not sharing.";
    private WifiManager.LocalOnlyHotspotReservation reservation;
    private GuestServer guest;
    private boolean started, stopped;
    private final Handler handler=new Handler(Looper.getMainLooper());
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent i,int flags,int startId){
        if(started)return START_NOT_STICKY;started=true;stopped=false;
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("hosting","Offline sharing",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        Notification notification=new Notification.Builder(this,"hosting").setContentTitle("Life Raft Host").setContentText("Offline sharing is active or starting").setSmallIcon(android.R.drawable.stat_sys_upload).setContentIntent(open).setOngoing(true).build();
        if(Build.VERSION.SDK_INT>=29)startForeground(1,notification,ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);else startForeground(1,notification);
        try{
            Set<String> prior=privateAddresses();
            WifiManager wifi=(WifiManager)getApplicationContext().getSystemService(WIFI_SERVICE);
            status="Starting local-only hotspot…";
            wifi.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback(){
                @Override public void onStarted(WifiManager.LocalOnlyHotspotReservation r){
                    if(stopped){r.close();return;} reservation=r;bindWhenReady(prior,0);
                }
                @Override public void onStopped(){stopSelf();}
                @Override public void onFailed(int reason){status="Hotspot unavailable ("+reason+").";stopSelf();}
            },handler);
        }catch(Exception e){status="Unable to start hotspot. Check permissions and Wi-Fi.";stopSelf();}
        return START_NOT_STICKY;
    }
    private static Set<String> privateAddresses() throws SocketException {
        Set<String> out=new HashSet<>();
        Enumeration<NetworkInterface> all=NetworkInterface.getNetworkInterfaces();
        if(all==null)return out;
        while(all.hasMoreElements()){NetworkInterface n=all.nextElement();if(!n.isUp()||n.isLoopback())continue;
          for(Enumeration<InetAddress> a=n.getInetAddresses();a.hasMoreElements();){InetAddress x=a.nextElement();if(x instanceof Inet4Address&&x.isSiteLocalAddress())out.add(x.getHostAddress());}}
        return out;
    }
    private void bindWhenReady(Set<String> prior,int attempts){
        if(stopped||reservation==null)return;
        try{
            Set<String> now=privateAddresses();now.removeAll(prior);
            if(now.size()!=1){
                if(attempts<5){handler.postDelayed(()->bindWhenReady(prior,attempts+1),1000);return;}
                status="Could not isolate the hotspot address. Sharing stopped.";stopSelf();return;
            }
            String ip=now.iterator().next();guest=new GuestServer(InetAddress.getByName(ip));guest.start();
            String ssid,pass;
            if(Build.VERSION.SDK_INT>=30){android.net.wifi.SoftApConfiguration conf=reservation.getSoftApConfiguration();ssid=conf.getSsid();pass=conf.getPassphrase();}
            else {android.net.wifi.WifiConfiguration conf=reservation.getWifiConfiguration();ssid=conf.SSID;pass=conf.preSharedKey;}
            status="Join Wi-Fi: "+ssid+"\nWi-Fi key: "+(pass==null?"Open network":pass)+"\nOpen http://"+ip+":8080/\nGuest page only. Keep this host screen private.";
        }catch(Exception e){status="Unable to bind safely to hotspot. Sharing stopped.";stopSelf();}
    }
    @Override public void onDestroy(){stopped=true;handler.removeCallbacksAndMessages(null);if(guest!=null)guest.close();if(reservation!=null)reservation.close();if(status.startsWith("Join Wi-Fi")||status.startsWith("Starting"))status="Not sharing.";super.onDestroy();}
}
