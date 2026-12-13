package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

/** No geometry copy or second region store: the feature's active provider remains authoritative. */
final class RegionReadRuntime implements RegionReadContract, AutoCloseable {
    private final Function<String, String> regionKeyForResource;
    private final Function<RegionProvider.Position, List<String>> containing;
    private final Function<UUID, String> loadedWorldName;
    private final BooleanSupplier serverThread;
    private volatile boolean closed;

    RegionReadRuntime(Function<String, String> regionKeyForResource, Function<RegionProvider.Position, List<String>> containing,
                      Function<UUID, String> loadedWorldName, BooleanSupplier serverThread) {
        this.regionKeyForResource = Objects.requireNonNull(regionKeyForResource);
        this.containing = Objects.requireNonNull(containing);
        this.loadedWorldName = Objects.requireNonNull(loadedWorldName);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public boolean contains(RuntimeResourceReference region, BlockPosition position) {
        if (closed || !serverThread.getAsBoolean())
            throw new IllegalStateException("Region reads require an active module on the server thread");
        Objects.requireNonNull(region, "region");
        Objects.requireNonNull(position, "position");
        if (!REGION_KIND.equals(region.kind())) throw new IllegalArgumentException("Unsupported Region reference kind");
        String authoredKey = regionKeyForResource.apply(region.key());
        if (authoredKey == null) throw new IllegalArgumentException("Unavailable Region resource: " + region.key());
        String world = loadedWorldName.apply(position.worldId());
        if (world == null) throw new IllegalStateException("Block position world is unavailable");
        return containing.apply(new RegionProvider.Position(world, position.x(), position.y(), position.z())).contains(authoredKey);
    }

    @Override public void close() { closed = true; }
}
