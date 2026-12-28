package com.autokill.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Small AutoKill controller shell.
 *
 * The companion browser engine is intentionally not bundled. Its signed release
 * manifest and the Binder/AIDL bridge are separate native-port deliverables.
 * This shell provides the safe first-run UX and loads the shared UI assets.
 */
public final class MainActivity extends Activity {
    private static final String ENGINE_MANIFEST_URL =
            "https://raw.githubusercontent.com/Rahat0098/AutoKill/main/engine/manifest.json";
    private WebView web;
    private EngineInstaller.Release engineRelease;
    private TextView engineStatus;
    private Button engineButton;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        showDependencyScreen();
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
        root.addView(text("1. AutoKill Android Browser Engine — Required\n"
                + "2. Shizuku — Required for advanced access\n"
                + "3. Proxy credentials — Optional\n\n"
                + "Total size: calculated from the latest signed release", 15));

        engineButton = new Button(this);
        engineButton.setText("Checking engine release…");
        engineButton.setEnabled(false);
        engineButton.setOnClickListener(v -> downloadEngine());
        root.addView(engineButton);

        Button shizuku = new Button(this);
        shizuku.setText("Get Shizuku");
        shizuku.setOnClickListener(v -> openUrl(
                "https://github.com/RikkaApps/Shizuku/releases/latest"));
        root.addView(shizuku);

        Button continueButton = new Button(this);
        continueButton.setText("Open AutoKill");
        continueButton.setOnClickListener(v -> openSharedUi());
        root.addView(continueButton);
        setContentView(root);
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
                engineButton.setText("Download browser engine (" + release.sizeText() + ")");
                engineButton.setEnabled(true);
            }
        });
    }

    private void openEngineRelease() {
        // Until the signed companion manifest is published, direct the user to
        // the project's release page instead of silently downloading an unknown APK.
        openUrl("https://github.com/Rahat0098/AutoKill/releases");
        Toast.makeText(this,
                "The signed AutoKill browser-engine release will appear here.",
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
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient());
        web.loadUrl("file:///android_asset/web/index.html");
        setContentView(web);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
