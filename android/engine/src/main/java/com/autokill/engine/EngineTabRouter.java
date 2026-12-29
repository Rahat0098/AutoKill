package com.autokill.engine;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.app.ActivityManager;
import android.os.Bundle;
import android.os.IBinder;
import android.os.RemoteException;

import com.autokill.bridge.IEngineBridge;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Routes each controller tab to a different Android process. Android WebView
 * has one data directory per process, so this is the smallest reliable way to
 * keep cookies/localStorage/cache isolated without sharing Chrome's process.
 */
final class EngineTabRouter {
    private static final long CONNECT_TIMEOUT_MS = 7000L;
    // A separate WebView process is intentionally expensive. Four isolated
    // slots cover normal sessions while avoiding eight simultaneous renderer
    // processes on low-memory phones.
    private static final Class<?>[] WORKER_SERVICES = {
            TabWorkerService0.class,
            TabWorkerService1.class,
            TabWorkerService2.class,
            TabWorkerService3.class
    };

    private final Context context;
    private final Map<String, Slot> tabs = new HashMap<>();
    private final Slot[] slots;

    EngineTabRouter(Context context) {
        this.context = context.getApplicationContext();
        int count = WORKER_SERVICES.length;
        try {
            ActivityManager manager = (ActivityManager)
                    this.context.getSystemService(Context.ACTIVITY_SERVICE);
            if (manager != null && (manager.isLowRamDevice()
                    || manager.getMemoryClass() <= 192)) {
                count = 2;
            } else if (manager != null && manager.getMemoryClass() <= 256) {
                count = 3;
            }
        } catch (Throwable ignored) {
        }
        slots = new Slot[count];
        for (int i = 0; i < slots.length; i++) slots[i] = new Slot(i);
    }

    synchronized Bundle createTab(String tabId, String url, Bundle options) throws Exception {
        if (tabs.containsKey(tabId)) return error("tab already exists: " + tabId);
        Slot slot = freeSlot();
        if (slot == null) return error("maximum Android tab count reached (" + slots.length + ")");
        Bundle result;
        try {
            result = slot.create(tabId, url, options);
        } catch (Throwable e) {
            slot.release();
            return error("tab worker " + slot.index + " failed: "
                    + (e.getMessage() == null ? String.valueOf(e) : e.getMessage()));
        }
        if (result != null && result.getBoolean("ok", false)) {
            tabs.put(tabId, slot);
            slot.tabId = tabId;
        } else {
            slot.release();
        }
        return result == null ? error("worker returned no response") : result;
    }

    synchronized Bundle navigate(String tabId, String url) throws Exception {
        Slot slot = tabs.get(tabId);
        return slot == null ? error("page not found: " + tabId) : slot.remote().navigate(tabId, url);
    }

    synchronized Bundle action(String tabId, String action, Bundle args) throws Exception {
        Slot slot = tabs.get(tabId);
        return slot == null ? error("page not found: " + tabId)
                : slot.remote().action(tabId, action, args);
    }

    synchronized Bundle closeTab(String tabId) throws Exception {
        Slot slot = tabs.remove(tabId);
        if (slot == null) return ok();
        try {
            Bundle result = slot.remote().closeTab(tabId);
            slot.release();
            return result;
        } catch (Throwable e) {
            slot.release();
            throw e;
        }
    }

    synchronized Bundle status() {
        Bundle result = ok();
        result.putBoolean("available", true);
        result.putString("engine", "android-system-webview-worker-processes");
        result.putInt("tabs", tabs.size());
        result.putInt("browsers", tabs.size());
        result.putInt("maxTabs", slots.length);
        return result;
    }

    synchronized Bundle pollEvents() throws Exception {
        Bundle result = ok();
        java.util.ArrayList<String> all = new java.util.ArrayList<>();
        for (Slot slot : tabs.values()) {
            Bundle events = slot.remote().pollEvents();
            java.util.ArrayList<String> values = events == null
                    ? null : events.getStringArrayList("events");
            if (values != null) all.addAll(values);
        }
        result.putStringArrayList("events", all);
        return result;
    }

    synchronized void destroy() {
        for (Map.Entry<String, Slot> entry : tabs.entrySet()) {
            try {
                entry.getValue().remote().closeTab(entry.getKey());
            } catch (Throwable ignored) {
            }
        }
        for (Slot slot : slots) slot.release();
        tabs.clear();
    }

    private Slot freeSlot() {
        for (Slot slot : slots) if (!slot.inUse) return slot;
        return null;
    }

    private static Bundle ok() {
        Bundle b = new Bundle();
        b.putBoolean("ok", true);
        return b;
    }

    private static Bundle error(String message) {
        Bundle b = new Bundle();
        b.putBoolean("ok", false);
        b.putString("error", message);
        return b;
    }

    private final class Slot {
        final int index;
        boolean inUse;
        IEngineBridge bridge;
        ServiceConnection connection;
        IBinder binder;
        IBinder.DeathRecipient deathRecipient;
        String tabId;

        Slot(int index) {
            this.index = index;
        }

        Bundle create(String tabId, String url, Bundle options) throws Exception {
            IEngineBridge worker = connect();
            return worker.createTab(tabId, url, options);
        }

        IEngineBridge remote() throws Exception {
            return connect();
        }

        private IEngineBridge connect() throws Exception {
            if (bridge != null) return bridge;
            CountDownLatch ready = new CountDownLatch(1);
            connection = new ServiceConnection() {
                @Override
                public void onServiceConnected(ComponentName name, IBinder service) {
                    bridge = IEngineBridge.Stub.asInterface(service);
                    binder = service;
                    deathRecipient = () -> handleWorkerGone();
                    try {
                        service.linkToDeath(deathRecipient, 0);
                    } catch (RemoteException dead) {
                        handleWorkerGone();
                    }
                    ready.countDown();
                }

                @Override
                public void onServiceDisconnected(ComponentName name) {
                    handleWorkerGone();
                    ready.countDown();
                }

                @Override
                public void onNullBinding(ComponentName name) {
                    handleWorkerGone();
                    ready.countDown();
                }

                @Override
                public void onBindingDied(ComponentName name) {
                    handleWorkerGone();
                    ready.countDown();
                }
            };
            Intent intent = new Intent(context, WORKER_SERVICES[index]);
            inUse = true;
            boolean bound;
            try {
                bound = context.bindService(intent, connection, Context.BIND_AUTO_CREATE);
            } catch (Throwable e) {
                inUse = false;
                throw new Exception("could not bind tab worker " + index, e);
            }
            if (!bound || !ready.await(CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                    || bridge == null) {
                release();
                throw new Exception("tab worker " + index + " did not start");
            }
            return bridge;
        }

        private void handleWorkerGone() {
            bridge = null;
            inUse = false;
            String oldTab = tabId;
            tabId = null;
            if (oldTab != null) {
                synchronized (EngineTabRouter.this) {
                    tabs.remove(oldTab);
                }
            }
            if (binder != null && deathRecipient != null) {
                try {
                    binder.unlinkToDeath(deathRecipient, 0);
                } catch (Throwable ignored) {
                }
            }
            binder = null;
            deathRecipient = null;
        }

        void release() {
            handleWorkerGone();
            if (connection != null) {
                try {
                    context.unbindService(connection);
                } catch (Throwable ignored) {
                }
                connection = null;
            }
            // Releasing the last binding lets Android reclaim this worker
            // process and its WebView data remains scoped to the slot suffix.
        }
    }
}
