package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import net.citizensnpcs.api.CitizensAPI;
import net.citizensnpcs.api.npc.MetadataStore;
import net.citizensnpcs.api.npc.NPC;
import net.citizensnpcs.api.npc.NPCRegistry;
import net.citizensnpcs.api.trait.trait.Equipment;
import org.bukkit.entity.EntityType;
import org.bukkit.plugin.Plugin;

import java.util.Objects;

/** Bounded, non-persistent compatibility rehearsal for the Citizens-backed NPC adapter. */
final class CitizensProviderProbe {
    private static final String METADATA_KEY = "theatron.compatibility-probe";
    private static final String METADATA_VALUE = "theatron-probe";

    private CitizensProviderProbe() {}

    static ProviderProbeResult probe(Plugin selectedProvider) {
        return probe(selectedProvider, new Facade() {
            @Override public boolean hasImplementation() { return CitizensAPI.hasImplementation(); }
            @Override public Plugin implementationPlugin() { return CitizensAPI.getPlugin(); }
            @Override public NPCRegistry temporaryRegistry() { return CitizensAPI.getTemporaryNPCRegistry(); }
        });
    }

    static ProviderProbeResult probe(Plugin selectedProvider, Facade citizens) {
        Objects.requireNonNull(citizens, "citizens");
        NPCRegistry registry = null;
        NPC disposable = null;
        MetadataStore metadata = null;
        Throwable failure = null;
        try {
            if (!citizens.hasImplementation()) {
                return ProviderProbeResult.failed("Citizens has no active implementation.");
            }
            if (selectedProvider == null || citizens.implementationPlugin() != selectedProvider) {
                return ProviderProbeResult.failed("The selected Citizens plugin is not the active API implementation.");
            }

            registry = require(citizens.temporaryRegistry(), "temporary NPC registry");
            disposable = require(
                registry.createNPC(EntityType.PLAYER, "Theatron compatibility probe"),
                "disposable NPC");
            if (disposable.getOwningRegistry() != registry) {
                throw new IllegalStateException("Citizens disposable NPC has an unexpected owning registry");
            }

            metadata = require(disposable.data(), "NPC metadata store");
            metadata.set(METADATA_KEY, METADATA_VALUE);
            if (!METADATA_VALUE.equals(metadata.get(METADATA_KEY))) {
                throw new IllegalStateException("Citizens NPC metadata did not round-trip");
            }

            var navigator = require(disposable.getNavigator(), "NPC navigator");
            require(navigator.getDefaultParameters(), "default navigator parameters");
            require(navigator.getLocalParameters(), "local navigator parameters");
            require(disposable.getOrAddTrait(Equipment.class), "equipment trait");
            if (disposable.isSpawned()) {
                throw new IllegalStateException("Citizens spawned a disposable probe NPC unexpectedly");
            }
        } catch (RuntimeException | LinkageError error) {
            failure = error;
        } finally {
            if (metadata != null) {
                try {
                    metadata.remove(METADATA_KEY);
                } catch (RuntimeException | LinkageError cleanupError) {
                    if (failure == null) failure = cleanupError;
                }
            }
            if (registry != null && disposable != null) {
                try {
                    registry.deregister(disposable);
                } catch (RuntimeException | LinkageError cleanupError) {
                    if (failure == null) failure = cleanupError;
                }
            }
        }
        return failure == null ? ProviderProbeResult.passed() : failed(failure);
    }

    private static ProviderProbeResult failed(Throwable failure) {
        String message = failure.getMessage();
        return ProviderProbeResult.failed(failure.getClass().getSimpleName()
            + (message == null || message.isBlank() ? "" : ": " + message));
    }

    private static <T> T require(T value, String surface) {
        if (value == null) throw new IllegalStateException("Citizens " + surface + " is unavailable");
        return value;
    }

    interface Facade {
        boolean hasImplementation();
        Plugin implementationPlugin();
        NPCRegistry temporaryRegistry();
    }
}
