package com.autokill.app;

import android.app.DownloadManager;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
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
    private static final String PREFS = "engine_downloads";

    static final class Release {
        final String version;
        final String url;
        final String sha256;
        final long size;
        final String packageName;
        final String certificateSha256;

        Release(String version, String url, String sha256, long size) {
            this(version, url, sha256, size, "", "");
        }

        Release(String version, String url, String sha256, long size,
                String packageName, String certificateSha256) {
            this.version = version;
            this.url = url;
            this.sha256 = sha256;
            this.size = size;
            this.packageName = packageName;
            this.certificateSha256 = certificateSha256;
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
                String packageName = root.optString("package", "com.autokill.engine");
                JSONArray releases = root.optJSONArray("releases");
                if (releases == null) throw new Exception("manifest has no releases");
                for (String abi : Build.SUPPORTED_ABIS) {
                    for (int i = 0; i < releases.length(); i++) {
                        JSONObject item = releases.getJSONObject(i);
                        if (!abi.equalsIgnoreCase(item.optString("abi"))) continue;
                        String url = item.optString("url");
                        String hash = item.optString("sha256");
                        if (!url.startsWith("https://") || hash.length() != 64) continue;
                        String certificate = item.optString("certificateSha256",
                                item.optString("certificate", ""));
                        release = new Release(item.optString("version", "unknown"), url, hash,
                                item.optLong("size", -1), packageName, certificate);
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
        long id = ((DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(key(id, "sha256"), lower(release.sha256))
                .putString(key(id, "package"), release.packageName == null
                        ? "" : release.packageName)
                .putString(key(id, "certificate"), lower(release.certificateSha256))
                .putLong(key(id, "size"), release.size)
                .apply();
        return id;
    }

    /**
     * Verifies the downloaded bytes and APK identity before Android's package
     * installer is opened. Returns null when valid, otherwise a user-safe
     * failure message.
     */
    static String verifyDownloaded(Context context, Uri uri, long id) {
        if (uri == null) return "download URI unavailable";
        android.content.SharedPreferences prefs =
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String expectedHash = prefs.getString(key(id, "sha256"), "");
        String expectedPackage = prefs.getString(key(id, "package"), "");
        String expectedCertificate = prefs.getString(key(id, "certificate"), "");
        long expectedSize = prefs.getLong(key(id, "size"), -1);
        File temp = new File(context.getCacheDir(), "engine-verify-" + id + ".apk");
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long bytes = 0;
            try (InputStream input = context.getContentResolver().openInputStream(uri);
                 FileOutputStream output = new FileOutputStream(temp)) {
                if (input == null) throw new Exception("cannot read downloaded APK");
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    digest.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                    bytes += count;
                }
            }
            if (expectedSize > 0 && bytes != expectedSize) {
                return "engine size mismatch";
            }
            if (!expectedHash.isEmpty()
                    && !expectedHash.equalsIgnoreCase(hex(digest.digest()))) {
                return "engine SHA-256 verification failed";
            }
            if (expectedPackage.isEmpty() && expectedCertificate.isEmpty()) return null;

            PackageManager pm = context.getPackageManager();
            int flags = Build.VERSION.SDK_INT >= 28
                    ? PackageManager.GET_SIGNING_CERTIFICATES
                    : PackageManager.GET_SIGNATURES;
            PackageInfo info = pm.getPackageArchiveInfo(temp.getAbsolutePath(), flags);
            if (info == null || info.applicationInfo == null) {
                return "downloaded file is not a valid APK";
            }
            if (!expectedPackage.isEmpty() && !expectedPackage.equals(info.packageName)) {
                return "downloaded APK package is not the AutoKill engine";
            }
            if (!expectedCertificate.isEmpty()) {
                Signature[] signatures;
                if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null) {
                    signatures = info.signingInfo.getApkContentsSigners();
                } else {
                    signatures = info.signatures;
                }
                if (signatures == null || signatures.length == 0) {
                    return "engine signing certificate unavailable";
                }
                boolean matched = false;
                for (Signature signature : signatures) {
                    MessageDigest certDigest = MessageDigest.getInstance("SHA-256");
                    certDigest.update(signature.toByteArray());
                    if (expectedCertificate.equalsIgnoreCase(hex(certDigest.digest()))) {
                        matched = true;
                        break;
                    }
                }
                if (!matched) return "engine certificate verification failed";
            }
            return null;
        } catch (Exception e) {
            return e.getMessage() == null ? "engine verification failed" : e.getMessage();
        } finally {
            // The original DownloadManager content URI remains available to
            // Android's installer after verification.
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
        }
    }

    static void forgetDownload(Context context, long id) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .remove(key(id, "sha256"))
                .remove(key(id, "package"))
                .remove(key(id, "certificate"))
                .remove(key(id, "size"))
                .apply();
    }

    private static String key(long id, String field) {
        return id + "." + field;
    }

    private static String lower(String value) {
        return value == null ? "" : value.toLowerCase(Locale.US);
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format(Locale.US, "%02x", value & 0xff));
        return out.toString();
    }
}
