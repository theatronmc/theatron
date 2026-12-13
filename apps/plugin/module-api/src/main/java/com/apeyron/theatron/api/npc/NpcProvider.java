package com.apeyron.theatron.api.npc;

import com.apeyron.theatron.api.Capability;
import com.google.gson.JsonElement;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Provider-neutral, typed NPC v2 port owned by the module API (ADR-0058). */
public interface NpcProvider {
    Capability<NpcProvider> CAPABILITY = new Capability<>("npc", NpcProvider.class);

    ApplyResult replace(Deployment deployment);
    /**
     * Replace one independently-owned NPC slice while preserving slices supplied by other modules.
     * The protected deployment uses owner {@code deployment}; region populations use
     * {@code regions}. Providers that cannot compose slices may keep the legacy whole-set behavior.
     */
    default ApplyResult replaceOwned(String owner, Deployment deployment) {
        return replace(deployment);
    }
    /** True when provider-side asynchronous materialization for this owned slice has settled. */
    default boolean ownedDeploymentReady(String owner) { return true; }
    /** Read-only diagnostic view used by exact-target release probes. */
    default Optional<Deployment> ownedDeployment(String owner) { return Optional.empty(); }
    String describe();
    default List<LivePosition> livePositions() { return List.of(); }

    record LivePosition(
        String key, String name, String world, int x, int y, int z, float yaw, String skin,
        double health, double maxHealth, int armor, String chestplate
    ) {}

    record PropertyValue(String type, JsonElement value) {}
    record Definition(
        int schemaVersion, String id, String name, String entityType, String lifecycleMode,
        Long ttlSeconds, boolean respawnEnabled, long respawnDelaySeconds,
        Map<String, PropertyValue> properties, List<JsonElement> traits,
        Map<String, JsonElement> extensions
    ) {}
    /** Nullable Y asks the provider to resolve safe ground at X/Z. */
    record Position(double x, Double y, double z, float yaw, float pitch) {}
    record Placement(
        String key, String definitionKey, String worldKey, Position position,
        Map<String, PropertyValue> overrides
    ) {}
    record Deployment(List<Definition> definitions, List<Placement> placements) {}
    record ApplyResult(int created, int updated, int removed, List<String> warnings) {}
}
