package com.mrdeep.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(name = "DownloadsPlay", permissions = {
    @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
    @Permission(alias = "legacyAudio", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
})
public class DownloadsPlayPlugin extends Plugin {
    private static final String STREAM_PREFIX = "/_spotifly_downloads_/";
    private static final String ARTWORK_PREFIX = "/_spotifly_download_art_/";
    private static final String FOLDERS = "folders";
    private static final String FILES = "files";
    private static final String[] COMMON_FOLDERS = {
        Environment.DIRECTORY_MUSIC, Environment.DIRECTORY_DOWNLOADS, "Musica", "Música", "Downloads", "Descargas", "Audio"
    };
    private static final Pattern AUDIO_EXTENSION = Pattern.compile(
        "\\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|wma|aif|aiff|alac|m4b|mp4|amr|mka|webm|3ga|mp2|ac3)$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d*)-(\\d*)$");
    private volatile Map<String, Track> playable = Collections.emptyMap();
    private ContentResolver resolver;
    private SharedPreferences preferences;

    @Override
    public void load() {
        resolver = getContext().getContentResolver();
        preferences = getContext().getSharedPreferences("spotifly_downloads_play", Context.MODE_PRIVATE);
        Uri appUrl = Uri.parse(getBridge().getAppUrl());
        getActivity().runOnUiThread(() -> getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                if (appUrl.getScheme().equals(url.getScheme()) && appUrl.getAuthority().equals(url.getAuthority()) && path != null) {
                    if (path.startsWith(STREAM_PREFIX)) {
                        return stream(request, path.substring(STREAM_PREFIX.length()));
                    }
                    if (path.startsWith(ARTWORK_PREFIX) && "GET".equals(request.getMethod())) {
                        return artwork(path.substring(ARTWORK_PREFIX.length()));
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
        }));
    }

    private boolean audioAccess() {
        String permission = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    byte[] embeddedArtwork(String id) {
        Track track = playable.get(id);
        if (track == null) return null;
        MediaMetadataRetriever metadata = new MediaMetadataRetriever();
        try {
            metadata.setDataSource(getContext(), track.uri);
            return metadata.getEmbeddedPicture();
        } catch (RuntimeException exception) {
            return null;
        } finally {
            try { metadata.release(); } catch (Exception ignored) { }
        }
    }

    @PluginMethod
    public void requestAudioAccess(PluginCall call) {
        if (audioAccess()) call.resolve();
        else requestPermissionForAlias(Build.VERSION.SDK_INT >= 33 ? "audio" : "legacyAudio", call, "audioAccessResult");
    }

    @PermissionCallback
    private void audioAccessResult(PluginCall call) {
        if (call != null) call.resolve();
    }

    @PluginMethod
    public void chooseFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "folderResult");
    }

    @PluginMethod
    public void chooseFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.setType("audio/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "filesResult");
    }

    @ActivityCallback
    private void folderResult(PluginCall call, ActivityResult result) {
        rememberSelection(call, result, FOLDERS);
    }

    @ActivityCallback
    private void filesResult(PluginCall call, ActivityResult result) {
        rememberSelection(call, result, FILES);
    }

    private void rememberSelection(PluginCall call, ActivityResult result, String key) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            call.reject("Selection cancelled", "CANCELLED");
            return;
        }
        getBridge().execute(() -> {
            Set<String> stored = selections(key);
            ClipData multiple = data.getClipData();
            boolean granted = false;
            if (multiple != null) {
                for (int index = 0; index < multiple.getItemCount(); index++) {
                    granted |= rememberUri(multiple.getItemAt(index).getUri(), stored);
                }
            } else granted = rememberUri(data.getData(), stored);
            if (granted) {
                preferences.edit().putStringSet(key, stored).apply();
                call.resolve();
            } else call.reject("Could not save read access.");
        });
    }

    private boolean rememberUri(Uri uri, Set<String> stored) {
        if (uri == null || !"content".equals(uri.getScheme())) return false;
        try {
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            stored.add(uri.toString());
            return true;
        } catch (SecurityException exception) {
            return false;
        }
    }

    private Set<String> selections(String key) {
        return new HashSet<>(preferences.getStringSet(key, Collections.emptySet()));
    }

    @PluginMethod
    public void removeSource(PluginCall call) {
        String id = call.getString("id", "");
        String key = FILES.equals(id) ? FILES : FOLDERS;
        Set<String> stored = selections(key);
        Set<String> removed = new HashSet<>();
        if (FILES.equals(id)) removed.addAll(stored);
        else if (stored.contains(id)) removed.add(id);
        stored.removeAll(removed);
        preferences.edit().putStringSet(key, stored).apply();
        Set<String> other = selections(FILES.equals(key) ? FOLDERS : FILES);
        for (String value : removed) {
            if (other.contains(value)) continue;
            try {
                resolver.releasePersistableUriPermission(Uri.parse(value), Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException ignored) { }
        }
        call.resolve();
    }

    @PluginMethod
    public void scan(PluginCall call) {
        Map<String, Track> found = new LinkedHashMap<>();
        Set<Uri> mediaUris = new HashSet<>();
        boolean allowed = audioAccess();
        boolean partial = !scanAudioIndex(found, mediaUris) && allowed;
        if (Build.VERSION.SDK_INT >= 29) scanDownloadsIndex(found);
        scanCompletedDownloads(found);
        if (allowed) scanCommonFolders(found);

        JSArray sources = new JSArray();
        for (String value : selections(FOLDERS)) {
            Uri tree = Uri.parse(value);
            boolean unavailable = false;
            String name = "Selected folder";
            try {
                String root = DocumentsContract.getTreeDocumentId(tree);
                Uri document = DocumentsContract.buildDocumentUriUsingTree(tree, root);
                String displayName = documentName(document);
                if (!displayName.isEmpty()) name = displayName;
                scanTree(tree, root, found, mediaUris);
            } catch (RuntimeException exception) {
                unavailable = true;
                partial = true;
            }
            sources.put(new JSObject().put("id", value).put("name", name).put("unavailable", unavailable));
        }
        Set<String> selectedFiles = selections(FILES);
        if (!selectedFiles.isEmpty()) {
            boolean unavailable = false;
            for (String value : selectedFiles) {
                Uri uri = Uri.parse(value);
                try {
                    String name = documentName(uri);
                    if (name.isEmpty()) unavailable = true;
                    else addDocument(uri, name, resolver.getType(uri), 0, found, mediaUris);
                } catch (RuntimeException exception) {
                    unavailable = true;
                }
            }
            partial |= unavailable;
            sources.put(new JSObject().put("id", FILES).put("name", "Selected files").put("unavailable", unavailable));
        }

        JSArray tracks = new JSArray();
        Map<String, Track> byId = new HashMap<>();
        for (Track track : found.values()) {
            byId.put(track.id, track);
            tracks.put(track.data);
        }
        playable = byId;
        call.resolve(new JSObject().put("tracks", tracks).put("sources", sources).put("permission", allowed).put("partial", partial));
    }

    private boolean scanAudioIndex(Map<String, Track> found, Set<Uri> mediaUris) {
        Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        String[] columns = { "_id", "_display_name", "_data", "_size", "mime_type", "title",
            "artist", "album", "album_artist", "duration", "track", "is_music", "year" };
        try (Cursor cursor = resolver.query(collection, columns, null, null, null)) {
            while (cursor != null && cursor.moveToNext()) {
                String name = cursor.getString(1);
                String path = cursor.getString(2);
                String mime = cursor.getString(4);
                if (!isAudio(name, mime) || cursor.getLong(3) <= 0) continue;
                if (cursor.getInt(11) != 1 && !isCommonPath(path)) continue;
                Uri uri = ContentUris.withAppendedId(collection, cursor.getLong(0));
                String key = pathKey(path, uri);
                Track track = new Track(key, uri, name, mime, cursor.getLong(3));
                int number = cursor.getInt(10);
                track.data.put("title", cursor.getString(5)).put("artist", cursor.getString(6))
                    .put("album", cursor.getString(7)).put("albumArtist", cursor.getString(8))
                    .put("durationMs", cursor.getLong(9)).put("track", number % 1000).put("disc", number / 1000)
                    .put("year", cursor.getInt(12));
                found.putIfAbsent(key, track);
                mediaUris.add(uri);
            }
            return true;
        } catch (RuntimeException exception) {
            return false;
        }
    }

    private void scanDownloadsIndex(Map<String, Track> found) {
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        String[] columns = { "_id", "_display_name", "_data", "_size", "mime_type" };
        try (Cursor cursor = resolver.query(collection, columns, "is_pending = 0", null, null)) {
            while (cursor != null && cursor.moveToNext()) {
                String name = cursor.getString(1);
                String mime = cursor.getString(4);
                long length = cursor.getLong(3);
                if (!isAudio(name, mime) || length <= 0) continue;
                Uri uri = ContentUris.withAppendedId(collection, cursor.getLong(0));
                addTaggedTrack(pathKey(cursor.getString(2), uri), uri, name, mime, length, found);
            }
        } catch (RuntimeException ignored) { }
    }

    private void scanCompletedDownloads(Map<String, Track> found) {
        DownloadManager manager = getContext().getSystemService(DownloadManager.class);
        if (manager == null) return;
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterByStatus(DownloadManager.STATUS_SUCCESSFUL))) {
            while (cursor != null && cursor.moveToNext()) {
                String localUri = cursor.getString(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
                if (localUri == null) continue;
                Uri fileUri = Uri.parse(localUri);
                String path = fileUri.getPath();
                if (!"file".equals(fileUri.getScheme()) || path == null) continue;
                String mime = cursor.getString(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_MEDIA_TYPE));
                String name = new File(path).getName();
                if (!isAudio(name, mime)) continue;
                Uri uri = manager.getUriForDownloadedFile(cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_ID)));
                if (uri == null) continue;
                long length = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                addTaggedTrack(pathKey(path, uri), uri, name, mime, length, found);
            }
        } catch (RuntimeException ignored) { }
    }

    private static boolean isCommonPath(String path) {
        if (path == null) return false;
        String lower = path.toLowerCase(Locale.ROOT);
        for (String folder : COMMON_FOLDERS) {
            if (lower.contains("/" + folder.toLowerCase(Locale.ROOT) + "/")) return true;
        }
        return false;
    }

    private void scanCommonFolders(Map<String, Track> found) {
        File base = Environment.getExternalStorageDirectory();
        for (String folder : COMMON_FOLDERS) {
            File root = new File(base, folder);
            ArrayDeque<File> pending = new ArrayDeque<>();
            pending.add(root);
            Set<String> directories = new HashSet<>();
            while (!pending.isEmpty()) {
                File directory = pending.removeFirst();
                if (!directories.add(directory.getAbsolutePath())) continue;
                File[] files = directory.listFiles();
                if (files == null) continue;
                for (File file : files) {
                    if (file.isHidden()) continue;
                    try {
                        // Keep the automatic search inside the public folders.
                        if (!file.getCanonicalFile().equals(file.getAbsoluteFile())) continue;
                    } catch (IOException exception) {
                        continue;
                    }
                    if (file.isDirectory()) pending.add(file);
                    else if (file.isFile() && isAudio(file.getName(), null) && file.length() > 0) {
                        addTaggedTrack(file.getAbsolutePath(), Uri.fromFile(file), file.getName(), null, file.length(), found);
                    }
                }
            }
        }
    }

    private void scanTree(Uri tree, String root, Map<String, Track> found, Set<Uri> mediaUris) {
        ArrayDeque<String> pending = new ArrayDeque<>();
        Set<String> directories = new HashSet<>();
        pending.add(root);
        String[] columns = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, OpenableColumns.DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, OpenableColumns.SIZE };
        while (!pending.isEmpty()) {
            String parent = pending.removeFirst();
            if (!directories.add(parent)) continue;
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent);
            try (Cursor cursor = resolver.query(children, columns, null, null, null)) {
                while (cursor != null && cursor.moveToNext()) {
                    String id = cursor.getString(0);
                    String mime = cursor.getString(2);
                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) pending.add(id);
                    else addDocument(DocumentsContract.buildDocumentUriUsingTree(tree, id), cursor.getString(1),
                        mime, cursor.getLong(3), found, mediaUris);
                }
            }
        }
    }

    private void addDocument(Uri uri, String name, String mime, long length, Map<String, Track> found, Set<Uri> mediaUris) {
        if (!isAudio(name, mime)) return;
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                if (mediaUris.contains(MediaStore.getMediaUri(getContext(), uri))) return;
            } catch (RuntimeException ignored) { }
        }
        String path = null;
        if ("com.android.externalstorage.documents".equals(uri.getAuthority())) {
            String id = DocumentsContract.getDocumentId(uri);
            if (id.startsWith("primary:")) path = new File(Environment.getExternalStorageDirectory(), id.substring(8)).getAbsolutePath();
        }
        addTaggedTrack(pathKey(path, uri), uri, name, mime, length, found);
    }

    private String documentName(Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            return cursor != null && cursor.moveToFirst() ? cursor.getString(0) : "";
        }
    }

    private static String pathKey(String path, Uri uri) {
        return path == null || path.isEmpty() ? uri.toString() : path;
    }

    private static boolean isAudio(String name, String mime) {
        return name != null && !name.equalsIgnoreCase("spotifly_hw_token.mp3") &&
            (mime == null || !mime.startsWith("video/")) &&
            ((mime != null && mime.startsWith("audio/")) || AUDIO_EXTENSION.matcher(name).find());
    }

    private void addTaggedTrack(String key, Uri uri, String name, String mime, long length, Map<String, Track> found) {
        if (found.containsKey(key)) return;
        Track track = new Track(key, uri, name, mime, length);
        MediaMetadataRetriever metadata = new MediaMetadataRetriever();
        try {
            metadata.setDataSource(getContext(), uri);
            String duration = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            track.data.put("durationMs", duration)
                .put("title", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE))
                .put("artist", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST))
                .put("album", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM))
                .put("albumArtist", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST))
                .put("track", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER))
                .put("disc", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER))
                .put("year", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
            found.put(key, track);
        } catch (RuntimeException ignored) {
            // A provider or format can be playable in the WebView without Android tag support.
            try (AssetFileDescriptor descriptor = resolver.openAssetFileDescriptor(uri, "r")) {
                if (descriptor != null && descriptor.getLength() != 0) found.put(key, track);
            } catch (IOException | RuntimeException inaccessible) { }
        } finally {
            try { metadata.release(); } catch (Exception ignored) { }
        }
    }

    @PluginMethod
    public void source(PluginCall call) {
        String id = call.getString("id", "");
        if (!playable.containsKey(id)) {
            call.reject("This file is no longer available.");
            return;
        }
        call.resolve(new JSObject().put("path", STREAM_PREFIX + id));
    }

    private WebResourceResponse artwork(String id) {
        byte[] picture = embeddedArtwork(id);
        if (picture != null && picture.length > 0 && picture.length <= 4 * 1024 * 1024) {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(picture, 0, picture.length, options);
            if (options.outMimeType != null && options.outMimeType.startsWith("image/")) {
                return response(options.outMimeType, 200, "OK",
                    Collections.singletonMap("Cache-Control", "private, max-age=60"), new ByteArrayInputStream(picture));
            }
        }
        try {
            InputStream placeholder = getContext().getAssets().open("public/assets/icon.svg");
            return response("image/svg+xml", 200, "OK",
                Collections.singletonMap("Cache-Control", "private, max-age=60"), placeholder);
        } catch (IOException unavailable) {
            return response("text/plain", 404, "Not Found", Collections.singletonMap("Cache-Control", "no-store"), null);
        }
    }

    private WebResourceResponse stream(WebResourceRequest request, String id) {
        boolean head = "HEAD".equals(request.getMethod());
        if (!head && !"GET".equals(request.getMethod())) return response("text/plain", 405, "Method Not Allowed", new HashMap<>(), null);
        Track track = playable.get(id);
        if (track == null) return response("text/plain", 404, "Not Found", new HashMap<>(), null);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        InputStream input = null;
        AssetFileDescriptor descriptor = null;
        try {
            descriptor = resolver.openAssetFileDescriptor(track.uri, "r");
            if (descriptor == null) throw new IOException("No asset descriptor");
            long length = descriptor.getLength();
            if (length < 0) length = track.length;
            long start = 0;
            long end = length - 1;
            int status = 200;
            if (length > 0) {
                headers.put("Accept-Ranges", "bytes");
                String range = request.getRequestHeaders().entrySet().stream()
                    .filter(entry -> "range".equalsIgnoreCase(entry.getKey())).map(Map.Entry::getValue).findFirst().orElse("");
                Matcher matcher = RANGE.matcher(range);
                if (matcher.matches() && !(matcher.group(1).isEmpty() && matcher.group(2).isEmpty())) {
                    if (matcher.group(1).isEmpty()) start = Math.max(0, length - Long.parseLong(matcher.group(2)));
                    else {
                        start = Long.parseLong(matcher.group(1));
                        if (!matcher.group(2).isEmpty()) end = Math.min(end, Long.parseLong(matcher.group(2)));
                    }
                    if (start > end || start >= length) {
                        descriptor.close();
                        headers.put("Content-Range", "bytes */" + length);
                        return response(track.mime, 416, "Range Not Satisfiable", headers, null);
                    }
                    status = 206;
                    headers.put("Content-Range", "bytes " + start + "-" + end + "/" + length);
                }
                headers.put("Content-Length", Long.toString(end - start + 1));
            }
            if (head) descriptor.close();
            else {
                input = descriptor.createInputStream();
                for (long remaining = start; remaining > 0;) {
                    long skipped = input.skip(remaining);
                    if (skipped > 0) remaining -= skipped;
                    else if (input.read() < 0) throw new IOException("Range beyond end of audio");
                    else remaining--;
                }
                if (length > 0) input = new LimitedStream(input, end - start + 1);
            }
            return response(track.mime, status, status == 206 ? "Partial Content" : "OK", headers, input);
        } catch (IOException | RuntimeException exception) {
            try {
                if (input != null) input.close();
                else if (descriptor != null) descriptor.close();
            } catch (IOException ignored) { }
            return response("text/plain", 404, "Not Found", new HashMap<>(), null);
        }
    }

    private static WebResourceResponse response(String mime, int status, String reason, Map<String, String> headers, InputStream input) {
        InputStream body = input != null ? input : new java.io.ByteArrayInputStream(new byte[0]);
        return new WebResourceResponse(mime, null, status, reason, headers, body);
    }

    private static class Track {
        final String id;
        final Uri uri;
        final String mime;
        final long length;
        final JSObject data;

        Track(String key, Uri uri, String name, String mime, long length) {
            id = UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8)).toString();
            this.uri = uri;
            this.length = length;
            String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
            this.mime = mime != null && mime.startsWith("audio/") ? mime : (guessed != null ? guessed : "application/octet-stream");
            data = new JSObject().put("id", id).put("name", name).put("cover", ARTWORK_PREFIX + id);
        }
    }

    private static class LimitedStream extends FilterInputStream {
        private long remaining;

        LimitedStream(InputStream source, long length) {
            super(source);
            remaining = length;
        }

        @Override
        public int read() throws IOException {
            if (remaining == 0) return -1;
            int byteValue = in.read();
            if (byteValue >= 0) remaining--;
            return byteValue;
        }

        @Override
        public int read(byte[] bytes, int offset, int length) throws IOException {
            if (length == 0) return 0;
            if (remaining == 0) return -1;
            int count = in.read(bytes, offset, (int) Math.min(remaining, length));
            if (count > 0) remaining -= count;
            return count;
        }

        @Override
        public long skip(long length) throws IOException {
            long count = in.skip(Math.min(remaining, length));
            remaining -= count;
            return count;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(remaining, in.available());
        }
    }
}
