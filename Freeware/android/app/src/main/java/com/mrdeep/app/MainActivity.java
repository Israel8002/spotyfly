package com.mrdeep.app;

import android.os.Bundle;
import android.os.Build;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DownloadsPlayPlugin.class);
        registerPlugin(SpotiflyNativePlugin.class);
        registerPlugin(SpotiflyUpdatesPlugin.class);
        super.onCreate(savedInstanceState);
        getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= 26) {
            getBridge().getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript(
                    "window.spotiflyDismissDialog?.() === true", result -> {
                        if (!"true".equals(result)) moveTaskToBack(true);
                    });
            }
        });
    }
}
