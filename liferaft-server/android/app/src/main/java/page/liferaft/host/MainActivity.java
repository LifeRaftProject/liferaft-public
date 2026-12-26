package page.liferaft.host;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private TextView status;
    private final Runnable refresh = new Runnable() { public void run() {
        status.setText(HostService.status); ui.postDelayed(this, 750);
    }};
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout body = new LinearLayout(this); body.setOrientation(LinearLayout.VERTICAL);
        int pad = (int)(24*getResources().getDisplayMetrics().density); body.setPadding(pad,pad,pad,pad);
        TextView title=new TextView(this);title.setText("Life Raft Host");title.setTextSize(30);body.addView(title);
        TextView intro=new TextView(this);intro.setText("Development build. Start a local-only hotspot to share a sample guest page. Wi-Fi credentials stay on this screen. No internet is shared.");body.addView(intro);
        Button start=new Button(this);start.setText("Start offline hotspot");start.setOnClickListener(v->begin());body.addView(start);
        Button stop=new Button(this);stop.setText("Stop sharing");stop.setOnClickListener(v->stopService(new Intent(this,HostService.class)));body.addView(stop);
        status=new TextView(this);status.setTextSize(18);body.addView(status);setContentView(body);
    }
    private String wifiPermission(){return Build.VERSION.SDK_INT>=33?Manifest.permission.NEARBY_WIFI_DEVICES:Manifest.permission.ACCESS_FINE_LOCATION;}
    private void begin(){
        if(checkSelfPermission(wifiPermission())!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{wifiPermission()},11);return;}
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},12);return;}
        startForegroundService(new Intent(this,HostService.class));
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){super.onRequestPermissionsResult(r,p,g);if(g.length>0&&g[0]==PackageManager.PERMISSION_GRANTED)begin();else status.setText("Permission declined. Tap Start to retry.");}
    @Override protected void onResume(){super.onResume();ui.post(refresh);}
    @Override protected void onPause(){ui.removeCallbacks(refresh);super.onPause();}
}
