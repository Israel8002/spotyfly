package com.mrdeep.app;

import android.Manifest;
import android.app.PendingIntent;
import android.app.usage.StorageStatsManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.storage.StorageManager;
import android.provider.Settings;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLConnection;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

@CapacitorPlugin(name = "SpotiflyNative", permissions = {
    @Permission(alias = "legacyWrite", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
})
public class SpotiflyNativePlugin extends Plugin {
    private static final String TAG = "SpotiflyMedia";
    private static final int ARTWORK_BYTE_LIMIT = 4 * 1024 * 1024;
    private final Mp3Downloads mp3Downloads = new Mp3Downloads();
    private final ExecutorService artworkExecutor = Executors.newSingleThreadExecutor();
    private MediaSession session;
    private boolean playbackServiceStarted;
    private boolean playbackServiceStopPending;
    private final Handler playbackHandler = new Handler(Looper.getMainLooper());
    private final Runnable stopPlaybackService = () -> {
        playbackServiceStopPending = false;
        updatePlaybackService(false);
    };
    private Future<?> artworkTask;
    private int artworkVersion;
    private String mediaId = "";
    private String title = "";
    private String artist = "";
    private String album = "";
    private String albumArtist = "";
    private long trackNumber;
    private long discNumber;
    private long totalTracks;
    private long year;
    private String artworkSource = "";
    private String artworkLocalId = "";
    private Bitmap cover;
    private long duration;

    @Override
    public void load() {
        session = new MediaSession(getContext(), "Spotifly");
        Intent appIntent = new Intent(getContext(), MainActivity.class);
        session.setSessionActivity(PendingIntent.getActivity(getContext(), 0, appIntent, PendingIntent.FLAG_IMMUTABLE));
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { sendAction("play"); }
            @Override public void onPause() { sendAction("pause"); }
            @Override public void onStop() { sendAction("pause"); }
            @Override public void onSkipToNext() { sendAction("nexttrack"); }
            @Override public void onSkipToPrevious() { sendAction("previoustrack"); }
            @Override public void onSeekTo(long position) {
                notifyListeners("mediaAction", new JSObject().put("action", "seekto").put("seekTime", position / 1000.0));
            }
        }, new Handler(Looper.getMainLooper()));
    }

    private void sendAction(String action) {
        notifyListeners("mediaAction", new JSObject().put("action", action));
    }

    private void updatePlaybackService(boolean active) {
        if (active == playbackServiceStarted || session == null) return;
        Intent intent = new Intent(getContext(), PlaybackService.class);
        if (!active) {
            getContext().stopService(intent);
            playbackServiceStarted = false;
            return;
        }
        intent.putExtra(PlaybackService.SESSION, session.getSessionToken());
        try {
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(intent);
            else getContext().startService(intent);
            playbackServiceStarted = true;
        } catch (IllegalStateException | SecurityException exception) {
            Log.d(TAG, "Playback service could not be started", exception);
        }
    }

    private String deviceUuid() {
        String id = Settings.Secure.getString(getContext().getContentResolver(), Settings.Secure.ANDROID_ID);
        if (id == null || !id.matches("(?i)[0-9a-f]{16}")) return "";
        id = id.toUpperCase(Locale.ROOT);
        return "SPF-" + id.substring(0, 4) + "-" + id.substring(4, 8) + "-" + id.substring(8, 12) + "-" + id.substring(12);
    }

    @PluginMethod
    public void getDevice(PluginCall call) {
        String id = deviceUuid();
        if (id.isEmpty()) call.reject("No Android device ID is available.");
        else call.resolve(new JSObject().put("uuid", id));
    }

    @PluginMethod
    public void getCacheStorage(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            call.resolve();
            return;
        }
        try {
            StorageStatsManager manager = getContext().getSystemService(StorageStatsManager.class);
            if (manager == null) {
                call.resolve();
                return;
            }
            UUID volume = getContext().getApplicationInfo().storageUuid;
            long bytes = manager.queryStatsForUid(volume == null ? StorageManager.UUID_DEFAULT : volume,
                android.os.Process.myUid()).getCacheBytes();
            call.resolve(new JSObject().put("bytes", bytes));
        } catch (IOException | RuntimeException exception) {
            call.reject("Android cache usage is unavailable.", exception);
        }
    }

    @PluginMethod
    public void clearWebCache(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            try {
                getBridge().getWebView().clearCache(true);
                call.resolve();
            } catch (RuntimeException exception) {
                call.reject("Could not clear the WebView cache.", exception);
            }
        });
    }

    @PluginMethod
    public void getNetworkStatus(PluginCall call) {
        ConnectivityManager manager = getContext().getSystemService(ConnectivityManager.class);
        if (manager == null) {
            call.resolve();
            return;
        }
        Network network = manager.getActiveNetwork();
        NetworkCapabilities caps = network == null ? null : manager.getNetworkCapabilities(network);
        String transport = caps == null ? (network == null ? "Disconnected" : "Unknown") :
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ? "VPN" :
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "Wi-Fi" :
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "Mobile data" :
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "Ethernet" : "Other";
        String internet = network == null ? "Offline" : caps == null ? "Unknown" :
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? "Internet access verified by Android" :
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL) ? "Network sign-in required" :
            "Internet access unverified";
        call.resolve(new JSObject().put("transport", transport).put("internet", internet));
    }

    @PluginMethod
    public void copyNetworkDiagnostics(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            try {
                ClipboardManager clipboard = getContext().getSystemService(ClipboardManager.class);
                if (clipboard == null) {
                    call.reject("Clipboard unavailable.");
                    return;
                }
                clipboard.setPrimaryClip(ClipData.newPlainText("Spotifly network diagnostics", call.getString("text", "")));
                call.resolve();
            } catch (RuntimeException exception) {
                call.reject("Could not copy the diagnostics.", exception);
            }
        });
    }

    @PluginMethod
    public void openTelegram(PluginCall call) {
        Uri url = Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme()) || !"t.me".equals(url.getHost()) ||
            !"/lt64x".equals(url.getPath()) || url.getUserInfo() != null || url.getPort() != -1) {
            call.reject("Invalid contact link.");
            return;
        }
        Uri.Builder telegram = new Uri.Builder().scheme("tg").authority("resolve").appendQueryParameter("domain", "lt64x");
        String message = url.getQueryParameter("text");
        if (message != null) telegram.appendQueryParameter("text", message);
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, telegram.build()));
            } catch (ActivityNotFoundException exception) {
                try {
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException noBrowser) {
                    call.reject("No app is available to open Telegram.");
                    return;
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void beginMp3Download(PluginCall call) {
        if (!DownloadLicense.isValid(call.getString("licenseKey"), deviceUuid())) {
            call.reject("An active annual license is required.");
            return;
        }
        if (Build.VERSION.SDK_INT < 29 && getPermissionState("legacyWrite") != PermissionState.GRANTED) {
            requestPermissionForAlias("legacyWrite", call, "mp3Permission");
            return;
        }
        createMp3Download(call);
    }

    @PermissionCallback
    private void mp3Permission(PluginCall call) {
        if (call == null) return;
        if (getPermissionState("legacyWrite") == PermissionState.GRANTED &&
            DownloadLicense.isValid(call.getString("licenseKey"), deviceUuid())) createMp3Download(call);
        else call.reject("Downloads require storage access and an active license.");
    }

    private void createMp3Download(PluginCall call) {
        try {
            String id = mp3Downloads.begin(getContext(), call.getString("filename", ""));
            call.resolve(new JSObject().put("id", id));
        } catch (IOException | RuntimeException exception) {
            call.reject("Could not prepare the MP3 file.", exception);
        }
    }

    @PluginMethod
    public void appendMp3Download(PluginCall call) {
        try {
            mp3Downloads.append(call.getString("id", ""), call.getString("chunk", ""));
            call.resolve();
        } catch (IOException | RuntimeException exception) {
            call.reject("Could not write the MP3 file.", exception);
        }
    }

    @PluginMethod
    public void finishMp3Download(PluginCall call) {
        String id = call.getString("id", "");
        if (!DownloadLicense.isValid(call.getString("licenseKey"), deviceUuid())) {
            mp3Downloads.cancel(id);
            call.reject("An active annual license is required.");
            return;
        }
        try {
            mp3Downloads.finish(getContext(), id);
            call.resolve();
        } catch (IOException | RuntimeException exception) {
            call.reject("Could not save the MP3 to Downloads.", exception);
        }
    }

    @PluginMethod
    public void cancelMp3Download(PluginCall call) {
        mp3Downloads.cancel(call.getString("id", ""));
        call.resolve();
    }

    @PluginMethod
    public void setMetadata(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (session == null) { call.resolve(); return; }
            String trackId = call.getString("trackId", "");
            String artwork = call.getString("artwork", "");
            String localId = call.getString("localId", "");
            boolean newTrack = !mediaId.equals(trackId);
            boolean artworkChanged = newTrack || !artwork.equals(artworkSource) || !localId.equals(artworkLocalId);
            if (newTrack) duration = 0;
            mediaId = trackId;
            title = call.getString("title", "");
            artist = call.getString("artist", "");
            album = call.getString("album", "");
            albumArtist = call.getString("albumArtist", "");
            trackNumber = call.getData().optLong("trackNumber");
            discNumber = call.getData().optLong("discNumber");
            totalTracks = call.getData().optLong("totalTracks");
            year = call.getData().optLong("year");
            if (artworkChanged) {
                artworkSource = artwork;
                artworkLocalId = localId;
                if (newTrack || (artwork.isEmpty() && localId.isEmpty())) cover = null;
                int version = ++artworkVersion;
                if (artworkTask != null) artworkTask.cancel(true);
                artworkTask = null;
                if (!artwork.isEmpty() || !localId.isEmpty()) {
                    artworkTask = artworkExecutor.submit(() -> {
                        Bitmap bitmap = readArtwork(artwork, localId);
                        if (bitmap == null) return;
                        getBridge().executeOnMainThread(() -> {
                            if (session == null || version != artworkVersion) return;
                            cover = bitmap;
                            publishMetadata();
                        });
                    });
                }
            }
            publishMetadata();
            call.resolve();
        });
    }

    private void publishMetadata() {
        if (mediaId.isEmpty()) {
            playbackHandler.removeCallbacks(stopPlaybackService);
            playbackServiceStopPending = false;
            updatePlaybackService(false);
            session.setMetadata(null);
            session.setActive(false);
            return;
        }
        MediaMetadata.Builder metadata = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, mediaId)
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, duration);
        if (!albumArtist.isEmpty()) metadata.putString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST, albumArtist);
        if (trackNumber > 0) metadata.putLong(MediaMetadata.METADATA_KEY_TRACK_NUMBER, trackNumber);
        if (discNumber > 0) metadata.putLong(MediaMetadata.METADATA_KEY_DISC_NUMBER, discNumber);
        if (totalTracks > 0) metadata.putLong(MediaMetadata.METADATA_KEY_NUM_TRACKS, totalTracks);
        if (year > 0) metadata.putLong(MediaMetadata.METADATA_KEY_YEAR, year);
        if (cover != null) {
            metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, cover)
                .putBitmap(MediaMetadata.METADATA_KEY_ART, cover)
                .putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, cover);
        }
        session.setMetadata(metadata.build());
    }

    @PluginMethod
    public void setPlayback(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (session == null || mediaId.isEmpty() || !mediaId.equals(call.getString("trackId"))) {
                call.resolve();
                return;
            }
            long durationMs = call.getData().optLong("durationMs", 0L);
            if (duration != durationMs) {
                duration = durationMs;
                publishMetadata();
            }
            boolean playing = Boolean.TRUE.equals(call.getBoolean("playing"));
            boolean buffering = Boolean.TRUE.equals(call.getBoolean("buffering"));
            long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE |
                PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP;
            if (Boolean.TRUE.equals(call.getBoolean("seekable"))) actions |= PlaybackState.ACTION_SEEK_TO;
            int status = buffering ? PlaybackState.STATE_BUFFERING : playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
            session.setPlaybackState(new PlaybackState.Builder()
                .setActions(actions)
                .setState(status, call.getData().optLong("positionMs", 0L), playing && !buffering ? call.getFloat("rate", 1f) : 0f,
                    SystemClock.elapsedRealtime())
                .build());
            if ((playing || buffering) && !session.isActive()) session.setActive(true);
            if (playing || buffering) {
                playbackHandler.removeCallbacks(stopPlaybackService);
                playbackServiceStopPending = false;
                updatePlaybackService(true);
            } else if (playbackServiceStarted && !playbackServiceStopPending) {
                playbackServiceStopPending = true;
                playbackHandler.postDelayed(stopPlaybackService, 3000);
            }
            call.resolve();
        });
    }

    private Bitmap readArtwork(String address, String localId) {
        try {
            byte[] data;
            if (!address.isEmpty()) {
                URL url = new URL(address);
                if (!"https".equals(url.getProtocol()) && !"http".equals(url.getProtocol())) return null;
                URLConnection connection = url.openConnection();
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(5000);
                if (connection.getContentLengthLong() > ARTWORK_BYTE_LIMIT) return null;
                try (InputStream input = connection.getInputStream()) {
                    ByteArrayOutputStream output = new ByteArrayOutputStream();
                    byte[] block = new byte[8192];
                    int length;
                    while ((length = input.read(block)) != -1) {
                        if (Thread.currentThread().isInterrupted() || output.size() + length > ARTWORK_BYTE_LIMIT) return null;
                        output.write(block, 0, length);
                    }
                    data = output.toByteArray();
                }
            } else {
                PluginHandle downloads = getBridge().getPlugin("DownloadsPlay");
                if (downloads == null || !(downloads.getInstance() instanceof DownloadsPlayPlugin)) return null;
                data = ((DownloadsPlayPlugin) downloads.getInstance()).embeddedArtwork(localId);
            }
            if (data == null || data.length == 0 || data.length > ARTWORK_BYTE_LIMIT) return null;
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, options);
            if (options.outWidth < 1 || options.outHeight < 1) return null;
            options.inSampleSize = 1;
            while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 640) options.inSampleSize *= 2;
            options.inJustDecodeBounds = false;
            return BitmapFactory.decodeByteArray(data, 0, data.length, options);
        } catch (IOException | RuntimeException exception) {
            Log.d(TAG, "Album artwork unavailable", exception);
            return null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        playbackHandler.removeCallbacks(stopPlaybackService);
        updatePlaybackService(false);
        mp3Downloads.close();
        artworkExecutor.shutdownNow();
        if (session != null) {
            session.release();
            session = null;
        }
    }
}
