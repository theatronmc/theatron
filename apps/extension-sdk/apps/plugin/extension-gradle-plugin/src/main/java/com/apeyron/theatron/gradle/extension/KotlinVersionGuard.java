package com.apeyron.theatron.gradle.extension;

import java.lang.reflect.Method;
import org.gradle.api.GradleException;
import org.gradle.api.Project;
import org.gradle.api.provider.Property;

/**
 * Keeps Kotlin output loadable by the host's Kotlin standard library: compiles at the host's
 * language and API version, and refuses a Kotlin Gradle plugin older than the host's Kotlin.
 * Interface default methods compile without compatibility bridges, so a released extension keeps
 * its bytes when an SDK interface gains a default method.
 * The Kotlin Gradle plugin is reached reflectively, since the build applying it chooses its version.
 */
final class KotlinVersionGuard {
    private KotlinVersionGuard() {}

    static void apply(Project project, String hostKotlin) {
        Object kotlin = project.getExtensions().getByName("kotlin");
        ClassLoader loader = kotlin.getClass().getClassLoader();
        String authorKotlin;
        try {
            Method version = loader.loadClass("org.jetbrains.kotlin.gradle.plugin.KotlinPluginWrapperKt")
                    .getMethod("getKotlinPluginVersion", Project.class);
            authorKotlin = (String) version.invoke(null, project);
        } catch (ReflectiveOperationException e) {
            throw new GradleException("Cannot read the applied Kotlin Gradle plugin version", e);
        }
        String host = majorMinor(hostKotlin);
        if (olderThan(authorKotlin, hostKotlin)) {
            throw new GradleException("Kotlin " + authorKotlin + " is older than the Kotlin " + hostKotlin
                    + " the Theatron host runs; apply Kotlin " + hostKotlin + " or newer.");
        }
        Object level;
        try {
            Class<?> kotlinVersion = loader.loadClass("org.jetbrains.kotlin.gradle.dsl.KotlinVersion");
            level = constant(kotlinVersion, "KOTLIN_" + host.replace('.', '_'));
            Object options = kotlin.getClass().getMethod("getCompilerOptions").invoke(kotlin);
            set(options, "getApiVersion", level);
            set(options, "getLanguageVersion", level);
            set(options, "getJvmDefault", constant(loader.loadClass("org.jetbrains.kotlin.gradle.dsl.JvmDefaultMode"), "NO_COMPATIBILITY"));
        } catch (IllegalArgumentException | ReflectiveOperationException e) {
            throw new GradleException("Kotlin " + authorKotlin + " cannot compile for Kotlin " + host
                    + ", the language and API version of the Theatron host's Kotlin " + hostKotlin, e);
        }
    }

    static String majorMinor(String version) {
        String[] parts = version.split("[.-]");
        if (parts.length < 2) throw new GradleException("Unrecognised Kotlin version " + version);
        return parts[0] + "." + parts[1];
    }

    static boolean olderThan(String version, String other) {
        String[] left = version.split("[-+]", 2)[0].split("\\.");
        String[] right = other.split("[-+]", 2)[0].split("\\.");
        for (int i = 0; i < Math.max(left.length, right.length); i++) {
            int a = i < left.length ? Integer.parseInt(left[i]) : 0;
            int b = i < right.length ? Integer.parseInt(right[i]) : 0;
            if (a != b) return a < b;
        }
        return version.contains("-") && !other.contains("-");
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static Object constant(Class<?> type, String name) {
        return Enum.valueOf((Class) type, name);
    }

    @SuppressWarnings("unchecked")
    private static void set(Object options, String getter, Object level) throws ReflectiveOperationException {
        ((Property<Object>) options.getClass().getMethod(getter).invoke(options)).set(level);
    }
}
