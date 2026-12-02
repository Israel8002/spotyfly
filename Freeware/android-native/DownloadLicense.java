package com.mrdeep.app;

import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class DownloadLicense {
    // Verifies the SPF1 format used by the existing Spotifly key issuer.
    private static final String SALT = BuildConfig.DOWNLOAD_LICENSE_SALT;
    private static final Pattern FORMAT = Pattern.compile("SPF1-([A-Za-z0-9+/]+={0,2})-([A-Fa-f0-9]{16})");

    private DownloadLicense() {}

    static boolean isValid(String license, String device) {
        if (SALT.isEmpty() || license == null || device.isEmpty()) return false;
        Matcher parts = FORMAT.matcher(license.trim());
        if (!parts.matches()) return false;
        String payload = parts.group(1);
        if (!signature(payload).equalsIgnoreCase(parts.group(2))) return false;
        try {
            String[] fields = new String(Base64.decode(payload, Base64.NO_WRAP), StandardCharsets.UTF_8).split("\\|", -1);
            return fields.length == 3 && device.equalsIgnoreCase(fields[0]) && "1Y".equals(fields[1]) &&
                fields[2].matches("[0-9]+") && Long.parseLong(fields[2]) > System.currentTimeMillis();
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    private static String signature(String payload) {
        int h1 = 0x811c9dc5, h2 = 0x9e3779b9, h3 = 0x6a09e667, h4 = 0xbb67ae85;
        String input = payload + ":" + SALT;
        for (int index = 0; index < input.length(); index++) {
            int c = input.charAt(index);
            h1 = (h1 ^ c) * 0x01000193;
            h2 = (h2 ^ c) * 0x85ebca6b;
            h3 ^= c * 0xc2b2ae35;
            h4 = (h4 + c) * 0x27d4eb2f;
        }
        return String.format(Locale.ROOT, "%08X%08X", h1 ^ h3, h2 ^ h4);
    }
}
