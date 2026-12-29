package com.autokill.engine;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.DownloadListener;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebStorage;
import android.view.ViewGroup;

import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * System-WebView-backed tab host. It is deliberately hosted in the separate
 * companion process so the controller UI and browser content do not share a
 * process.
 */
final class EngineTabManager {
    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, Tab> tabs = new LinkedHashMap<>();
    private final ArrayDeque<String> events = new ArrayDeque<>();

    EngineTabManager(Context context) {
        this.context = context.getApplicationContext();
        WebView.setWebContentsDebuggingEnabled(false);
    }

    Bundle createTab(String id, String url, Bundle options) throws Exception {
        Tab tab = onMain(() -> {
            if (id == null || id.trim().isEmpty()) throw new Exception("tab id is required");
            if (tabs.containsKey(id)) throw new Exception("tab already exists: " + id);
            // A worker slot can be reused after a tab is closed. Remove any
            // previous slot data before creating the next identity.
            clearTabData();
            Tab created = new Tab(id);
            created.width = options == null ? 412 : options.getInt("width", 412);
            created.height = options == null ? 915 : options.getInt("height", 915);
            created.proxy = options == null ? null : options.getString("proxy");
            configure(created, options);
            installIdentityScript(created, options);
            tabs.put(id, created);
            String target = url == null || url.trim().isEmpty() ? "about:blank" : url;
            created.url = target;
            created.loadLatch = new CountDownLatch(1);
            loadWithProxy(created, target);
            return created;
        });
        // Do not hold the controller Binder call until a remote page finishes.
        // Slow sites, captive portals and ad-heavy pages can otherwise make a
        // newly added tab look frozen for 30 seconds. The tab is returned in
        // LOADING state and remains available for screenshot/action polling.
        return onMain(() -> tabResult(tab));
    }

    Bundle navigate(String id, String url) throws Exception {
        Tab tab = onMain(() -> {
            Tab current = require(id);
            String target = url == null || url.trim().isEmpty() ? "about:blank" : url;
            current.status = "LOADING";
            current.error = "";
            current.url = target;
            current.loadLatch = new CountDownLatch(1);
            loadWithProxy(current, target);
            return current;
        });
        // Navigation is intentionally asynchronous for the same reason as
        // createTab(): a page may keep loading while automation continues.
        return onMain(() -> tabResult(tab));
    }

    Bundle action(String id, String action, Bundle args) throws Exception {
        final String op = action == null ? "" : action;
        final Bundle input = args == null ? new Bundle() : args;
        if ("eval".equals(op) || "text".equals(op) || "click".equals(op)
                || "scroll".equals(op) || "type".equals(op) || "key".equals(op)) {
            Tab tab = getTab(id);
            String script = scriptFor(op, input);
            String raw = evaluate(tab, script);
            Bundle result = ok();
            if ("eval".equals(op)) result.putString("resultJson", raw);
            if ("text".equals(op)) result.putString("text", decode(raw));
            if ("click".equals(op)) result.putString("resultJson", raw);
            if ("scroll".equals(op)) {
                JSONObject scroll = new JSONObject(decode(raw));
                result.putString("scrollY", scroll.optString("y", "0"));
                result.putString("moved", scroll.optString("moved", "0"));
            }
            result.putString("url", tab.url);
            result.putString("title", tab.title);
            return result;
        }
        return onMain(() -> {
            Tab tab = require(id);
            if ("reload".equals(op)) tab.web.reload();
            else if ("back".equals(op)) tab.web.goBack();
            else if ("forward".equals(op)) tab.web.goForward();
            else if ("screenshot".equals(op)) {
                byte[] image = screenshot(tab);
                Bundle result = ok();
                if (image == null) return error("could not capture screenshot");
                result.putByteArray("screenshot", image);
                return result;
            } else {
                return error("unknown action: " + op);
            }
            Bundle result = ok();
            result.putString("url", tab.url);
            result.putString("title", tab.title);
            return result;
        });
    }

    Bundle closeTab(String id) throws Exception {
        return onMain(() -> {
            Tab tab = tabs.remove(id);
            if (tab == null) return ok();
            disposeTab(tab);
            return ok();
        });
    }

