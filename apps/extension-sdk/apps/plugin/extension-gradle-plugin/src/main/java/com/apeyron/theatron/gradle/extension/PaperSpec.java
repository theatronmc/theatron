package com.apeyron.theatron.gradle.extension;

import org.gradle.api.provider.ListProperty;

/** The Paper plugins an extension calls directly. */
public abstract class PaperSpec {
    /** The declared plugins, written as {@code providers} in {@code extension.json}. */
    public abstract ListProperty<ProviderDependency> getDependencies();

    /**
     * Declares a Paper plugin the extension calls, by its plugin name, such as
     * {@code dependency("LuckPerms")}. Compile against the plugin's API as {@code compileOnly}; the host
     * does not activate the extension unless the plugin is enabled.
     */
    public void dependency(String plugin) {
        getDependencies().add(new ProviderDependency(plugin, null));
    }

    /**
     * Declares a Paper plugin the extension calls, restricted to a version range:
     * {@code "<min>.."}, {@code "<min>..<<max>"} (max exclusive) or {@code "<min>..<=<max>"} (max inclusive),
     * such as {@code dependency("LuckPerms", "5.4..<6")}. Versions are dotted numeric, one to four components.
     */
    public void dependency(String plugin, String versions) {
        getDependencies().add(new ProviderDependency(plugin, versions));
    }
}
