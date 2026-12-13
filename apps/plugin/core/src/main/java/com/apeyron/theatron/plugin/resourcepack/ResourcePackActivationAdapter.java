package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule;
import com.apeyron.theatron.plugin.runtime.RuntimeActivationAdapter;
import com.apeyron.theatron.plugin.runtime.RuntimePresentation;
import com.apeyron.theatron.plugin.runtime.RuntimeSnapshot;

import java.util.Collection;
import java.util.Optional;
import java.util.function.Supplier;

/** Publishes the verified pack projection in the same visibility barrier as gameplay state. */
public final class ResourcePackActivationAdapter implements RuntimeActivationAdapter {

    private static final String ID = "kernel:resource-pack";

    private final ResourcePackDispatcher dispatcher;
    private final Supplier<Collection<ResourcePackDispatcher.PlayerPort>> onlinePlayers;

    public ResourcePackActivationAdapter(
        ResourcePackDispatcher dispatcher,
        Supplier<Collection<ResourcePackDispatcher.PlayerPort>> onlinePlayers
    ) {
        this.dispatcher = dispatcher;
        this.onlinePlayers = onlinePlayers;
    }

    @Override
    public String id() {
        return ID;
    }

    @Override
    public PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) {
        RuntimeMaterializationContext context = snapshot.materializationContext();
        Optional<RuntimePresentation> next = context.isLocal()
            ? Optional.empty()
            : Optional.of(RuntimePresentation.from(context));
        Optional<RuntimePresentation> previous = dispatcher.activePresentation();
        return new PreparedRuntimeModule() {
            private Optional<RuntimePresentation> refreshFrom = previous;

            @Override public String id() { return ID; }
            @Override public void apply() {}
            @Override public void publish() {
                refreshFrom = previous;
                dispatcher.publish(next);
            }
            @Override public void afterPublish() {
                dispatcher.deliverToOnlinePlayers(refreshFrom, onlinePlayers.get());
            }
            @Override public void compensate(RuntimeSnapshot ignored) {
                refreshFrom = next;
                dispatcher.publish(previous);
            }
        };
    }
}