    Bundle status() throws Exception {
        return onMain(() -> {
            Bundle result = ok();
            result.putBoolean("available", true);
            result.putString("engine", "android-system-webview");
            result.putInt("tabs", tabs.size());
            result.putInt("browsers", 1);
            return result;
        });
    }

    Bundle pollEvents() throws Exception {
        return onMain(() -> {
            Bundle result = ok();
            ArrayList<String> copy = new ArrayList<>(events);
            events.clear();
            result.putStringArrayList("events", copy);
            return result;
        });
    }

    void destroy() {
        try {
            onMain(() -> {
                for (Tab tab : tabs.values()) {
                    disposeTab(tab);
                }
                tabs.clear();
                return null;
            });
        } catch (Throwable ignored) {
        }
    }

    void trimMemory(int level) {
        try {
            onMain(() -> {
                for (Tab tab : tabs.values()) {
                    if (tab.web != null) {
                        tab.web.clearCache(false);
                        if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL) {
                            tab.web.freeMemory();
                        }
                    }
                }
                return null;
            });
        } catch (Throwable ignored) {
        }
    }

    private void configure(Tab tab, Bundle options) {
        WebView web = tab.web = new WebView(context);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        if (options != null && options.getString("ua") != null) {
            settings.setUserAgentString(options.getString("ua"));
        }
        web.setLayoutParams(new ViewGroup.LayoutParams(tab.width, tab.height));
        web.measure(View.MeasureSpec.makeMeasureSpec(tab.width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(tab.height, View.MeasureSpec.EXACTLY));
        web.layout(0, 0, tab.width, tab.height);
        // These WebViews are headless and are rendered into screenshots. A
        // software layer avoids reserving a GPU surface per worker process.
        web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                tab.status = "LOADING";
                tab.url = url;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                tab.status = "READY";
                tab.url = url;
                tab.title = view.getTitle() == null ? "" : view.getTitle();
                finishLoad(tab);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (request == null || request.isForMainFrame()) {
                    tab.status = "ERROR";
                    tab.error = error == null ? "navigation failed"
                            : String.valueOf(error.getDescription());
                    finishLoad(tab);
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view,
                    android.webkit.RenderProcessGoneDetail detail) {
                tab.status = "ERROR";
                tab.error = "WebView renderer stopped";
                finishLoad(tab);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onReceivedTitle(WebView view, String title) {
                tab.title = title == null ? "" : title;
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog,
                                          boolean isUserGesture, android.os.Message resultMsg) {
                addEvent("new-tab", tab.id, view.getUrl());
                return false;
            }
        });
        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            addEvent("download", tab.id, url);
        });
    }

    private void installIdentityScript(Tab tab, Bundle options) {
        if (options == null || !options.getBoolean("spoofIdentity", false)) return;
        try {
            JSONObject fp = new JSONObject();
            putString(fp, options, "ua", "");
            putString(fp, options, "locale", "en-US");
            putString(fp, options, "timezone", "");
            putString(fp, options, "platform", "");
            putString(fp, options, "vendor", "");
            putString(fp, options, "model", "");
            putString(fp, options, "os", "");
            putString(fp, options, "gpuV", "");
            putString(fp, options, "gpuR", "");
            putInt(fp, options, "cores", 8);
            putInt(fp, options, "memory", 8);
            putInt(fp, options, "touch", 5);
            putInt(fp, options, "colorDepth", 24);
            putInt(fp, options, "resW", tab.width);
            putInt(fp, options, "resH", tab.height);
            putDouble(fp, options, "dpr", 2.0);
            String script = identityScript(fp);
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(tab.web, script,
                        Collections.singleton("*"));
            }
        } catch (Throwable ignored) {
            // The WebView provider may not expose document-start scripts. The
            // actual navigation remains usable with the native UA/viewport.
        }
    }

    private static String identityScript(JSONObject fp) {
        String json = fp.toString();
        return "(function(){const FP=" + json + ";"
                + "const def=(o,k,v)=>{try{Object.defineProperty(o,k,{get:()=>v,configurable:true});}catch(e){}};"
                + "def(Navigator.prototype,'language',FP.locale);"
                + "def(Navigator.prototype,'languages',[FP.locale,'en']);"
                + "def(Navigator.prototype,'platform',FP.platform);"
                + "def(Navigator.prototype,'vendor',FP.vendor);"
                + "def(Navigator.prototype,'hardwareConcurrency',FP.cores);"
                + "def(Navigator.prototype,'deviceMemory',FP.memory);"
                + "def(Navigator.prototype,'maxTouchPoints',FP.touch);"
                + "try{if(/Chrome|Chromium|Edg/i.test(FP.ua)){"
                + "const mobile=/Android|Mobile|iPhone|iPad/i.test(FP.ua);"
                + "const version=(FP.chrome||'120').split('.')[0];"
                + "Object.defineProperty(navigator,'userAgentData',{get:()=>({"
                + "mobile:mobile,platform:FP.platform,brands:[{brand:'Chromium',version:version}],"
                + "getHighEntropyValues:async()=>({platform:FP.platform,model:FP.model,"
                + "platformVersion:FP.os,architecture:'arm',uaFullVersion:FP.chrome||'120.0'})}),configurable:true});"
                + "}}catch(e){}"
                + "def(Screen.prototype,'width',FP.resW);def(Screen.prototype,'height',FP.resH);"
                + "def(Screen.prototype,'availWidth',FP.resW);def(Screen.prototype,'availHeight',FP.resH);"
                + "def(Screen.prototype,'colorDepth',FP.colorDepth);def(Screen.prototype,'pixelDepth',FP.colorDepth);"
                + "try{Object.defineProperty(window,'devicePixelRatio',{get:()=>FP.dpr,configurable:true});}catch(e){}"
                + "try{const g=WebGLRenderingContext.prototype.getParameter;"
                + "WebGLRenderingContext.prototype.getParameter=function(p){"
                + "if(p===37445)return FP.gpuV;if(p===37446)return FP.gpuR;return g.call(this,p)};"
                + "if(typeof WebGL2RenderingContext!=='undefined'){const g2=WebGL2RenderingContext.prototype.getParameter;"
                + "WebGL2RenderingContext.prototype.getParameter=function(p){"
                + "if(p===37445)return FP.gpuV;if(p===37446)return FP.gpuR;return g2.call(this,p)}}}catch(e){}"
                + "try{const r=Intl.DateTimeFormat.prototype.resolvedOptions;"
                + "Intl.DateTimeFormat.prototype.resolvedOptions=function(){const o=r.call(this);"
                + "if(FP.locale)o.locale=FP.locale;if(FP.timezone)o.timeZone=FP.timezone;return o};}catch(e){}"
                + "})();";
    }

    private static void putString(JSONObject out, Bundle in, String key, String fallback)
            throws Exception {
        out.put(key, in.getString(key, fallback));
    }

    private static void putInt(JSONObject out, Bundle in, String key, int fallback)
            throws Exception {
        out.put(key, in.getInt(key, fallback));
    }

    private static void putDouble(JSONObject out, Bundle in, String key, double fallback)
            throws Exception {
        out.put(key, in.getDouble(key, fallback));
    }

    private void clearTabData() {
        try {
            CookieManager cookies = CookieManager.getInstance();
            cookies.removeAllCookies(null);
            cookies.flush();
        } catch (Throwable ignored) {
        }
        try {
            WebStorage.getInstance().deleteAllData();
        } catch (Throwable ignored) {
        }
    }

    private void disposeTab(Tab tab) {
        try {
            tab.web.stopLoading();
            tab.web.clearCache(true);
            tab.web.clearHistory();
            tab.web.clearFormData();
            tab.web.clearSslPreferences();
            tab.web.destroy();
        } catch (Throwable ignored) {
        }
        clearTabData();
        if (tab.relay != null) tab.relay.close();
    }

    /**
     * ProxyController is process-wide. That is safe here because the router
     * gives every tab its own worker process. Credentialed upstream proxies use
     * a localhost relay inside that same worker.
     */
    private void loadWithProxy(Tab tab, String target) {
        String proxy = tab.proxy;
        if (proxy == null || proxy.trim().isEmpty()) {
            loadDirect(tab, target);
            return;
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            tab.proxyWarning = "This WebView provider does not support per-tab proxy override";
            loadDirect(tab, target);
            return;
        }
        try {
            URI parsed = URI.create(proxy);
            String scheme = parsed.getScheme() == null ? "http" : parsed.getScheme().toLowerCase();
            String host = parsed.getHost();
            int port = parsed.getPort();
            if (host == null || port <= 0) throw new IllegalArgumentException("invalid proxy");
            if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
                if (tab.relay == null) {
                    tab.relay = AuthenticatedProxyRelay.start(proxy);
                }
                proxy = "http://127.0.0.1:" + tab.relay.port();
                scheme = "http";
            } else if (!"socks5".equals(scheme) && !"socks4".equals(scheme)) {
                scheme = "http";
            }
            ProxyConfig config = new ProxyConfig.Builder()
                    .addProxyRule(tab.relay == null
                            ? scheme + "://" + host + ":" + port : proxy)
                    .addDirect()
                    .build();
            ProxyController.getInstance().setProxyOverride(config, mainExecutor, () -> {
                tab.proxyApplied = true;
                if (tab.relay != null) tab.proxyWarning = "Authenticated proxy relay active";
                tab.web.loadUrl(target);
            });
        } catch (Throwable e) {
            if (tab.relay != null) {
                tab.relay.close();
                tab.relay = null;
            }
            tab.proxyWarning = "Proxy could not be applied: " + e.getMessage();
            loadDirect(tab, target);
        }
    }

    private void loadDirect(Tab tab, String target) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
            tab.web.loadUrl(target);
            return;
        }
        ProxyController.getInstance().clearProxyOverride(mainExecutor,
                () -> tab.web.loadUrl(target));
    }

    private String scriptFor(String action, Bundle args) {
        if ("eval".equals(action)) return args.getString("js", "void 0");
        if ("text".equals(action)) {
            return "(()=>((document.body&&document.body.innerText)||'').slice(0,4000))()";
        }
        if ("scroll".equals(action)) {
            double dy = args.getDouble("dy", 600);
            if (!Double.isFinite(dy)) dy = 600;
            return "(()=>{const dy=" + dy + ";"
                    + "const before=window.scrollY||0;"
                    + "window.scrollTo(0,before+dy);"
                    + "let after=window.scrollY||0;"
                    + "if(Math.abs(after-before)<Math.abs(dy)*0.5){"
                    + "const es=[...document.querySelectorAll('*')].filter(e=>"
                    + "e.scrollHeight>e.clientHeight+40&&/(auto|scroll|overlay)/"
                    + ".test(getComputedStyle(e).overflowY));"
                    + "es.sort((a,b)=>b.scrollHeight-a.scrollHeight);"
                    + "if(es[0]){es[0].scrollTop+=dy;after=es[0].scrollTop;}}"
                    + "return {y:Math.round(after),moved:Math.round(after-before)}})()";
        }
        if ("click".equals(action)) {
            double x = args.getDouble("x", 0);
            double y = args.getDouble("y", 0);
            return "(()=>{const e=document.elementFromPoint(" + x + "," + y + ");"
                    + "if(!e)return {ok:false};"
                    + "const el=e.closest('a,button,input,[role=\"button\"]')||e;"
                    + "el.scrollIntoView({block:'center',inline:'center'});"
                    + "el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));"
                    + "try{el.click()}catch(_){}"
                    + "return {ok:true,text:(el.innerText||el.value||'').slice(0,80)}})()";
        }
        if ("type".equals(action)) {
            String text = JSONObject.quote(args.getString("text", ""));
            return "(()=>{const e=document.activeElement;"
                    + "if(!e)return false; e.focus();"
                    + "const v=" + text + ";"
                    + "try{const p=Object.getPrototypeOf(e);"
                    + "const d=Object.getOwnPropertyDescriptor(p,'value');"
                    + "if(d&&d.set)d.set.call(e,v);else e.value=v;}catch(_){e.value=v;}"
                    + "e.dispatchEvent(new Event('input',{bubbles:true}));"
                    + "e.dispatchEvent(new Event('change',{bubbles:true}));return true})()";
        }
        if ("key".equals(action)) {
            String key = JSONObject.quote(args.getString("key", "Enter"));
            return "(()=>{const e=document.activeElement||document.body;"
                    + "const k=" + key + ";"
                    + "e.dispatchEvent(new KeyboardEvent('keydown',{key:k,code:k,bubbles:true}));"
                    + "e.dispatchEvent(new KeyboardEvent('keyup',{key:k,code:k,bubbles:true}));"
                    + "return true})()";
        }
        return "void 0";
    }

    private String evaluate(Tab tab, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>("null");
        main.post(() -> {
            if (tab.web == null) {
                done.countDown();
                return;
            }
            tab.web.evaluateJavascript(script, value -> {
                result.set(value == null ? "null" : value);
                done.countDown();
            });
        });
        if (!done.await(30, TimeUnit.SECONDS)) throw new Exception("JavaScript evaluation timed out");
        return result.get();
    }

    private byte[] screenshot(Tab tab) {
        int width = Math.max(1, Math.min(tab.width, 600));
        int height = Math.max(1, Math.min(tab.height, 1000));
        try {
            tab.web.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
            tab.web.layout(0, 0, width, height);
            Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            tab.web.draw(new Canvas(bitmap));
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, 40, output);
            bitmap.recycle();
            return output.toByteArray();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private Tab getTab(String id) throws Exception {
        return onMain(() -> require(id));
    }

    private Bundle tabResult(Tab tab) {
        Bundle result = ok();
        result.putString("tabId", tab.id);
        result.putString("url", tab.url);
        result.putString("finalUrl", tab.url);
        result.putString("title", tab.title);
        result.putString("status", tab.status);
        if (!tab.error.isEmpty()) result.putString("error", tab.error);
        if (tab.proxyWarning != null) result.putString("warning", tab.proxyWarning);
        result.putBoolean("proxyApplied", tab.proxyApplied);
        return result;
    }

    private void awaitLoad(Tab tab) throws Exception {
        CountDownLatch latch = tab.loadLatch;
        if (latch != null) latch.await(30, TimeUnit.SECONDS);
    }

    private void finishLoad(Tab tab) {
        CountDownLatch latch = tab.loadLatch;
        if (latch != null) latch.countDown();
    }

    private Tab require(String id) throws Exception {
        Tab tab = tabs.get(id);
        if (tab == null) throw new Exception("page not found: " + id);
        return tab;
    }

    private <T> T onMain(Callable<T> task) throws Exception {
        if (Looper.myLooper() == main.getLooper()) return task.call();
        FutureTask<T> future = new FutureTask<>(task);
        if (!main.post(future)) throw new Exception("engine main thread stopped");
        return future.get(30, TimeUnit.SECONDS);
    }

    private void addEvent(String type, String tabId, String value) {
        try {
            JSONObject event = new JSONObject();
            event.put("type", type);
            event.put("tabId", tabId);
            event.put("value", value == null ? "" : value);
            events.add(event.toString());
            while (events.size() > 100) events.removeFirst();
        } catch (Throwable ignored) {
        }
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

    private static String decode(String raw) {
        if (raw == null || "null".equals(raw) || "undefined".equals(raw)) return "";
        if (raw.length() >= 2 && raw.charAt(0) == '"' && raw.charAt(raw.length() - 1) == '"') {
            try {
                return new JSONObject("{\"v\":" + raw + "}").getString("v");
            } catch (Throwable ignored) {
            }
        }
        return raw;
    }

    private static final class Tab {
        final String id;
        WebView web;
        String url = "about:blank";
        String title = "";
        String status = "IDLE";
        String error = "";
        String proxy;
        String proxyWarning;
        boolean proxyApplied;
        AuthenticatedProxyRelay relay;
        int width = 412;
        int height = 915;
        CountDownLatch loadLatch;

        Tab(String id) {
            this.id = id;
        }
    }

    private final Executor mainExecutor = command -> main.post(command);
}
