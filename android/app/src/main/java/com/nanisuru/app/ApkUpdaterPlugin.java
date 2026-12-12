package com.nanisuru.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {

    private static final String UPDATES_DIR = "updates";
    private static final String DEFAULT_APK_NAME = "nanisuru-update.apk";
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean isDownloading = new AtomicBoolean(false);
    private final AtomicBoolean isCancelled = new AtomicBoolean(false);
    private volatile File lastDownloadedApk;

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasInstallPermission());
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (hasInstallPermission()) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }

        Intent intent = new Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + getContext().getPackageName())
        );
        startActivityForResult(call, intent, "handleInstallPermissionResult");
    }

    @ActivityCallback
    private void handleInstallPermissionResult(PluginCall call, ActivityResult ignoredResult) {
        if (call == null) {
            return;
        }
        JSObject result = new JSObject();
        result.put("granted", hasInstallPermission());
        call.resolve(result);
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        isCancelled.set(true);
        JSObject result = new JSObject();
        result.put("cancelled", true);
        call.resolve(result);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String downloadUrl = call.getString("url");
        if (downloadUrl == null || downloadUrl.trim().isEmpty()) {
            call.reject("Missing APK download URL.");
            return;
        }

        String sanitizedUrl = downloadUrl.trim();
        if (!isAllowedDownloadUrl(sanitizedUrl)) {
            call.reject("Download URL must use HTTPS on a trusted GitHub domain.");
            return;
        }

        if (!isDownloading.compareAndSet(false, true)) {
            call.reject("An update download is already in progress.");
            return;
        }

        isCancelled.set(false);
        String requestedName = call.getString("fileName", DEFAULT_APK_NAME);
        String safeFileName = sanitizeFileName(requestedName);

        executor.execute(() -> {
            File updatesDir = new File(getContext().getCacheDir(), UPDATES_DIR);
            File tempFile = new File(updatesDir, safeFileName + ".tmp");
            File finalFile = new File(updatesDir, safeFileName);

            try {
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IOException("Unable to create update cache directory.");
                }

                cleanupOldFiles(updatesDir);
                downloadFileWithRedirects(sanitizedUrl, tempFile);

                if (isCancelled.get()) {
                    deleteQuietly(tempFile);
                    JSObject cancelledResult = new JSObject();
                    cancelledResult.put("status", "cancelled");
                    call.resolve(cancelledResult);
                    return;
                }

                if (finalFile.exists() && !finalFile.delete()) {
                    throw new IOException("Unable to replace previous cached APK.");
                }
                if (!tempFile.renameTo(finalFile)) {
                    throw new IOException("Unable to finalize downloaded APK file.");
                }

                lastDownloadedApk = finalFile;

                if (!hasInstallPermission()) {
                    JSObject result = new JSObject();
                    result.put("status", "needs_permission");
                    result.put("fileName", safeFileName);
                    call.resolve(result);
                    return;
                }

                launchApkInstaller(finalFile);
                JSObject result = new JSObject();
                result.put("status", "installer_launched");
                result.put("fileName", safeFileName);
                call.resolve(result);
            } catch (Exception ex) {
                deleteQuietly(tempFile);
                if (isCancelled.get()) {
                    JSObject cancelledResult = new JSObject();
                    cancelledResult.put("status", "cancelled");
                    call.resolve(cancelledResult);
                } else {
                    String message = ex.getMessage() != null ? ex.getMessage() : "APK download failed.";
                    call.reject(message, ex);
                }
            } finally {
                isDownloading.set(false);
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        File apkFile = resolveCachedApk();
        if (apkFile == null || !apkFile.exists()) {
            call.reject("No downloaded APK found. Please download the update again.");
            return;
        }

        if (!hasInstallPermission()) {
            JSObject result = new JSObject();
            result.put("status", "needs_permission");
            call.resolve(result);
            return;
        }

        try {
            launchApkInstaller(apkFile);
            JSObject result = new JSObject();
            result.put("status", "installer_launched");
            call.resolve(result);
        } catch (Exception ex) {
            String message = ex.getMessage() != null ? ex.getMessage() : "Failed to launch installer.";
            call.reject(message, ex);
        }
    }

    private boolean hasInstallPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private void launchApkInstaller(File apkFile) {
        Context context = getContext();
        Uri contentUri = FileProvider.getUriForFile(
            context,
            context.getPackageName() + ".fileprovider",
            apkFile
        );

        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        android.app.Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> activity.startActivity(installIntent));
        } else {
            context.startActivity(installIntent);
        }
    }

    private void downloadFileWithRedirects(String initialUrl, File targetFile) throws IOException {
        String currentUrl = initialUrl;
        HttpURLConnection connection = null;

        try {
            for (int redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
                if (!isAllowedDownloadUrl(currentUrl)) {
                    throw new IOException("Redirect target is not a trusted HTTPS GitHub URL.");
                }

                URL url = new URL(currentUrl);
                connection = (HttpURLConnection) url.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setRequestProperty("Accept", "application/octet-stream");
                connection.setRequestProperty("User-Agent", "Nanisuru-Android-Updater");

                int responseCode = connection.getResponseCode();
                if (
                    responseCode == HttpURLConnection.HTTP_MOVED_PERM ||
                    responseCode == HttpURLConnection.HTTP_MOVED_TEMP ||
                    responseCode == HttpURLConnection.HTTP_SEE_OTHER ||
                    responseCode == 307 ||
                    responseCode == 308
                ) {
                    String location = connection.getHeaderField("Location");
                    connection.disconnect();
                    connection = null;
                    if (location == null || location.trim().isEmpty()) {
                        throw new IOException("Redirect response missing Location header.");
                    }
                    URL resolved = new URL(url, location.trim());
                    currentUrl = resolved.toString();
                    continue;
                }

                if (responseCode != HttpURLConnection.HTTP_OK) {
                    throw new IOException("Download failed with HTTP " + responseCode + ".");
                }

                long totalBytes = connection.getContentLengthLong();
                long downloadedBytes = 0;
                long lastNotifyAt = 0;
                int lastPercent = -1;

                emitProgress(0, totalBytes, 0);

                try (
                    InputStream input = new BufferedInputStream(connection.getInputStream());
                    FileOutputStream output = new FileOutputStream(targetFile)
                ) {
                    byte[] buffer = new byte[16 * 1024];
                    int bytesRead;
                    while ((bytesRead = input.read(buffer)) != -1) {
                        if (isCancelled.get()) {
                            return;
                        }
                        output.write(buffer, 0, bytesRead);
                        downloadedBytes += bytesRead;

                        long now = System.currentTimeMillis();
                        int percent = totalBytes > 0
                            ? (int) Math.min(100, (downloadedBytes * 100L) / totalBytes)
                            : -1;

                        if (now - lastNotifyAt >= 100 || (percent >= 0 && percent != lastPercent)) {
                            emitProgress(downloadedBytes, totalBytes, percent);
                            lastNotifyAt = now;
                            lastPercent = percent;
                        }
                    }
                    output.flush();
                }

                if (!isCancelled.get()) {
                    emitProgress(downloadedBytes, totalBytes > 0 ? totalBytes : downloadedBytes, 100);
                }
                return;
            }

            throw new IOException("Too many redirects while downloading APK.");
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private void emitProgress(long downloadedBytes, long totalBytes, int percent) {
        JSObject payload = new JSObject();
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("percent", percent);
        notifyListeners("downloadProgress", payload);
    }

    private boolean isAllowedDownloadUrl(String rawUrl) {
        try {
            URL url = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(url.getProtocol())) {
                return false;
            }
            String host = url.getHost();
            if (host == null || host.isEmpty()) {
                return false;
            }
            String lower = host.toLowerCase(Locale.ROOT);
            return (
                lower.equals("github.com") ||
                lower.endsWith(".github.com") ||
                lower.equals("githubusercontent.com") ||
                lower.endsWith(".githubusercontent.com")
            );
        } catch (Exception ignored) {
            return false;
        }
    }

    private String sanitizeFileName(String requestedName) {
        if (requestedName == null || requestedName.trim().isEmpty()) {
            return DEFAULT_APK_NAME;
        }
        String cleaned = requestedName.trim().replaceAll("[^A-Za-z0-9._-]", "_");
        if (!cleaned.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            cleaned = cleaned + ".apk";
        }
        return cleaned;
    }

    private void cleanupOldFiles(File updatesDir) {
        File[] files = updatesDir.listFiles();
        if (files == null) {
            return;
        }
        for (File file : files) {
            deleteQuietly(file);
        }
    }

    private File resolveCachedApk() {
        if (lastDownloadedApk != null && lastDownloadedApk.exists()) {
            return lastDownloadedApk;
        }
        File updatesDir = new File(getContext().getCacheDir(), UPDATES_DIR);
        File[] files = updatesDir.listFiles();
        if (files == null) {
            return null;
        }
        for (File file : files) {
            if (file.isFile() && file.getName().toLowerCase(Locale.ROOT).endsWith(".apk")) {
                lastDownloadedApk = file;
                return file;
            }
        }
        return null;
    }

    private void deleteQuietly(File file) {
        if (file != null && file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    @Override
    protected void handleOnDestroy() {
        isCancelled.set(true);
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
