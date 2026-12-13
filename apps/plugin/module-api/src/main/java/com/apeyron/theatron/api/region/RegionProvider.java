package com.apeyron.theatron.api.region;

import com.apeyron.theatron.api.Capability;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Provider-neutral projection and observation port for authored and server-owned Regions. */
public interface RegionProvider {
    Capability<RegionProvider> CAPABILITY =
        new Capability<>("theatron:region-provider", RegionProvider.class);

    ApplyResult replace(Deployment deployment);

    /** Completes persistence for the last replacement; called off Paper's primary thread. */
    default ApplyResult awaitDurability() { return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of()); }

    /** Restores the bounded before-image for the current protected transition on the primary thread. */
    default void compensate() {}

    /** Completes persistence of the restored before-image off Paper's primary thread. */
    default ApplyResult awaitCompensationDurability() {
        return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
    }

    /** Stable authored keys for every managed Region containing this block position. */
    List<String> containing(Position position);

    /** Native provider protection at the action target. Unsupported actions have no native floor. */
    default boolean nativeAllows(UUID actorId, RegionPolicy.StateRule action, Position position) {
        return true;
    }

    /**
     * Native protection restricted to the authored Regions involved in a boundary transition.
     * External provider Regions and the global Region always remain authoritative.
     */
    default boolean nativeAllows(
        UUID actorId,
        RegionPolicy.StateRule action,
        Position position,
        Set<String> authoredRegionKeys
    ) {
        return nativeAllows(actorId, action, position);
    }

    /** One disposable, selected-world observation; the provider remains authoritative for it. */
    CatalogSnapshot catalog(String world);

    /** The selected live catalog cannot be observed safely; callers must surface unavailable, not empty. */
    final class CatalogUnavailableException extends RuntimeException {
        public CatalogUnavailableException(String message) { super(message); }
        public CatalogUnavailableException(String message, Throwable cause) { super(message, cause); }
    }

    String describe();

    enum Durability { DURABLE, PENDING, FAILED }
    enum ObservedType { POLYGON, CUBOID, GLOBAL }
    enum Ownership { MANAGED, EXTERNAL }

    record Vertex(int x, int z) {}

    record VerticalBounds(Integer minimumY, Integer maximumY) {
        public VerticalBounds {
            if ((minimumY == null) != (maximumY == null)) {
                throw new IllegalArgumentException("vertical bounds must be both present or both absent");
            }
            if (minimumY != null && minimumY > maximumY) {
                throw new IllegalArgumentException("minimum Y must not exceed maximum Y");
            }
        }

        public static VerticalBounds fullHeight() { return new VerticalBounds(null, null); }
        public boolean isFullHeight() { return minimumY == null; }
    }

    record ManagedRegion(
        String key,
        String world,
        List<Vertex> vertices,
        VerticalBounds verticalBounds,
        int priority,
        String parentKey,
        RegionPolicy policy
    ) {
        public ManagedRegion {
            if (key == null || key.isBlank()) throw new IllegalArgumentException("region key is required");
            if (world == null || world.isBlank()) throw new IllegalArgumentException("region world is required");
            vertices = List.copyOf(vertices == null ? List.of() : vertices);
            if (vertices.size() < 3) throw new IllegalArgumentException("a polygon requires at least three vertices");
            verticalBounds = verticalBounds == null ? VerticalBounds.fullHeight() : verticalBounds;
            parentKey = parentKey == null || parentKey.isBlank() ? null : parentKey;
            policy = policy == null ? RegionPolicy.neutral() : policy;
        }
    }

    record Deployment(List<ManagedRegion> regions) {
        public Deployment {
            regions = List.copyOf(regions == null ? List.of() : regions);
        }
    }

    record ApplyResult(
        int created,
        int updated,
        int removed,
        Durability durability,
        List<String> warnings
    ) {
        public ApplyResult {
            durability = durability == null ? Durability.FAILED : durability;
            warnings = List.copyOf(warnings == null ? List.of() : warnings);
        }
    }

    record Position(String world, int x, int y, int z) {
        public Position {
            if (world == null || world.isBlank()) throw new IllegalArgumentException("position world is required");
        }
    }

    record Domain(List<String> owners, List<String> members, List<String> groups) {
        public Domain {
            owners = List.copyOf(owners == null ? List.of() : owners);
            members = List.copyOf(members == null ? List.of() : members);
            groups = List.copyOf(groups == null ? List.of() : groups);
        }

        public static Domain empty() { return new Domain(List.of(), List.of(), List.of()); }
    }

    /** Public provider flag metadata; type is retained so Studio never guesses from a string value. */
    record ObservedFlag(String type, String value) {
        public ObservedFlag {
            type = type == null || type.isBlank() ? "unknown" : type;
            value = value == null ? "" : value;
        }
    }

    record ObservedRegion(
        String providerId,
        String world,
        ObservedType type,
        Ownership ownership,
        String authoredKey,
        boolean drifted,
        List<Vertex> vertices,
        VerticalBounds verticalBounds,
        boolean fullHeight,
        int priority,
        String parentId,
        Domain domain,
        Map<String, ObservedFlag> flags,
        String revision,
        RegionPolicy policy
    ) {
        public ObservedRegion(
            String providerId, String world, ObservedType type, Ownership ownership,
            String authoredKey, boolean drifted, List<Vertex> vertices, VerticalBounds verticalBounds,
            boolean fullHeight, int priority, String parentId, Domain domain,
            Map<String, ObservedFlag> flags, String revision
        ) {
            this(providerId, world, type, ownership, authoredKey, drifted, vertices, verticalBounds,
                fullHeight, priority, parentId, domain, flags, revision, RegionPolicy.neutral());
        }

        public ObservedRegion {
            if (providerId == null || providerId.isBlank()) {
                throw new IllegalArgumentException("provider region id is required");
            }
            if (world == null || world.isBlank()) throw new IllegalArgumentException("region world is required");
            type = type == null ? ObservedType.GLOBAL : type;
            ownership = ownership == null ? Ownership.EXTERNAL : ownership;
            vertices = List.copyOf(vertices == null ? List.of() : vertices);
            verticalBounds = verticalBounds == null ? VerticalBounds.fullHeight() : verticalBounds;
            domain = domain == null ? Domain.empty() : domain;
            flags = Map.copyOf(flags == null ? Map.of() : flags);
            revision = revision == null ? "" : revision;
            policy = policy == null ? RegionPolicy.neutral() : policy;
        }
    }

    record CatalogSnapshot(String world, String revision, List<ObservedRegion> regions, List<String> warnings) {
        public CatalogSnapshot {
            if (world == null || world.isBlank()) throw new IllegalArgumentException("catalog world is required");
            revision = revision == null ? "" : revision;
            regions = List.copyOf(regions == null ? List.of() : regions);
            warnings = List.copyOf(warnings == null ? List.of() : warnings);
        }

        public static CatalogSnapshot empty(String world) {
            return new CatalogSnapshot(world, "", List.of(), List.of());
        }
    }
}
