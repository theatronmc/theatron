package com.apeyron.theatron.plugin.resourcepack;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.plugin.runtime.RuntimePresentation;

import java.util.Collection;
import java.util.Optional;
import java.util.UUID;

/** Keeps the active verified pack in memory and sends it without contacting the Engine. */
public final class ResourcePackDispatcher {

    private final String exactTarget;
    private Optional<RuntimePresentation> active = Optional.empty();

    public ResourcePackDispatcher(String exactTarget) {
        this.exactTarget = exactTarget;
    }

    public synchronized Optional<RuntimePresentation> activePresentation() {
        return active;
    }

    public synchronized void publish(Optional<RuntimePresentation> next) {
        next.ifPresent(value -> {
            if (!exactTarget.equals(value.exactTarget())) {
                throw new IllegalArgumentException("resource-pack projection targets another plugin build");
            }
        });
        active = next;
    }

    public boolean dispatch(PlayerPort player) {
        return RuntimePublicationGate.read(() -> {
            synchronized (this) {
                return dispatchLocked(player);
            }
        });
    }

    public synchronized void deliverToOnlinePlayers(
        Optional<RuntimePresentation> previous,
        Collection<PlayerPort> players
    ) {
        Optional<RuntimeResourcePackManifest> oldPack = previous.flatMap(RuntimePresentation::resourcePack);
        Optional<RuntimeResourcePackManifest> newPack = active.flatMap(RuntimePresentation::resourcePack);
        if (oldPack.map(RuntimeResourcePackManifest::uuid)
            .equals(newPack.map(RuntimeResourcePackManifest::uuid))) return;
        for (PlayerPort player : players) {
            try {
                if (oldPack.isPresent()
                    && newPack.map(pack -> !pack.uuid().equals(oldPack.get().uuid())).orElse(true)) {
                    player.remove(oldPack.get().uuid());
                }
                dispatchLocked(player);
            } catch (RuntimeException ignored) {
                // A player can disconnect during activation; every other online player still gets the pack.
            }
        }
    }

    private boolean dispatchLocked(PlayerPort player) {
        Optional<RuntimeResourcePackManifest> pack = active.flatMap(RuntimePresentation::resourcePack);
        if (pack.isEmpty() || !player.connected()) return false;
        player.request(pack.get());
        return true;
    }

    public synchronized Optional<ClientResult> clientResult(UUID packId, ClientStatus status) {
        boolean activePack = active.flatMap(RuntimePresentation::resourcePack)
            .map(RuntimeResourcePackManifest::uuid)
            .filter(packId::equals)
            .isPresent();
        if (!activePack) return Optional.empty();
        return switch (status) {
            case SUCCESSFULLY_LOADED -> Optional.of(ClientResult.LOADED);
            case DECLINED -> Optional.of(ClientResult.DECLINED);
            case FAILED_DOWNLOAD, INVALID_URL, FAILED_RELOAD, DISCARDED -> Optional.of(ClientResult.FAILED);
            case ACCEPTED, DOWNLOADED -> Optional.empty();
        };
    }

    public synchronized Diagnostics diagnostics() {
        return new Diagnostics(
            active.map(RuntimePresentation::acquiredDeploymentId),
            active.flatMap(RuntimePresentation::resourcePack).map(RuntimeResourcePackManifest::uuid));
    }

    public enum ClientStatus {
        ACCEPTED,
        DOWNLOADED,
        SUCCESSFULLY_LOADED,
        DECLINED,
        FAILED_DOWNLOAD,
        INVALID_URL,
        FAILED_RELOAD,
        DISCARDED
    }

    public enum ClientResult { LOADED, DECLINED, FAILED }

    public interface PlayerPort {
        boolean connected();
        void request(RuntimeResourcePackManifest manifest);
        void remove(UUID packId);
    }

    public record Diagnostics(Optional<String> activeDeploymentId, Optional<UUID> activePackId) {}
}
