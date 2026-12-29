package page.liferaft.host;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private static final int WIFI = 11, NOTIFICATIONS = 12;
    private static final String DENIED = "deniedPermission";
    private int denied;
    private TextView guidance;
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
        guidance = new TextView(this);
        guidance.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        body.addView(guidance);
        if (saved != null) denied = saved.getInt(DENIED);
        Button stop=new Button(this);stop.setText("Stop sharing");stop.setOnClickListener(v->stopService(new Intent(this,HostService.class)));body.addView(stop);
        status=new TextView(this);status.setTextSize(18);body.addView(status);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(body);
        setContentView(scroll);
    }
    private String wifiPermission(){return Build.VERSION.SDK_INT>=33?Manifest.permission.NEARBY_WIFI_DEVICES:Manifest.permission.ACCESS_FINE_LOCATION;}
    private void showGuidance(int request) {
        denied = request;
        if (request == 0) {
            guidance.setVisibility(View.GONE);
            return;
        }
        String name = request == NOTIFICATIONS ? "Notifications"
                : Build.VERSION.SDK_INT >= 33 ? "Nearby devices" : "Location";
        guidance.setText("Allow " + name + " to start sharing. Tap Start offline hotspot to retry. "
                + "If no prompt appears, open this app's settings and allow " + name + ".");
        guidance.setVisibility(View.VISIBLE);
    }

    private void begin() {
        showGuidance(0);
        if (checkSelfPermission(wifiPermission()) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{wifiPermission()}, WIFI);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
            return;
        }
        startForegroundService(new Intent(this,HostService.class));
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != WIFI && request != NOTIFICATIONS) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) begin();
        else showGuidance(request);
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putInt(DENIED, denied);
    }

    @Override protected void onResume() {
        super.onResume();
        String permission = denied == WIFI ? wifiPermission() : Manifest.permission.POST_NOTIFICATIONS;
        showGuidance(denied != 0 && checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED
                ? denied : 0);
        ui.post(refresh);
    }
    @Override protected void onPause(){ui.removeCallbacks(refresh);super.onPause();}
}
