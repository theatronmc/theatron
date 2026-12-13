package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.plugin.runtime.RuntimeActivationAdapter;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.List;

/** Kernel composition boundary for target-specific pack delivery. */
public final class ResourcePackRuntimeCoordinator implements AutoCloseable {

    private final TargetResourcePackAdapter target;

    public ResourcePackRuntimeCoordinator(JavaPlugin plugin, String exactTarget) {
        target = new TargetResourcePackAdapter(plugin, new ResourcePackDispatcher(exactTarget));
    }

    public RuntimeActivationAdapter activationAdapter() {
        return target.activationAdapter();
    }

    public List<String> diagnosticLines() {
        ResourcePackDispatcher.Diagnostics diagnostics = target.diagnostics();
        return List.of("deployment " + diagnostics.activeDeploymentId().orElse("none")
            + ", pack " + diagnostics.activePackId().map(Object::toString).orElse("none"));
    }

    @Override
    public void close() {
        target.close();
    }
}
