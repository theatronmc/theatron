package com.apeyron.theatron.api;

import java.io.File;
import java.util.List;
import java.util.Optional;
import java.util.logging.Logger;
import com.apeyron.theatron.api.files.ServerFileChanges;
import com.apeyron.theatron.api.files.ServerFiles;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.google.gson.JsonObject;
import org.bukkit.configuration.ConfigurationSection;

/** Narrow kernel surface exposed to modules. */
public interface ModuleContext {
    String moduleId();
    Logger logger();
    File dataFolder();
    ConfigurationSection config();
    MainThread mainThread();
    AsyncExecutor async();
    /**
     * Bounded durable I/O accepted before disable and allowed to finish after public registrations
     * are revoked. It may encode detached value objects, but must never access live Bukkit state or
     * registries, register capabilities or schedule new module work.
     */
    default AsyncExecutor durableAsync() { return async(); }
    ListenerRegistry listeners();
    CommandRegistry commands();
    CapabilityRegistry capabilities();
    RuntimeMaterializerRegistry runtimeMaterializers();
    FrameRegistry frames();
    ModuleRegistry modules();
    /**
     * The kernel's read-only server-root surface (ADR-0129). Absent on kernels older than Sprint
     * 173, where resolving it fails with a {@link LinkageError}; a context without one throws
     * {@link UnsupportedOperationException}.
     */
    default ServerFiles serverFiles() {
        throw new UnsupportedOperationException("serverFiles");
    }
    /**
     * The kernel's server-root write surface (ADR-0130), present only for the {@code diagnostics}
     * module. Absent on kernels older than Sprint 174, where resolving it fails with a {@link LinkageError}.
     */
    default Optional<ServerFileChanges> serverFileChanges() {
        return Optional.empty();
    }
    /**
     * The kernel's provider ownership ledger (ADR-0147). Absent on kernels older than Sprint 194,
     * where resolving it fails with a {@link LinkageError}; a context without one throws
     * {@link UnsupportedOperationException}.
     */
    default com.apeyron.theatron.api.provider.ManagedProviders managedProviders() {
        throw new UnsupportedOperationException("managedProviders");
    }
    /**
     * Publishes this module's bounded status under {@code moduleHealth.<moduleId>} on the next
     * {@code link.hello} / {@code link.heartbeat}; null withdraws it. The kernel keeps a copy, so it
     * may be called from any thread. A no-op on kernels older than Sprint 194.
     */
    default void publishHealth(JsonObject report) {}
    void send(String frame);
    /** Low-priority, bounded map delivery; control traffic always wins under backpressure. */
    default void sendMap(String coalesceKey, String frame) { send(frame); }
    /** Queue one complete viewport response as a replaceable, atomic low-priority batch. */
    default void sendMapBatch(String replacementKey, List<String> frames) {
        sendMapBatch(replacementKey, frames, MapBatchDelivery.noop());
    }
    /**
     * Queue a complete response and expose the bounded transport outcome to its producer.
     * Returns false only when the batch was rejected before the queue accepted it.
     */
    boolean sendMapBatch(String replacementKey, List<String> frames, MapBatchDelivery delivery);
    /** Encode and send one complete gateway frame; modules must never hand-roll the envelope. */
    default void send(String type, JsonObject payload) {
        send(GatewayFrameCodec.encode(type, payload));
    }
    default void sendMap(String coalesceKey, String type, JsonObject payload) {
        sendMap(coalesceKey, GatewayFrameCodec.encode(type, payload));
    }
}
