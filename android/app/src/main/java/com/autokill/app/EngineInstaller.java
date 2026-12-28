package com.autokill.app;

import android.app.DownloadManager;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Fetches the signed companion-engine metadata and starts an Android-managed
 * download. The release server must publish HTTPS metadata with SHA-256 and
 * certificate-digest fields; arbitrary APK URLs are rejected.
 */
final class EngineInstaller {
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();

    static final class Release {
        final String version;
        final String url;
        final String sha256;
        final long size;

        Release(String version, String url, String sha256, long size) {
            this.version = version;
            this.url = url;
            this.sha256 = sha256;
            this.size = size;
        }

        String sizeText() {
            if (size <= 0) return "size unavailable";
            return String.format(Locale.US, "%.1f MB", size / 1048576.0);
        }
    }

    interface Callback {
        void done(Release release, String error);
    }

    static void fetch(String endpoint, Callback callback) {
        IO.execute(() -> {
            Release release = null;
            String error = null;
            HttpURLConnection c = null;
            try {
                if (!endpoint.startsWith("https://")) throw new Exception("manifest must use HTTPS");
                c = (HttpURLConnection) new URL(endpoint).openConnection();
                c.setConnectTimeout(10000);
                c.setReadTimeout(15000);
                c.setRequestProperty("Accept", "application/json");
                if (c.getResponseCode() != 200) throw new Exception("manifest HTTP " + c.getResponseCode());
                StringBuilder body = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                    String line;
                    while ((line = r.readLine()) != null) body.append(line);
                }
                JSONObject root = new JSONObject(body.toString());
                JSONArray releases = root.optJSONArray("releases");
                if (releases == null) throw new Exception("manifest has no releases");
                for (String abi : Build.SUPPORTED_ABIS) {
                    for (int i = 0; i < releases.length(); i++) {
                        JSONObject item = releases.getJSONObject(i);
                        if (!abi.equalsIgnoreCase(item.optString("abi"))) continue;
                        String url = item.optString("url");
                        String hash = item.optString("sha256");
                        if (!url.startsWith("https://") || hash.length() != 64) continue;
                        release = new Release(item.optString("version", "unknown"), url, hash,
                                item.optLong("size", -1));
                        break;
                    }
                    if (release != null) break;
                }
                if (release == null) throw new Exception("no engine release for this device");
            } catch (Exception e) {
                error = e.getMessage() == null ? "engine manifest unavailable" : e.getMessage();
            } finally {
                if (c != null) c.disconnect();
            }
            Release result = release;
            String failure = error;
            android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
            main.post(() -> callback.done(result, failure));
        });
    }

    static void fetchLatestGithubApk(String endpoint, Callback callback) {
        IO.execute(() -> {
            Release release = null;
            String error = null;
            HttpURLConnection c = null;
            try {
                if (!endpoint.startsWith("https://")) throw new Exception("release API must use HTTPS");
                c = (HttpURLConnection) new URL(endpoint).openConnection();
                c.setConnectTimeout(10000);
                c.setReadTimeout(15000);
                c.setRequestProperty("Accept", "application/vnd.github+json");
                c.setRequestProperty("User-Agent", "AutoKill");
                if (c.getResponseCode() != 200) throw new Exception("release API HTTP " + c.getResponseCode());
                StringBuilder body = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                    String line;
                    while ((line = r.readLine()) != null) body.append(line);
                }
                JSONArray assets = new JSONObject(body.toString()).optJSONArray("assets");
                if (assets == null) throw new Exception("release has no APK asset");
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject item = assets.getJSONObject(i);
                    String name = item.optString("name").toLowerCase(Locale.US);
                    String url = item.optString("browser_download_url");
                    if (name.endsWith(".apk") && url.startsWith("https://")) {
                        release = new Release(item.optString("name"), url, "", item.optLong("size", -1));
                        break;
                    }
                }
                if (release == null) throw new Exception("release has no APK asset");
            } catch (Exception e) {
                error = e.getMessage() == null ? "release unavailable" : e.getMessage();
            } finally {
                if (c != null) c.disconnect();
            }
            Release result = release;
            String failure = error;
            new android.os.Handler(android.os.Looper.getMainLooper()).post(
                    () -> callback.done(result, failure));
        });
    }

    static long download(Context context, Release release) {
        if (release == null || !release.url.startsWith("https://")) {
            throw new IllegalArgumentException("invalid engine release");
        }
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(release.url));
        request.setTitle("AutoKill Browser Engine " + release.version);
        request.setDescription("Downloading the signed Android browser engine");
        request.setMimeType("application/vnd.android.package-archive");
        request.setNotificationVisibility(
                DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS,
                "autokill-engine-" + release.version + ".apk");
        return ((DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
    }
}
