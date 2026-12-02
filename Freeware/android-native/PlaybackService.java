package com.mrdeep.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** Keeps the WebView playback process and its active media session available with the screen off. */
public final class PlaybackService extends Service {
    static final String SESSION = "mediaSession";
    private static final String CHANNEL = "spotifly-playback";
    private static final int NOTIFICATION = 104;
    private MediaController controller;
    private PowerManager.WakeLock wakeLock;
    private boolean playing;
    private final MediaController.Callback callback = new MediaController.Callback() {
        @Override public void onMetadataChanged(MediaMetadata metadata) {
            getSystemService(NotificationManager.class).notify(NOTIFICATION, notification(metadata));
        }

        @Override public void onPlaybackStateChanged(PlaybackState state) {
            boolean active = isPlaying(state);
            if (active == playing) return;
            playing = active;
            onMetadataChanged(controller.getMetadata());
        }

        @Override public void onSessionDestroyed() {
            stopSelf();
        }
    };

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (action != null) {
            if (controller != null) {
                MediaController.TransportControls controls = controller.getTransportControls();
                switch (action) {
                    case "previous" -> controls.skipToPrevious();
                    case "play" -> controls.play();
                    case "pause" -> controls.pause();
                    case "next" -> controls.skipToNext();
                }
            } else {
                stopSelf(startId);
            }
            return START_NOT_STICKY;
        }
        MediaSession.Token token = intent == null ? null : intent.getParcelableExtra(SESSION);
        if (token == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (controller != null) controller.unregisterCallback(callback);
        controller = new MediaController(this, token);
        playing = isPlaying(controller.getPlaybackState());
        controller.registerCallback(callback);
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW));
        }
        Notification notification = notification(controller.getMetadata());
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION, notification);
        }
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager.class)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Spotifly:Playback");
            wakeLock.acquire();
        }
        return START_NOT_STICKY;
    }

    private Notification notification(MediaMetadata metadata) {
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return builder.setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(metadata == null ? "Spotifly" : metadata.getText(MediaMetadata.METADATA_KEY_TITLE))
            .setContentText(metadata == null ? "" : metadata.getText(MediaMetadata.METADATA_KEY_ARTIST))
            .setContentIntent(controller.getSessionActivity())
            .addAction(action(android.R.drawable.ic_media_previous, "Previous", "previous"))
            .addAction(playing ? action(android.R.drawable.ic_media_pause, "Pause", "pause")
                : action(android.R.drawable.ic_media_play, "Play", "play"))
            .addAction(action(android.R.drawable.ic_media_next, "Next", "next"))
            .setStyle(new Notification.MediaStyle().setMediaSession(controller.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .build();
    }

    private Notification.Action action(int icon, String label, String command) {
        Intent intent = new Intent(this, PlaybackService.class).setAction(command);
        return new Notification.Action.Builder(icon, label,
            PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)).build();
    }

    private static boolean isPlaying(PlaybackState state) {
        return state != null && (state.getState() == PlaybackState.STATE_PLAYING ||
            state.getState() == PlaybackState.STATE_BUFFERING);
    }

    @Override public IBinder onBind(Intent intent) {
        return null;
    }

    @Override public void onDestroy() {
        if (controller != null) controller.unregisterCallback(callback);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
