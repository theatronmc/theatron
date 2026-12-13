package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.UUID;

final class ProjectionLeases {
    private final Map<ProjectionKey, Lease> leases = new HashMap<>();
    private final Map<EntityKey, ProjectionKey> ids = new HashMap<>();
    CompiledProjection claim(ProjectionKey key, RenderTarget target, int[] allocated) {
        if (leases.containsKey(key) || !key.subjectId().equals(target.subject().id()) || key.subjectGeneration() != target.generation()) throw invalid();
        var unique = new HashSet<Integer>();
        for (int id : allocated) if (id < 1 || !unique.add(id) || ids.containsKey(new EntityKey(target.world().id(), id))) throw invalid();
        var projection = new CompiledProjection(key, allocated);
        var lease = new Lease(projection, target.world().id(), target.entityId(), target.entityNetworkId());
        leases.put(key, lease);
        for (int id : allocated) ids.put(new EntityKey(lease.world(), id), key);
        return projection;
    }
    void validate(CompiledProjection projection, RenderTarget target) {
        var lease = leases.get(projection.key);
        if (lease == null || lease.projection() != projection || !lease.world().equals(target.world().id())
            || !lease.entity().equals(target.entityId()) || lease.networkId() != target.entityNetworkId()
            || !projection.key.subjectId().equals(target.subject().id()) || projection.key.subjectGeneration() != target.generation()) throw invalid();
    }
    boolean owns(CompiledProjection projection) {
        var lease = leases.get(projection.key);
        if (lease == null) return false;
        if (lease.projection() != projection) throw invalid();
        return true;
    }
    void release(CompiledProjection projection) {
        if (!owns(projection)) return;
        var lease = leases.remove(projection.key);
        for (int id : projection.ids) ids.remove(new EntityKey(lease.world(), id), projection.key);
    }
    private record EntityKey(UUID world, int id) { }
    private record Lease(CompiledProjection projection, UUID world, UUID entity, int networkId) { }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Gesture projection generation does not own its entities"); }
}
