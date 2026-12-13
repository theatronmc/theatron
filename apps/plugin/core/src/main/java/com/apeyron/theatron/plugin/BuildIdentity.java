package com.apeyron.theatron.plugin;

import java.io.IOException;
import java.io.InputStream;
import java.util.Properties;

/** Build-time identity generated from the selected exact Paper target. */
public final class BuildIdentity {
    private BuildIdentity() {}

    private static final Properties VALUES = load();

    public static String target() {
        return required("target");
    }

    public static int javaRelease() { return Integer.parseInt(required("javaRelease")); }

    public static String minecraftVersion() {
        return required("minecraftVersion");
    }

    public static void assertRuntimeMinecraftVersion(String runtimeMinecraftVersion) {
        if (!minecraftVersion().equals(runtimeMinecraftVersion)) {
            throw new IllegalStateException("Theatron target " + target() + " requires Minecraft "
                + minecraftVersion() + ", but this server is " + runtimeMinecraftVersion);
        }
    }

    private static String required(String key) {
        String value = VALUES.getProperty(key);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Missing generated build identity " + key);
        }
        return value;
    }

    private static Properties load() {
        Properties properties = new Properties();
        try (InputStream input = BuildIdentity.class.getResourceAsStream("/theatron-build.properties")) {
            if (input == null) throw new IllegalStateException("Missing theatron-build.properties");
            properties.load(input);
            return properties;
        } catch (IOException error) {
            throw new IllegalStateException("Cannot read the generated Theatron build identity", error);
        }
    }
}
