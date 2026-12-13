package com.apeyron.theatron.plugin.extensions;

import com.apeyron.theatron.extensions.host.ProviderLookup;
import com.apeyron.theatron.extensions.host.ProviderPlugin;
import io.papermc.paper.plugin.provider.classloader.ConfiguredPluginClassLoader;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.PluginManager;

/** Finds provider plugins on the server, exposing each one's own classes and libraries but not its class loader group. */
final class PaperProviderLookup implements ProviderLookup {
    private final PluginManager plugins;

    PaperProviderLookup(PluginManager plugins) { this.plugins = plugins; }

    @Override public ProviderPlugin find(String name) {
        Plugin found = plugins.getPlugin(name);
        if (found == null) return null;
        return new ProviderPlugin(found.getPluginMeta().getVersion(), found.isEnabled(), isolated(found));
    }

    private static ClassLoader isolated(Plugin provider) {
        ClassLoader loader = provider.getClass().getClassLoader();
        if (!(loader instanceof ConfiguredPluginClassLoader configured)) return loader;
        return new ClassLoader(null) {
            @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
                return configured.loadClass(name, false, false, true);
            }
        };
    }
}
