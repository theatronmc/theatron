package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import java.io.IOException;
import java.io.InputStream;
import java.util.Properties;

/**
 * The exact lane this Gesture jar was built for, generated from {@code targets.json} into
 * {@code theatron-target.properties}. Adapter code reads it instead of naming a Minecraft version
 * or a PacketEvents protocol constant, so one source family serves every lane it is built for
 * (ADR-0134).
 */
final class TargetIdentity {
    private TargetIdentity() {}

    private static final Properties VALUES = load();

    static String target() { return required("target"); }

    static String minecraftVersion() { return required("minecraftVersion"); }

    /** The client protocol this lane speaks; PacketEvents resolves the same constant for 1.21.7 and 1.21.8. */
    static ClientVersion protocol() {
        int protocol = Integer.parseInt(required("protocol"));
        ClientVersion version = ClientVersion.getById(protocol);
        if (version == null || version == ClientVersion.UNKNOWN) {
            throw new IllegalStateException("PacketEvents knows no client protocol " + protocol + " for " + target());
        }
        return version;
    }

    static void assertRuntimeMinecraftVersion(String runtimeMinecraftVersion) {
        if (!minecraftVersion().equals(runtimeMinecraftVersion)) {
            throw new IllegalStateException("Gesture exact target mismatch: " + target() + " requires Minecraft "
                + minecraftVersion() + ", but this server is " + runtimeMinecraftVersion);
        }
    }

    private static String required(String key) {
        String value = VALUES.getProperty(key);
        if (value == null || value.isBlank() || value.startsWith("${")) {
            throw new IllegalStateException("Missing generated Gesture target identity " + key);
        }
        return value;
    }

    private static Properties load() {
        Properties properties = new Properties();
        try (InputStream input = TargetIdentity.class.getResourceAsStream("/theatron-target.properties")) {
            if (input == null) throw new IllegalStateException("Missing theatron-target.properties");
            properties.load(input);
            return properties;
        } catch (IOException error) {
            throw new IllegalStateException("Cannot read the generated Gesture target identity", error);
        }
    }
}
