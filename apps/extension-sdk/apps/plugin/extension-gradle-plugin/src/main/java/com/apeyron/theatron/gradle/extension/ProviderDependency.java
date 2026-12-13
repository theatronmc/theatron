package com.apeyron.theatron.gradle.extension;

import java.io.Serializable;

/**
 * A Paper plugin an extension calls.
 *
 * @param plugin the plugin name
 * @param versions the accepted version range, or {@code null} for any version
 */
public record ProviderDependency(String plugin, String versions) implements Serializable {}
