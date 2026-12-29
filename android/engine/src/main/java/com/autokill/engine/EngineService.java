package com.autokill.engine;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;

import com.autokill.bridge.IEngineBridge;

/**
 * Companion browser process. The controller talks to this service over a
 * signature-protected Binder interface; no browser tab is opened in Chrome.
 */
public final class EngineService extends Service {
    private static final String CHANNEL = "autokill_engine";
    private EngineTabRouter tabs;

    private final IEngineBridge.Stub binder = new IEngineBridge.Stub() {
        @Override
        public Bundle createTab(String tabId, String url, Bundle options) {
            return safe(() -> tabs.createTab(tabId, url, options));
        }

        @Override
        public Bundle navigate(String tabId, String url) {
            return safe(() -> tabs.navigate(tabId, url));
        }

        @Override
        public Bundle action(String tabId, String action, Bundle args) {
            return safe(() -> tabs.action(tabId, action, args));
        }

        @Override
        public Bundle closeTab(String tabId) {
            return safe(() -> tabs.closeTab(tabId));
        }

        @Override
        public Bundle status() {
            return safe(() -> tabs.status());
        }

        @Override
        public Bundle pollEvents() {
            return safe(() -> tabs.pollEvents());
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        tabs = new EngineTabRouter(this);
        startEngineForeground();
    }

    private void startEngineForeground() {
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(new NotificationChannel(
                        CHANNEL, "AutoKill browser engine",
                        NotificationManager.IMPORTANCE_LOW));
            }
            Notification notification;
            if (Build.VERSION.SDK_INT >= 26) {
                notification = new Notification.Builder(this, CHANNEL)
                        .setContentTitle("AutoKill browser engine")
                        .setContentText("Ready for isolated browser tabs")
                        .setSmallIcon(android.R.drawable.ic_menu_view)
                        .setOngoing(true)
                        .build();
            } else {
                notification = new Notification.Builder(this)
                        .setContentTitle("AutoKill browser engine")
                        .setContentText("Ready for isolated browser tabs")
                        .setSmallIcon(android.R.drawable.ic_menu_view)
                        .setOngoing(true)
                        .build();
            }
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(41, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(41, notification);
            }
        } catch (Throwable ignored) {
            // Binding from the foreground controller is still useful when a
            // device/ROM refuses this optional foreground-service promotion.
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    @Override
    public void onDestroy() {
        if (tabs != null) tabs.destroy();
        super.onDestroy();
    }

    private static Bundle safe(Work work) {
        try {
            return work.run();
        } catch (Throwable e) {
            Bundle result = new Bundle();
            result.putBoolean("ok", false);
            result.putString("error", e.getMessage() == null ? String.valueOf(e) : e.getMessage());
            return result;
        }
    }

    private interface Work {
        Bundle run() throws Exception;
    }
}
