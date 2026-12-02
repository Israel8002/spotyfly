package com.mrdeep.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class GitHubReleases {
    private static final Pattern REPOSITORY = Pattern.compile(
        "(?:https://github\\.com/)?([a-z0-9-]{1,39})/([a-z0-9_.-]{1,100})(?:/releases(?:/latest)?)?/?",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern VERSION = Pattern.compile("[vV]?(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})");
    private static final Pattern APP_APK = Pattern.compile("Spotifly(?:-Freeware)?-(.+)\\.apk", Pattern.CASE_INSENSITIVE);
    private static final Pattern SHA256 = Pattern.compile("sha256:([0-9a-f]{64})", Pattern.CASE_INSENSITIVE);
    private static final List<String> DOWNLOAD_HOSTS = Arrays.asList(
        "release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com"
    );
    private static final int MAX_RELEASE_BYTES = 1024 * 1024;

    record Release(String repository, String version, String notes, String name, URL downloadUrl, long size, String digest) {}
    record Result(String status, Release release) {}

    private GitHubReleases() {}

    static String parseRepository(String input) {
        Matcher match = REPOSITORY.matcher(input.trim());
        if (!match.matches() || ".".equals(match.group(2)) || "..".equals(match.group(2))) return "";
        return match.group(1) + "/" + match.group(2);
    }

    static Result latest(String repository, String installedVersion) throws IOException, JSONException {
        String metadata = "https://api.github.com/repos/" + repository + "/releases/latest";
        HttpURLConnection connection = connection(URI.create(metadata).toURL(), 12000);
        try {
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            int status = connection.getResponseCode();
            if (status == 404) return new Result("not-published", null);
            if (status == 403 || status == 429) throw new IOException("GitHub temporarily rate-limited the request.");
            if (status != 200) throw new IOException("GitHub returned HTTP " + status + ".");
            try (InputStream input = connection.getInputStream()) {
                return select(repository, installedVersion, new JSONObject(readMetadata(input)));
            }
        } finally {
            connection.disconnect();
        }
    }

    static Result select(String repository, String installedVersion, JSONObject data) throws IOException {
        if (data.optBoolean("draft") || data.optBoolean("prerelease")) return new Result("up-to-date", null);
        String tag = data.optString("tag_name");
        int[] tagged = versionParts(tag);
        int[] installed = versionParts(installedVersion);
        if (tag.isEmpty() || installed == null) return new Result("invalid-version", null);
        if (tagged != null && compareVersions(tagged, installed) <= 0) return new Result("up-to-date", null);

        String notes = data.isNull("body") ? "" : data.optString("body", "");
        if (notes.length() > 6000) notes = notes.substring(0, 6000);
        JSONArray assets = data.optJSONArray("assets");
        List<Release> candidates = new ArrayList<>();
        Release preferred = null;
        int[] newest = null;
        for (int index = 0; assets != null && index < assets.length(); index++) {
            JSONObject asset = assets.optJSONObject(index);
            if (asset == null || !"uploaded".equals(asset.optString("state", "uploaded"))) continue;
            String name = asset.optString("name");
            long size = asset.optLong("size", 0);
            if (!name.toLowerCase(Locale.ROOT).endsWith(".apk") || name.contains("/") || name.contains("\\") || size <= 0) continue;
            Matcher filename = APP_APK.matcher(name);
            int[] named = filename.matches() ? versionParts(filename.group(1)) : null;
            int[] published = tagged == null ? named : tagged;
            if (published == null || (named != null && !Arrays.equals(named, published))) continue;
            URI download = parseDownloadUrl(asset.optString("browser_download_url"));
            String prefix = "/" + repository + "/releases/download/";
            if (download == null || !"github.com".equalsIgnoreCase(download.getHost()) || download.getQuery() != null ||
                !download.getPath().regionMatches(true, 0, prefix, 0, prefix.length()) ||
                !download.getPath().substring(prefix.length()).equals(tag + "/" + name)) continue;
            String digest = asset.isNull("digest") ? "" : asset.optString("digest", "");
            Matcher digestMatch = SHA256.matcher(digest);
            if (!digest.isEmpty() && !digestMatch.matches()) continue;
            int direction = newest == null ? 1 : compareVersions(published, newest);
            if (direction < 0) continue;
            if (direction > 0) {
                newest = published;
                preferred = null;
                candidates.clear();
            }
            String version = published[0] + "." + published[1] + "." + published[2];
            Release candidate = new Release(repository, version, notes, name, download.toURL(), size,
                digest.isEmpty() ? "" : digestMatch.group(1).toLowerCase(Locale.ROOT));
            candidates.add(candidate);
            if (name.equalsIgnoreCase("Spotifly-v" + version + ".apk")) preferred = candidate;
        }
        if (newest != null && compareVersions(newest, installed) <= 0) return new Result("up-to-date", null);
        if (preferred != null) return new Result("available", preferred);
        if (candidates.size() == 1) return new Result("available", candidates.get(0));
        return new Result(candidates.isEmpty() ? "no-apk" : "ambiguous-apk", null);
    }

    static int[] versionParts(String value) {
        Matcher match = VERSION.matcher(value);
        if (!match.matches()) return null;
        return new int[] { Integer.parseInt(match.group(1)), Integer.parseInt(match.group(2)), Integer.parseInt(match.group(3)) };
    }

    private static int compareVersions(int[] left, int[] right) {
        for (int index = 0; index < left.length; index++) {
            int comparison = Integer.compare(left[index], right[index]);
            if (comparison != 0) return comparison;
        }
        return 0;
    }

    static boolean safeRedirect(URL address, URL initial) {
        URI uri = parseDownloadUrl(address.toExternalForm());
        if (uri == null) return false;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (DOWNLOAD_HOSTS.contains(host)) return true;
        return "github.com".equals(host) && uri.getQuery() == null && address.getPath().equals(initial.getPath());
    }

    private static URI parseDownloadUrl(String value) {
        try {
            URI uri = URI.create(value);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                uri.getUserInfo() != null || uri.getFragment() != null ||
                (uri.getPort() != -1 && uri.getPort() != 443)) return null;
            return uri;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    static HttpURLConnection connection(URL url, int readTimeout) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(readTimeout);
        connection.setUseCaches(false);
        connection.setRequestProperty("User-Agent", "Spotifly");
        connection.setRequestProperty("Accept-Encoding", "identity");
        return connection;
    }

    private static String readMetadata(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int length;
        while ((length = input.read(buffer)) != -1) {
            if (output.size() + length > MAX_RELEASE_BYTES) throw new IOException("The GitHub response is too large.");
            output.write(buffer, 0, length);
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }
}
