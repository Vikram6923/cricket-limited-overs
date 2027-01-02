package app.limitedovers.cricket;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The site in the app's assets: its address, its files and what they are. Plain Java: tests/test_android.py runs it. */
final class Site {
    /**
     * Google keeps this name free for files inside an app. What a person has saved belongs to it (the browser's storage is
     * kept by address), so it must never change.
     */
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/";

    /** The oldest Chrome the pages work in: color-mix() in their styles. */
    static final int CHROME = 111;

    private static final Map<String, String> TYPES = Map.ofEntries(
            Map.entry("html", "text/html"), Map.entry("css", "text/css"), Map.entry("js", "text/javascript"),
            Map.entry("json", "application/json"), Map.entry("wasm", "application/wasm"),
            Map.entry("webmanifest", "application/manifest+json"),
            Map.entry("png", "image/png"), Map.entry("jpg", "image/jpeg"), Map.entry("svg", "image/svg+xml"),
            Map.entry("ktx2", "image/ktx2"), Map.entry("webp", "image/webp"),
            Map.entry("mp3", "audio/mpeg"), Map.entry("wav", "audio/wav"));

    private Site() {}

    /** The asset of a path of the site; null: there cannot be one. */
    static String asset(String path) {
        if (path == null || !path.startsWith("/") || path.contains("..")) return null;
        return path.equals("/") ? "index.html" : path.substring(1);
    }

    static String type(String asset) {
        String t = TYPES.get(asset.substring(asset.lastIndexOf('.') + 1));
        return t == null ? "application/octet-stream" : t;
    }

    static boolean isText(String type) {
        return type.startsWith("text/") || type.equals("application/json");
    }

    /** The Chrome version in a WebView's user agent; 0: not said. */
    static int chrome(String agent) {
        Matcher m = Pattern.compile("Chrome/(\\d{1,6})").matcher(agent == null ? "" : agent);
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }
}
