package com.autokill.app;

import android.app.Activity;
import android.content.Context;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.Window;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import rikka.shizuku.Shizuku;

/**
 * Small AutoKill controller shell.
 *
 * The companion browser engine is intentionally not bundled. Its signed release
 * manifest and the Binder/AIDL bridge are separate native-port deliverables.
 * This shell provides the safe first-run UX and loads the shared UI assets.
 */
public final class MainActivity extends Activity {
    private static final String ENGINE_MANIFEST_URL =
            "https://raw.githubusercontent.com/Rahat0098/AutoKill/72190b8/engine/manifest.json";
    private WebView web;
    private EngineInstaller.Release engineRelease;
    private TextView engineStatus;
    private TextView engineConnectionStatus;
    private Button engineButton;
    private TextView shizukuStatus;
    private Button shizukuButton;
    private Button continueButton;
    private static final int SHIZUKU_REQUEST_CODE = 7001;
    private EngineClient engineClient;
    private boolean shizukuReady;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        configureSystemBars();
        engineClient = new EngineClient(this, available -> {
            if (engineConnectionStatus != null) {
                engineConnectionStatus.setText(available
                        ? "Android browser engine connected"
                        : engineClient.isInstalled()
                                ? "Browser engine installed; connecting…"
                                : "Android browser engine is not installed");
            }
            updateEngineButton();
            updateContinueButton();
            if (available && web == null && continueButton != null && !isFinishing()) {
                openSharedUi();
            }
        });
        engineClient.bind();
        showDependencyScreen();
    }

    private void configureSystemBars() {
        Window window = getWindow();
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.BLACK);
        window.setNavigationBarColor(Color.BLACK);
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            window.setNavigationBarDividerColor(Color.BLACK);
        }
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        window.getDecorView().setSystemUiVisibility(0);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(true);
        }
    }

    private TextView text(String value, int size) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(size);
        t.setTextColor(0xff243247);
        t.setPadding(24, 14, 24, 14);
        return t;
    }

    private void showDependencyScreen() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(20, 42, 20, 20);
        root.setBackgroundColor(0xfff7f9fc);

        root.addView(text("AutoKill", 30));
        root.addView(text("Required downloads", 19));
        root.addView(text(
                "AutoKill is lightweight. The browser engine is downloaded separately and is not bundled in this APK.",
                14));
        engineStatus = text("Checking latest signed engine release…", 14);
        root.addView(engineStatus);
        engineConnectionStatus = text("Checking installed browser engine…", 14);
        root.addView(engineConnectionStatus);
        root.addView(text("1. AutoKill Android Browser Engine — Required\n"
                 + "2. Shizuku — Optional for advanced access\n"
                + "3. Proxy credentials — Optional\n\n"
                + "Total size: calculated from the latest signed release", 15));

        engineButton = new Button(this);
        engineButton.setText("Checking engine release…");
        engineButton.setEnabled(false);
        engineButton.setOnClickListener(v -> downloadEngine());
        root.addView(engineButton);

        shizukuStatus = text("Checking Shizuku status…", 14);
        root.addView(shizukuStatus);
        shizukuButton = new Button(this);
        shizukuButton.setText("Checking Shizuku…");
        shizukuButton.setEnabled(false);
        shizukuButton.setOnClickListener(v -> handleShizukuAction());
        root.addView(shizukuButton);

        continueButton = new Button(this);
        continueButton.setText("Open AutoKill");
        continueButton.setEnabled(false);
        continueButton.setOnClickListener(v -> openSharedUi());
        root.addView(continueButton);
        setContentView(root);
        checkShizuku();
        checkEngineConnection();
        EngineInstaller.fetch(ENGINE_MANIFEST_URL, (release, error) -> {
            engineRelease = release;
            if (release == null) {
                engineStatus.setText("Engine release unavailable: " + error);
                engineButton.setText("Open engine releases");
                engineButton.setEnabled(true);
                engineButton.setOnClickListener(v -> openEngineRelease());
            } else {
                engineStatus.setText("Latest engine: " + release.version
                        + " · " + release.sizeText());
                updateEngineButton(release);
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        configureSystemBars();
        if (shizukuStatus != null) checkShizuku();
        if (engineConnectionStatus != null) checkEngineConnection();
    }

    private void updateContinueButton() {
        if (continueButton != null) {
            // Shizuku is only needed for optional advanced system-access
            // features. The browser engine is the only dependency required to
            // open the normal AutoKill UI.
            continueButton.setEnabled(engineClient != null
                    && engineClient.isConnected());
        }
    }

    private void checkEngineConnection() {
        if (engineClient != null) {
            if (engineClient.isInstalled()) {
                if (engineConnectionStatus != null
                        && !engineClient.isConnected()) {
                    engineConnectionStatus.setText("Browser engine installed; connecting…");
                }
                engineClient.bind();
            } else if (engineConnectionStatus != null) {
                engineConnectionStatus.setText("Android browser engine is not installed");
            }
        }
        if (engineConnectionStatus != null) {
            engineConnectionStatus.setText(engineClient != null && engineClient.isAvailable()
                    ? "Android browser engine connected"
                    : engineClient != null && engineClient.isInstalled()
                            ? "Browser engine installed; connecting…"
                            : "Android browser engine is not installed");
        }
        updateEngineButton();
        updateContinueButton();
    }

    private void updateEngineButton() {
        updateEngineButton(engineRelease);
    }

    private void updateEngineButton(EngineInstaller.Release release) {
        if (engineButton == null) return;
        if (engineClient != null && engineClient.isConnected()) {
            engineButton.setText("Browser engine connected");
            engineButton.setEnabled(false);
        } else if (engineClient != null && engineClient.isInstalled()) {
            engineButton.setText("Reconnect browser engine");
            engineButton.setEnabled(true);
            engineButton.setOnClickListener(v -> checkEngineConnection());
        } else if (release != null) {
            engineButton.setText("Download browser engine (" + release.sizeText() + ")");
            engineButton.setEnabled(true);
            engineButton.setOnClickListener(v -> downloadEngine());
        }
    }

    private boolean shizukuGranted() {
        try {
            return Shizuku.pingBinder()
                    && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void checkShizuku() {
        try {
            if (!Shizuku.pingBinder()) {
                shizukuReady = false;
                shizukuStatus.setText("Shizuku is not running. Start Shizuku first.");
                shizukuButton.setText("Download Shizuku");
                shizukuButton.setEnabled(true);
                updateContinueButton();
                return;
            }
            if (Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED) {
                shizukuReady = true;
                shizukuStatus.setText("Shizuku permission granted");
                shizukuButton.setText("Shizuku ready");
                shizukuButton.setEnabled(false);
                updateContinueButton();
            } else {
                shizukuReady = false;
                shizukuStatus.setText("Shizuku is running, but AutoKill permission is not granted.");
                shizukuButton.setText("Grant Shizuku permission");
                shizukuButton.setEnabled(true);
                updateContinueButton();
            }
        } catch (Throwable e) {
            shizukuReady = false;
            shizukuStatus.setText("Shizuku app is not installed.");
            shizukuButton.setText("Download Shizuku");
            shizukuButton.setEnabled(true);
            updateContinueButton();
        }
    }

    private void handleShizukuAction() {
        try {
            if (!Shizuku.pingBinder()) {
                EngineInstaller.fetchLatestGithubApk(
                        "https://api.github.com/repos/RikkaApps/Shizuku/releases/latest",
                        (release, error) -> {
                            if (release == null) {
                                Toast.makeText(this, "Shizuku download unavailable: " + error,
                                        Toast.LENGTH_LONG).show();
                                return;
                            }
                            EngineInstaller.download(this, release);
                            Toast.makeText(this, "Shizuku download started",
                                    Toast.LENGTH_LONG).show();
                        });
                return;
            }
            Shizuku.requestPermission(SHIZUKU_REQUEST_CODE);
            shizukuStatus.setText("Waiting for Shizuku permission…");
        } catch (Throwable e) {
            Toast.makeText(this, "Shizuku permission error: " + e.getMessage(),
                    Toast.LENGTH_LONG).show();
        }
    }

    private void openEngineRelease() {
        Toast.makeText(this,
                "The signed AutoKill browser engine has not been published yet.",
                Toast.LENGTH_LONG).show();
    }

    private void downloadEngine() {
        if (engineRelease == null) {
            openEngineRelease();
            return;
        }
        try {
            EngineInstaller.download(this, engineRelease);
            Toast.makeText(this, "Download started. Verify the release before installing.",
                    Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Toast.makeText(this, "Engine download failed: " + e.getMessage(),
                    Toast.LENGTH_LONG).show();
        }
    }

    private void openUrl(String value) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(value)));
        } catch (Exception e) {
            Toast.makeText(this, "No browser available", Toast.LENGTH_SHORT).show();
        }
    }

    private void openSharedUi() {
        if (engineClient == null || !engineClient.isConnected()) {
            Toast.makeText(this, "Install and start the AutoKill browser engine first",
                    Toast.LENGTH_LONG).show();
            return;
        }
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view,
                    android.webkit.RenderProcessGoneDetail detail) {
                if (web == view) {
                    web = null;
                    Toast.makeText(MainActivity.this,
                            "The UI renderer restarted. Reconnecting…",
                            Toast.LENGTH_SHORT).show();
                    showDependencyScreen();
                    if (engineClient != null) engineClient.bind();
                }
                return true;
            }
        });
        web.addJavascriptInterface(engineClient, "AutoKillEngine");
        web.loadUrl("file:///android_asset/web/index.html");
        setContentView(web);
    }

    @Override
    protected void onDestroy() {
        if (engineClient != null) engineClient.unbind();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
