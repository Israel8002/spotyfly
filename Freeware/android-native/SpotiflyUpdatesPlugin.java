package com.mrdeep.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "SpotiflyUpdates")
public final class SpotiflyUpdatesPlugin extends Plugin {
    static final String CACHE_SUBDIR = "spotifly-updates";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final char[] HEX = "0123456789abcdef".toCharArray();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private String repository;
    private File updateDirectory;
    private volatile GitHubReleases.Release offered;
    private volatile File verifiedApk;
    private Download active;

    private static final class Download {
        volatile boolean cancelled;
        volatile HttpURLConnection connection;
    }

    @Override
    public void load() {
        repository = GitHubReleases.parseRepository(getConfig().getString("repository", ""));
        updateDirectory = new File(getContext().getCacheDir(), CACHE_SUBDIR);
        // This private directory only contains files staged by this updater.
        File[] leftovers = updateDirectory.listFiles();
        if (leftovers != null) {
            for (File file : leftovers) if (file.isFile()) file.delete();
        }
    }

    @PluginMethod
    public void check(PluginCall call) {
        worker.execute(() -> {
            try {
                String installed = installedPackage(0).versionName;
                JSObject result = new JSObject().put("installed", installed);
                if (repository.isEmpty()) {
                    call.resolve(result.put("status", "unconfigured"));
                    return;
                }
                GitHubReleases.Result latest = GitHubReleases.latest(repository, installed);
                offered = latest.release();
                result.put("status", latest.status()).put("repository", repository);
                if (offered != null) {
                    result.put("version", offered.version()).put("notes", offered.notes()).put("size", offered.size());
                }
                call.resolve(result);
            } catch (Exception exception) {
                String message = exception.getMessage();
                call.reject(message != null && message.startsWith("GitHub")
                    ? message : "Could not reach GitHub. Try again.");
            }
        });
    }

    @PluginMethod
    public synchronized void download(PluginCall call) {
        if (active != null) {
            call.reject("An update is already downloading.");
            return;
        }
        GitHubReleases.Release release = offered;
        if (release == null || !release.version().equals(call.getString("version"))) {
            call.reject("Check for the latest release again.");
            return;
        }
        Download job = new Download();
        active = job;
        worker.execute(() -> downloadApk(call, release, job));
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        requestCancel();
        call.resolve();
    }

    private void requestCancel() {
        HttpURLConnection connection;
        synchronized (this) {
            if (active == null) return;
            active.cancelled = true;
            connection = active.connection;
        }
        if (connection != null) connection.disconnect();
    }

    private void downloadApk(PluginCall call, GitHubReleases.Release release, Download job) {
        File target = null;
        boolean completed = false;
        String failure = null;
        try {
            ensureNotCancelled(job);
            if (!updateDirectory.isDirectory() && !updateDirectory.mkdirs()) {
                throw new IOException("Could not prepare storage for the update.");
            }
            if (updateDirectory.getUsableSpace() < release.size()) {
                throw new IOException("Free up space to download the update.");
            }
            target = File.createTempFile("spotifly-", ".apk", updateDirectory);
            receive(release, target, job);
            ensureNotCancelled(job);
            notifyListeners("updateProgress", new JSObject().put("bytes", release.size()).put("total", release.size()).put("verifying", true));
            verifyApk(target, release.version());
            synchronized (this) {
                ensureNotCancelled(job);
                File previous = verifiedApk;
                verifiedApk = target;
                if (previous != null) previous.delete();
                completed = true;
            }
        } catch (IOException invalid) {
            failure = invalid.getMessage();
        } catch (Exception invalid) {
            failure = "Could not prepare the update.";
        } finally {
            if (!completed && target != null) target.delete();
            synchronized (this) { active = null; }
        }
        if (completed) call.resolve(new JSObject().put("status", "ready"));
        else if (job.cancelled) call.resolve(new JSObject().put("status", "cancelled"));
        else call.reject(failure == null ? "Could not download the update." : failure);
    }

