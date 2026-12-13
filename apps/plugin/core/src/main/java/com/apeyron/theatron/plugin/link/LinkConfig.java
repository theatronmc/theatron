package com.apeyron.theatron.plugin.link;

import org.bukkit.configuration.file.FileConfiguration;

/**
 * What the operator configured.
 *
 * <p><b>Nobody should ever have to open this file.</b> Current plugins create a local
 * Installation Identity through {@code /theatron link <link-token>}.
 *
 * <p>So: nothing here should grow a field a human is expected to fill in. Every setting an
 * operator must edit before Theatron works is a place they quit, and "it's just one line in
 * the config" is how a zero-config install dies by a thousand cuts.
 */
public record LinkConfig(String engineUrl) {

    public static LinkConfig from(FileConfiguration file) {
        String url = file.getString("engine-url", "https://engine.theatronmc.com");
        return new LinkConfig(stripTrailingSlashes(url == null ? "" : url.trim()));
    }

    public boolean isConfigured() {
        return !engineUrl.isBlank();
    }

    /**
     * A trailing slash in the configured URL would produce {@code …//gateway}, which some
     * proxies route and others 404 — a failure that looks like a network problem and is a
     * typo. Cheaper to normalise than to support.
     */
    private static String stripTrailingSlashes(String url) {
        int end = url.length();
        while (end > 0 && url.charAt(end - 1) == '/') end--;
        return url.substring(0, end);
    }
}
