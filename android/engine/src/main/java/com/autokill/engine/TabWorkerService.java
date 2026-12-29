package com.autokill.engine;

import android.app.Service;
import android.content.Intent;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Build;
import android.webkit.WebView;

import com.autokill.bridge.IEngineBridge;

/**
 * One WebView data directory per worker process. Concrete subclasses only
 * select a stable suffix and process name from AndroidManifest.xml.
 */
public class TabWorkerService extends Service {
    private EngineTabManager tabs;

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
        if (Build.VERSION.SDK_INT >= 28) {
            WebView.setDataDirectorySuffix(dataDirectorySuffix());
        }
        tabs = new EngineTabManager(this);
    }

    protected String dataDirectorySuffix() {
        return "default";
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

    @Override
    public void onTrimMemory(int level) {
        if (tabs != null) tabs.trimMemory(level);
        super.onTrimMemory(level);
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