    private void receive(GitHubReleases.Release release, File target, Download job) throws Exception {
        URL initial = release.downloadUrl();
        URL url = initial;
        for (int redirects = 0; redirects <= 5; redirects++) {
            ensureNotCancelled(job);
            if (!GitHubReleases.safeRedirect(url, initial)) throw new IOException("GitHub returned an invalid download URL.");
            HttpURLConnection connection = GitHubReleases.connection(url, 20000);
            job.connection = connection;
            try {
                ensureNotCancelled(job);
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new IOException("GitHub did not provide an APK download URL.");
                    url = new URL(url, location);
                    continue;
                }
                if (status != 200) throw new IOException("GitHub could not deliver the APK (HTTP " + status + ").");
                writeApk(connection, target, release, job);
                return;
            } finally {
                job.connection = null;
                connection.disconnect();
            }
        }
        throw new IOException("The download exceeded the redirect limit.");
    }

    private void writeApk(HttpURLConnection connection, File target, GitHubReleases.Release release, Download job) throws Exception {
        MessageDigest checksum = MessageDigest.getInstance("SHA-256");
        long bytes = 0;
        long lastReport = 0;
        try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(target)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) {
                ensureNotCancelled(job);
                bytes += count;
                if (bytes > release.size()) throw new IOException("The APK size does not match the release.");
                output.write(buffer, 0, count);
                checksum.update(buffer, 0, count);
                long now = SystemClock.elapsedRealtime();
                if (now - lastReport >= 150) {
                    notifyListeners("updateProgress", new JSObject().put("bytes", bytes).put("total", release.size()));
                    lastReport = now;
                }
            }
        }
        if (bytes != release.size()) throw new IOException("The download was incomplete.");
        if (!release.digest().isEmpty() && !release.digest().equals(hex(checksum.digest()))) {
            throw new IOException("The APK checksum does not match GitHub.");
        }
    }

    void verifyApk(File file, String version) throws IOException, PackageManager.NameNotFoundException {
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = installedPackage(flags);
        PackageInfo update = getContext().getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (update == null || !installed.packageName.equals(update.packageName)) {
            throw new IOException("The APK is for a different app.");
        }
        if (!Arrays.equals(GitHubReleases.versionParts(version), GitHubReleases.versionParts(update.versionName == null ? "" : update.versionName)) ||
            versionCode(update) <= versionCode(installed)) {
            throw new IOException("The APK does not contain a newer version matching the release.");
        }
        Signature[] original = signatures(installed);
        Signature[] candidate = signatures(update);
        if (original == null || candidate == null || original.length == 0 || candidate.length != original.length ||
            !new HashSet<>(Arrays.asList(original)).equals(new HashSet<>(Arrays.asList(candidate)))) {
            throw new IOException("The APK signing certificate differs from the installed app.");
        }
    }

    private PackageInfo installedPackage(int flags) throws PackageManager.NameNotFoundException {
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), flags);
    }

    private static Signature[] signatures(PackageInfo pkg) {
        return Build.VERSION.SDK_INT >= 28 && pkg.signingInfo != null ? pkg.signingInfo.getApkContentsSigners() : pkg.signatures;
    }

    private static long versionCode(PackageInfo pkg) {
        return Build.VERSION.SDK_INT >= 28 ? pkg.getLongVersionCode() : pkg.versionCode;
    }

    private static String hex(byte[] bytes) {
        char[] result = new char[bytes.length * 2];
        for (int index = 0; index < bytes.length; index++) {
            result[index * 2] = HEX[(bytes[index] & 255) >>> 4];
            result[index * 2 + 1] = HEX[bytes[index] & 15];
        }
        return new String(result);
    }

    private static void ensureNotCancelled(Download job) throws IOException {
        if (job.cancelled) throw new IOException("Download cancelled.");
    }

    @PluginMethod
    public void install(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (verifiedApk == null || !verifiedApk.isFile()) {
                call.reject("Download the update before installing it.");
                return;
            }
            if (canInstall()) {
                openInstaller(call);
                return;
            }
            try {
                Uri app = Uri.fromParts("package", getContext().getPackageName(), null);
                startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, app), "installPermissionResult");
            } catch (RuntimeException unavailable) {
                call.reject("Android could not open the app installation permission.");
            }
        });
    }

    @ActivityCallback
    private void installPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (canInstall()) openInstaller(call);
        else call.resolve(new JSObject().put("status", "permission-required"));
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void openInstaller(PluginCall call) {
        try {
            Uri apk = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".updates", verifiedApk);
            Intent installer = new Intent(Intent.ACTION_VIEW);
            installer.setDataAndType(apk, APK_MIME);
            installer.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(installer);
            call.resolve(new JSObject().put("status", "installer-opened"));
        } catch (RuntimeException unavailable) {
            call.reject("Could not open the Android installer.");
        }
    }

    @Override
    protected void handleOnDestroy() {
        requestCancel();
        worker.shutdownNow();
    }
}
