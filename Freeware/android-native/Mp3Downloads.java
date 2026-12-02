package com.mrdeep.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

final class Mp3Downloads {
    private static final String MP3_MIME = "audio/mpeg";
    private static final int MAX_CHUNK_BASE64 = 256 * 1024;
    private final Map<String, Pending> pending = new HashMap<>();

    private static final class Pending {
        final File temp;
        final String name;

        Pending(File temp, String name) {
            this.temp = temp;
            this.name = name;
        }
    }

    synchronized String begin(Context context, String filename) throws IOException {
        String name = filename.replaceAll("[/\\\\:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (name.length() <= 4 || !name.toLowerCase(Locale.ROOT).endsWith(".mp3")) {
            throw new IOException("Invalid MP3 filename.");
        }
        String id = UUID.randomUUID().toString();
        File temp = File.createTempFile("spotifly-mp3-", ".part", context.getCacheDir());
        pending.put(id, new Pending(temp, name));
        return id;
    }

    synchronized void append(String id, String chunk) throws IOException {
        Pending download = pending.get(id);
        if (download == null || chunk.isEmpty() || chunk.length() > MAX_CHUNK_BASE64) {
            throw new IOException("Invalid download chunk.");
        }
        byte[] bytes = Base64.decode(chunk, Base64.NO_WRAP);
        try (FileOutputStream output = new FileOutputStream(download.temp, true)) {
            output.write(bytes);
        }
    }

    synchronized void finish(Context context, String id) throws IOException {
        Pending download = pending.remove(id);
        if (download == null) throw new IOException("The download is unavailable.");
        try {
            if (!hasMp3Header(download.temp)) throw new IOException("The file contains no MP3 audio.");
            if (Build.VERSION.SDK_INT >= 29) publishDownload(context.getContentResolver(), download);
            else publishLegacyDownload(context, download);
        } finally {
            download.temp.delete();
        }
    }

    synchronized void cancel(String id) {
        Pending download = pending.remove(id);
        if (download != null) download.temp.delete();
    }

    synchronized void close() {
        for (Pending download : pending.values()) download.temp.delete();
        pending.clear();
    }

    private static boolean hasMp3Header(File file) throws IOException {
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            if (input.length() < 4) return false;
            int prefix = input.readInt();
            if ((prefix >>> 8) == 0x494433) {
                if (input.length() < 14) return false;
                int flags = input.readUnsignedShort();
                int size = input.readInt();
                int length = ((size >>> 3) & 0x0fe00000) | ((size >>> 2) & 0x001fc000) |
                    ((size >>> 1) & 0x00003f80) | (size & 0x7f);
                long frame = 10L + length;
                if ((prefix & 0xff) == 4 && (flags & 16) != 0) frame += 10;
                if (input.length() < frame + 4) return false;
                input.seek(frame);
                prefix = input.readInt();
            }
            int layout = (prefix >>> 16) & 0xff;
            int rate = (prefix >>> 8) & 0xff;
            return (prefix >>> 24) == 255 && (layout & 0xe6) == 0xe2 &&
                (layout & 0x18) != 0x08 && (rate & 0xf0) != 0 &&
                (rate & 0xf0) != 0xf0 && (rate & 0x0c) != 0x0c;
        }
    }

    private static void publishDownload(ContentResolver resolver, Pending download) throws IOException {
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, download.name);
        values.put(MediaStore.Downloads.MIME_TYPE, MP3_MIME);
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri entry = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (entry == null) throw new IOException("Could not create the MP3 in Downloads.");
        boolean published = false;
        try {
            try (OutputStream output = resolver.openOutputStream(entry, "w")) {
                if (output == null) throw new IOException("Could not open the MP3.");
                copy(download.temp, output);
            }
            ContentValues complete = new ContentValues();
            complete.put(MediaStore.Downloads.IS_PENDING, 0);
            published = resolver.update(entry, complete, null, null) == 1;
            if (!published) throw new IOException("Could not publish the MP3 in Downloads.");
        } finally {
            if (!published) resolver.delete(entry, null, null);
        }
    }

    private static void publishLegacyDownload(Context context, Pending download) throws IOException {
        File directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("The Downloads folder is unavailable.");
        File target = new File(directory, download.name);
        String stem = download.name.substring(0, download.name.length() - 4);
        for (int index = 1; !target.createNewFile(); index++) {
            target = new File(directory, stem + " (" + index + ").mp3");
        }
        boolean saved = false;
        try {
            try (FileOutputStream output = new FileOutputStream(target)) {
                copy(download.temp, output);
            }
            saved = true;
        } finally {
            if (!saved) target.delete();
        }
        MediaScannerConnection.scanFile(context, new String[] { target.getAbsolutePath() }, new String[] { MP3_MIME }, null);
    }

    private static void copy(File file, OutputStream output) throws IOException {
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[32768];
            int length;
            while ((length = input.read(buffer)) != -1) output.write(buffer, 0, length);
        }
    }
}
