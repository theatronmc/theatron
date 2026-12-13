package com.apeyron.theatron.plugin;

import java.net.URI;
import java.util.Set;
import org.bukkit.configuration.file.FileConfiguration;

/** Explicit localhost-only escape hatch for iterating on locally built plugin distributions. */
record LocalDevelopmentMode(boolean enabled) {
    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1", "::1");

    static LocalDevelopmentMode from(FileConfiguration config) {
        if (!config.getBoolean("local-development", false)) return new LocalDevelopmentMode(false);
        String engineUrl = config.getString("engine-url", "");
        try {
            String host = URI.create(engineUrl).getHost();
            if (host != null && host.startsWith("[") && host.endsWith("]")) {
                host = host.substring(1, host.length() - 1);
            }
            if (host != null && LOOPBACK_HOSTS.contains(host.toLowerCase(java.util.Locale.ROOT))) {
                return new LocalDevelopmentMode(true);
            }
        } catch (IllegalArgumentException ignored) {
            // The fail-closed error below is deliberately the only public failure shape.
        }
        throw new IllegalStateException(
            "local-development requires a loopback engine-url (localhost, 127.0.0.1 or ::1)");
    }
}
