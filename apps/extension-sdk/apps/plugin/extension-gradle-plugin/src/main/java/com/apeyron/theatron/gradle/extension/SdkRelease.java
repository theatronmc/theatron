package com.apeyron.theatron.gradle.extension;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import org.gradle.api.GradleException;

/** The SDK release this plugin version applies, recorded when the plugin was built. */
record SdkRelease(String version, int abi, String kotlinVersion, Map<String, Target> targets) {
    static final String GROUP = "com.apeyron.theatron";

    record Target(String name, int jdk, int javaRelease, String paperApi) {}

    static SdkRelease load() {
        Properties properties = new Properties();
        try (InputStream input = SdkRelease.class.getResourceAsStream("sdk-release.properties")) {
            if (input == null) throw new IllegalStateException("sdk-release.properties is missing from the plugin jar");
            properties.load(input);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        Map<String, Target> targets = new LinkedHashMap<>();
        for (String name : properties.getProperty("targets").split(",")) {
            String prefix = "target." + name + ".";
            targets.put(name, new Target(name,
                    Integer.parseInt(properties.getProperty(prefix + "jdk")),
                    Integer.parseInt(properties.getProperty(prefix + "javaRelease")),
                    properties.getProperty(prefix + "paperApi")));
        }
        return new SdkRelease(properties.getProperty("version"), Integer.parseInt(properties.getProperty("abi")),
                properties.getProperty("kotlin"), Collections.unmodifiableMap(targets));
    }

    List<String> targetNames() {
        return List.copyOf(targets.keySet());
    }

    Target target(String name) {
        Target target = targets.get(name);
        if (target == null) throw new GradleException(unsupportedTarget(name));
        return target;
    }

    String unsupportedTarget(String name) {
        return unsupportedTarget(version, targetNames(), name);
    }

    static String unsupportedTarget(String version, List<String> supported, String name) {
        return "Target '" + name + "' is not supported by Theatron extension SDK " + version
                + "; supported targets: " + String.join(", ", supported);
    }

    String coordinate(String artifact) {
        return GROUP + ":" + artifact + ":" + version;
    }
}
