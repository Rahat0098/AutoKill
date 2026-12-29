package com.autokill.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import com.autokill.bridge.IEngineBridge;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.ArrayList;
import java.util.UUID;

/**
 * Thin controller-side client for the separately installed Android engine.
 *
 * The shared web UI talks to this object only for /v1/chromium/* calls. All
 * other web features keep their existing HTTP implementation.
 */
final class EngineClient {
    interface Listener {
        void onAvailabilityChanged(boolean available);
    }

    private static final String ENGINE_PACKAGE = "com.autokill.engine";
    private static final String ENGINE_SERVICE = "com.autokill.engine.EngineService";

    private final Context context;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile IEngineBridge remote;
    private volatile IBinder remoteBinder;
    private volatile boolean bound;
    private volatile boolean stopped;
    private int connectionGeneration;

    EngineClient(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    boolean isConnected() {
        return remote != null;
    }

    boolean isInstalled() {
        try {
            context.getPackageManager().getPackageInfo(ENGINE_PACKAGE, 0);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    void bind() {
        stopped = false;
        if (remote != null) return;
        if (bound) {
            scheduleReconnect();
            return;
        }
        Intent intent = new Intent().setComponent(
                new ComponentName(ENGINE_PACKAGE, ENGINE_SERVICE));
        final int generation = ++connectionGeneration;
        try {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Throwable ignored) {
            // The engine may already be running, or may not be installed.
        }
        try {
            bound = context.bindService(intent, connection, Context.BIND_AUTO_CREATE);
        } catch (Throwable ignored) {
            bound = false;
        }
        notifyAvailability();
        if (!bound) scheduleReconnect();
        else {
            main.postDelayed(() -> {
                if (generation == connectionGeneration && remote == null) {
                    unbindInternal();
                    scheduleReconnect();
                }
            }, 2500L);
        }
    }

    void unbind() {
        stopped = true;
        connectionGeneration++;
        unbindInternal();
    }

    private void unbindInternal() {
        try {
            if (bound) context.unbindService(connection);
        } catch (Throwable ignored) {
        }
        IBinder oldBinder = remoteBinder;
        if (oldBinder != null) {
            try {
                oldBinder.unlinkToDeath(remoteDeath, 0);
            } catch (Throwable ignored) {
            }
        }
        remoteBinder = null;
        bound = false;
        remote = null;
        notifyAvailability();
    }

    private void scheduleReconnect() {
        if (stopped) return;
        final int generation = connectionGeneration;
        main.postDelayed(() -> {
            if (!stopped && generation == connectionGeneration && remote == null) bind();
        }, 3000L);
    }

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder service) {
            if (stopped) {
                try {
                    context.unbindService(this);
                } catch (Throwable ignored) {
                }
                return;
            }
            remoteBinder = service;
            try {
                service.linkToDeath(remoteDeath, 0);
            } catch (android.os.RemoteException dead) {
                handleRemoteGone();
                return;
            }
            remote = IEngineBridge.Stub.asInterface(service);
            connectionGeneration++;
            notifyAvailability();
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            remote = null;
            remoteBinder = null;
            bound = false;
            notifyAvailability();
            scheduleReconnect();
        }

        @Override
        public void onNullBinding(ComponentName name) {
            remote = null;
            remoteBinder = null;
            bound = false;
            notifyAvailability();
            scheduleReconnect();
        }

        @Override
        public void onBindingDied(ComponentName name) {
            remote = null;
            remoteBinder = null;
            bound = false;
            notifyAvailability();
            scheduleReconnect();
        }
    };

    private final IBinder.DeathRecipient remoteDeath = this::handleRemoteGone;

    private void handleRemoteGone() {
        main.post(() -> {
            if (stopped) return;
            unbindInternal();
            scheduleReconnect();
        });
    }

    private void notifyAvailability() {
        if (listener != null) {
            main.post(() -> listener.onAvailabilityChanged(isConnected()));
        }
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return isConnected();
    }

    @JavascriptInterface
    public String call(String path, String body) {
        try {
            JSONObject request = body == null || body.trim().isEmpty()
                    ? new JSONObject() : new JSONObject(body);
            return callInternal(path, request);
        } catch (Throwable e) {
            return errorJson(e);
        }
    }

    @JavascriptInterface
    public String get(String path) {
        try {
            return getInternal(path);
        } catch (Throwable e) {
            return errorJson(e);
        }
    }

    private String callInternal(String path, JSONObject request) throws Exception {
        IEngineBridge engine = remote;
        if (engine == null) return errorJson("Engine companion is not connected");

        Bundle result;
        if (path.endsWith("/prewarm")) {
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("starting", true);
            return out.toString();
        } else if (path.endsWith("/open")) {
            String tabId = "native_" + UUID.randomUUID().toString().replace("-", "");
            Bundle options = options(request);
            result = engine.createTab(tabId, request.optString("url", "about:blank"), options);
            JSONObject out = bundleJson(result);
            if (result != null && result.getBoolean("ok", false)) out.put("pageId", tabId);
            return out.toString();
        } else if (path.endsWith("/navigate")) {
            result = engine.navigate(request.optString("pageId"), request.optString("url"));
        } else if (path.endsWith("/action")) {
            Bundle args = new Bundle();
            copyString(request, args, "js");
            copyString(request, args, "text");
            copyString(request, args, "key");
            if (request.has("x")) args.putDouble("x", request.optDouble("x"));
            if (request.has("y")) args.putDouble("y", request.optDouble("y"));
            if (request.has("dy")) args.putDouble("dy", request.optDouble("dy"));
            result = engine.action(request.optString("pageId"),
                    request.optString("action"), args);
        } else if (path.endsWith("/close")) {
            result = engine.closeTab(request.optString("pageId"));
        } else {
            return errorJson("Unsupported native Chromium endpoint: " + path);
        }
        return bundleJson(result).toString();
    }

    private String getInternal(String path) throws Exception {
        IEngineBridge engine = remote;
        if (engine == null) return errorJson("Engine companion is not connected");
        if (path.startsWith("/v1/chromium/status")) {
            return bundleJson(engine.status()).toString();
        }
        if (path.startsWith("/v1/chromium/screenshot")) {
            String pageId = query(path, "pageId");
            Bundle result = engine.action(pageId, "screenshot", new Bundle());
            return bundleJson(result).toString();
        }
        return errorJson("Unsupported native Chromium endpoint: " + path);
    }

    private Bundle options(JSONObject request) throws JSONException {
        Bundle options = new Bundle();
        copyString(request, options, "ua");
        JSONObject viewport = request.optJSONObject("viewport");
        if (viewport != null) {
            options.putInt("width", viewport.optInt("w", 412));
            options.putInt("height", viewport.optInt("h", 915));
        }
        JSONObject fingerprint = request.optJSONObject("fingerprint");
        if (fingerprint != null) {
            options.putBoolean("spoofIdentity", true);
            copyString(fingerprint, options, "lang", "locale");
            copyString(fingerprint, options, "timezone", "timezone");
            copyString(fingerprint, options, "platform", "platform");
            copyString(fingerprint, options, "vendor", "vendor");
            copyString(fingerprint, options, "model", "model");
            copyString(fingerprint, options, "os", "os");
            copyString(fingerprint, options, "chrome", "chrome");
            copyString(fingerprint, options, "gpuV", "gpuV");
            copyString(fingerprint, options, "gpuR", "gpuR");
            copyInt(fingerprint, options, "cores", "cores");
            copyInt(fingerprint, options, "memory", "memory");
            copyInt(fingerprint, options, "touch", "touch");
            copyInt(fingerprint, options, "colorDepth", "colorDepth");
            copyInt(fingerprint, options, "resW", "resW");
            copyInt(fingerprint, options, "resH", "resH");
            copyDouble(fingerprint, options, "dpr", "dpr");
        }
        if (request.has("proxy") && !request.isNull("proxy")) {
            options.putString("proxy", request.optString("proxy"));
        }
        return options;
    }

    private static void copyString(JSONObject source, Bundle target, String key) {
        copyString(source, target, key, key);
    }

    private static void copyString(JSONObject source, Bundle target, String from, String to) {
        if (source.has(from) && !source.isNull(from)) {
            target.putString(to, source.optString(from));
        }
    }

    private static void copyInt(JSONObject source, Bundle target, String from, String to) {
        if (source.has(from) && !source.isNull(from)) {
            target.putInt(to, source.optInt(from));
        }
    }

    private static void copyDouble(JSONObject source, Bundle target, String from, String to) {
        if (source.has(from) && !source.isNull(from)) {
            target.putDouble(to, source.optDouble(from));
        }
    }

    private static String query(String path, String key) {
        int q = path.indexOf('?');
        if (q < 0) return "";
        String[] pairs = path.substring(q + 1).split("&");
        for (String pair : pairs) {
            String[] kv = pair.split("=", 2);
            if (kv.length == 2 && key.equals(kv[0])) {
                return UriCompat.decode(kv[1]);
            }
        }
        return "";
    }

    private static JSONObject bundleJson(Bundle b) throws JSONException {
        JSONObject out = new JSONObject();
        if (b == null) {
            out.put("ok", false);
            out.put("error", "Engine returned no response");
            return out;
        }
        out.put("ok", b.getBoolean("ok", true));
        String[] strings = {"error", "tabId", "url", "title", "status", "finalUrl",
                "engine", "text", "scrollY", "moved", "warning"};
        for (String key : strings) {
            if (b.containsKey(key)) out.put(key, b.get(key));
        }
        String resultJson = b.getString("resultJson", null);
        if (resultJson != null) {
            try {
                out.put("result", new JSONTokener(resultJson).nextValue());
            } catch (Throwable ignored) {
                out.put("result", resultJson);
            }
        }
        if (b.containsKey("available")) out.put("available", b.getBoolean("available"));
        if (b.containsKey("browsers")) out.put("browsers", b.getInt("browsers"));
        if (b.containsKey("tabs")) out.put("tabs", b.getInt("tabs"));
        if (b.containsKey("starting")) out.put("starting", b.getBoolean("starting"));
        if (b.containsKey("httpStatus")) out.put("httpStatus", b.getInt("httpStatus"));
        if (b.containsKey("proxyApplied")) out.put("proxyApplied", b.getBoolean("proxyApplied"));
        byte[] screenshot = b.getByteArray("screenshot");
        if (screenshot != null) {
            out.put("base64", Base64.encodeToString(screenshot, Base64.NO_WRAP));
        }
        ArrayList<String> events = b.getStringArrayList("events");
        if (events != null) out.put("events", new JSONArray(events));
        return out;
    }

    private static String errorJson(Throwable e) {
        return errorJson(e.getMessage() == null ? String.valueOf(e) : e.getMessage());
    }

    private static String errorJson(String message) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", false);
            out.put("error", message);
        } catch (JSONException ignored) {
        }
        return out.toString();
    }

    /**
     * Avoid pulling an additional URI dependency into this small controller.
     */
    private static final class UriCompat {
        static String decode(String value) {
            try {
                return java.net.URLDecoder.decode(value, "UTF-8");
            } catch (Exception ignored) {
                return value;
            }
        }
    }
}
