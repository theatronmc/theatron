package com.apeyron.theatron.plugin.extensions;

import static org.junit.jupiter.api.Assertions.*;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.audience.AudienceExtensionContract;
import com.apeyron.theatron.api.extensions.ExtensionRuntimeService;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration;
import com.apeyron.theatron.plugin.BuildIdentity;
import com.apeyron.theatron.extensions.host.VerifiedArtifact;
import com.apeyron.theatron.plugin.extensions.local.LocalJars;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.runtime.RuntimeIoExecutor;
import com.google.gson.JsonParser;
import com.google.gson.JsonObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import kotlin.Unit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;

final class ExtensionCoordinatorTest {
    private ServerMock server;
    private org.bukkit.plugin.java.JavaPlugin plugin;
    private ModuleManager modules;
    private ExtensionCoordinator coordinator;
    private FlowExtensionContract flowContract;
    private Registration flowRegistration;
    private Registration audienceRegistration;
    private final AtomicInteger subscriptions = new AtomicInteger();
    private final java.util.ArrayList<BiConsumer<UUID, String>> joins = new java.util.ArrayList<>();
    private final java.util.ArrayList<String> messages = new java.util.ArrayList<>();
    private final java.util.ArrayList<String> hookLog = new java.util.ArrayList<>();
    private final java.util.ArrayList<String> logLines = new java.util.ArrayList<>();

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("Theatron");
        modules = new ModuleManager(plugin, ignored -> {});
        flowContract = new FlowExtensionContract() {
            @Override public Registration onJoin(BiConsumer<UUID, String> listener) {
                subscriptions.incrementAndGet(); joins.add(listener);
                return () -> { subscriptions.decrementAndGet(); joins.remove(listener); };
            }
            @Override public void message(UUID player, String message) { messages.add(message); }
        };
        flowRegistration = modules.provideCapability(FlowExtensionContract.CAPABILITY, flowContract);
        audienceRegistration = modules.provideCapability(AudienceExtensionContract.CAPABILITY, (player, message) -> {
            messages.add(message); return () -> {};
        });
        plugin.getLogger().addHandler(new java.util.logging.Handler() {
            @Override public void publish(java.util.logging.LogRecord record) {
                var message = record.getMessage();
                logLines.add(record.getLevel() + " " + message);
                if (message.startsWith("[example:welcome] lifecycle: ")) hookLog.add(message.substring("[example:welcome] lifecycle: ".length()));
            }
            @Override public void flush() {}
            @Override public void close() {}
        });
        coordinator = new ExtensionCoordinator(plugin, modules, BuildIdentity.target(), BuildIdentity.javaRelease());
    }
    @AfterEach void tearDown() {
        coordinator.close();
        modules.close();
        MockBukkit.unmock();
    }
    @Test void blockEventContractTracksModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.flow.BlockEventsExtensionContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(
            capability.id(), com.apeyron.theatron.api.flow.BlockEventsExtensionContract.VERSION);
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (kind, listener) -> () -> {});
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemContractsTrackExactModuleProvisionAndRevocation() {
        var reads = com.apeyron.theatron.api.content.ItemReadContract.CAPABILITY;
        var events = com.apeyron.theatron.api.content.ItemEventsContract.CAPABILITY;
        var readVersion = new com.apeyron.theatron.extensions.host.ContractVersion(reads.id(), "2.0.0");
        var eventVersion = new com.apeyron.theatron.extensions.host.ContractVersion(events.id(), "4.5.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(readVersion));
        assertFalse(coordinator.publicationSnapshot().contracts().contains(eventVersion));
        var readRegistration = modules.provideCapability(reads, new com.apeyron.theatron.api.content.ItemReadContract() {
            @Override public java.util.Optional<Snapshot> read(UUID player, Hand hand) { return java.util.Optional.empty(); }
            @Override public boolean cooldownReady(com.apeyron.theatron.api.content.ItemCooldownKey key) {
                throw new AssertionError("Binding must not read cooldowns");
            }
        });
        var eventRegistration = modules.provideCapability(events, (kind, item, callback) -> () -> {});
        assertTrue(coordinator.publicationSnapshot().contracts().contains(readVersion));
        assertTrue(coordinator.publicationSnapshot().contracts().contains(eventVersion));
        readRegistration.close();
        eventRegistration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(readVersion));
        assertFalse(coordinator.publicationSnapshot().contracts().contains(eventVersion));
    }

    @Test void playerHealingContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.player.PlayerHealingContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:player-healing", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not heal");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void worldBlockOperationsContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.world.WorldBlockOperationsContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:block-operations", "1.2.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, new com.apeyron.theatron.api.world.WorldBlockOperationsContract() {
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Outcome> breakArea(AreaBreak request) {
                throw new AssertionError("Binding must not break blocks");
            }
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Harvested> harvest(Harvest request) {
                throw new AssertionError("Binding must not harvest");
            }
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Outcome> water(Water request) {
                throw new AssertionError("Binding must not water");
            }
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Refilled> refill(Refill request) {
                throw new AssertionError("Binding must not refill");
            }
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void bedrockBreaksAreModuleOnlyAndNeverReachExtensions() {
        // Only Content's explicitly enabled tools break bedrock: the coordinator binds no contract for it.
        var registration = modules.provideCapability(com.apeyron.theatron.api.world.WorldBedrockBreakContract.CAPABILITY,
            (request, current) -> { throw new AssertionError("Binding must not break bedrock"); });
        try {
            assertTrue(coordinator.publicationSnapshot().contracts().stream()
                .noneMatch(contract -> contract.getId().equals("theatron:bedrock-breaks")));
        } finally { registration.close(); }
    }

    @Test void itemInventoryContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-inventory", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not change inventory");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemProjectileContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-projectiles", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not launch projectiles");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemExplosiveContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemExplosiveContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-explosives", "2.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not launch explosives");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void customBlockReadContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.CustomBlockReadContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:custom-block-queries", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, new com.apeyron.theatron.api.content.CustomBlockReadContract() {
            @Override public java.util.Optional<com.apeyron.theatron.api.content.CustomBlockReference> at(
                com.apeyron.theatron.api.world.BlockPosition position) { throw new AssertionError("Binding must not read blocks"); }
            @Override public java.util.Optional<com.apeyron.theatron.api.content.CustomBlockReference> byRoot(
                com.apeyron.theatron.api.world.BlockPosition root) { throw new AssertionError("Binding must not read blocks"); }
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void customBlockEventContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:custom-block-events", "1.1.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (kind, item, listener) -> {
            throw new AssertionError("Binding must not subscribe");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void customBlockStateContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.CustomBlockStateContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:custom-block-states", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not change block states");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void furnitureReadContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.FurnitureReadContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:furniture-queries", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, new com.apeyron.theatron.api.content.FurnitureReadContract() {
            @Override public java.util.Optional<com.apeyron.theatron.api.content.FurnitureReference> byInstance(java.util.UUID id) {
                throw new AssertionError("Binding must not read furniture");
            }
            @Override public java.util.Optional<com.apeyron.theatron.api.content.FurnitureReference> at(
                com.apeyron.theatron.api.world.BlockPosition position) { throw new AssertionError("Binding must not read furniture"); }
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void furnitureEventContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:furniture-events", "1.3.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (kind, item, listener) -> {
            throw new AssertionError("Binding must not subscribe");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void furnitureInteractionContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.FurnitureInteractionContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:furniture-interactions", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not admit interactions");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void furnitureSeatContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.FurnitureSeatContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:furniture-seats", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not seat a player");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void furnitureBedContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.FurnitureBedContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:furniture-beds", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not lay a player down");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void furnitureStorageContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.FurnitureStorageContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:furniture-storage", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not open a container");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemCooldownContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemCooldownContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-cooldowns", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not set cooldowns");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemBleedContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemBleedContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-bleeds", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not start a bleed");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemThrustContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemThrustContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-thrusts", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, new com.apeyron.theatron.api.content.ItemThrustContract() {
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Charged> charge(Charge request) {
                throw new AssertionError("Binding must not start a charge");
            }
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Released> release(Release request) {
                throw new AssertionError("Binding must not release a charge");
            }
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemExperienceContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-experience", "2.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not bottle experience");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemChargeContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:item-charges", "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding must not change charges");
        });
        try { assertTrue(coordinator.publicationSnapshot().contracts().contains(version)); }
        finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void playerReadContractTracksExactModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion("theatron:player-queries", "2.1.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, new com.apeyron.theatron.api.player.PlayerReadContract() {
            @Override public boolean hasPermission(UUID player, String permission) {
                throw new AssertionError("Binding a read contract must not evaluate permissions");
            }
            @Override public double health(UUID player) {
                throw new AssertionError("Binding a read contract must not evaluate health");
            }
            @Override public String name(UUID player) {
                throw new AssertionError("Binding a read contract must not evaluate names");
            }
        });
        try {
            assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        } finally { registration.close(); }
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void regionReadContractTracksModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.region.RegionReadContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(
            capability.id(), com.apeyron.theatron.api.region.RegionReadContract.VERSION);
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (region, position) -> true);
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void worldReadContractTracksModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.world.WorldReadContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(
            capability.id(), com.apeyron.theatron.api.world.WorldReadContract.VERSION);
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, player -> java.util.Optional.empty());
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void entityEffectsTrackModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.world.WorldEntityEffectsContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(capability.id(), "3.1.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, new com.apeyron.theatron.api.world.WorldEntityEffectsContract() {
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Result> submit(Request request) {
                throw new AssertionError("Binding an effect contract must not execute it");
            }
            @Override public com.apeyron.theatron.extensions.sdk.runtime.EffectOperation<Damaged> damage(Damage request) {
                throw new AssertionError("Binding an effect contract must not execute it");
            }
        });
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void worldLightningTrackModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.world.WorldLightningContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(capability.id(), "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (com.apeyron.theatron.api.world.WorldLightningContract) request -> {
            throw new AssertionError("Binding an effect contract must not execute it");
        });
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void entityStrikesAndTargetsTrackModuleProvisionAndRevocation() {
        var strikes = com.apeyron.theatron.api.world.WorldEntityStrikesContract.CAPABILITY;
        var targets = com.apeyron.theatron.api.world.WorldEntityTargetsContract.CAPABILITY;
        var versions = java.util.List.of(new com.apeyron.theatron.extensions.host.ContractVersion(strikes.id(), "1.1.0"),
            new com.apeyron.theatron.extensions.host.ContractVersion(targets.id(), "1.0.0"));
        assertTrue(versions.stream().noneMatch(coordinator.publicationSnapshot().contracts()::contains));
        var strikeRegistration = modules.provideCapability(strikes, request -> {
            throw new AssertionError("Binding an effect contract must not strike");
        });
        var targetRegistration = modules.provideCapability(targets, selection -> {
            throw new AssertionError("Binding a read-only contract must not select");
        });
        assertTrue(coordinator.publicationSnapshot().contracts().containsAll(versions));
        strikeRegistration.close(); targetRegistration.close();
        assertTrue(versions.stream().noneMatch(coordinator.publicationSnapshot().contracts()::contains));
    }

    @Test void entityDashStrikesTrackModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(capability.id(),
            com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.VERSION);
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, request -> {
            throw new AssertionError("Binding an effect contract must not move or strike");
        });
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void itemCombosTrackModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(capability.id(), "1.0.0");
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (com.apeyron.theatron.api.content.ItemComboContract) request -> {
            throw new AssertionError("Binding an effect contract must not execute it");
        });
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void storyContractTracksModuleProvisionAndRevocation() {
        var capability = com.apeyron.theatron.api.story.StoryExtensionContract.CAPABILITY;
        var version = new com.apeyron.theatron.extensions.host.ContractVersion(
            capability.id(), com.apeyron.theatron.api.story.StoryExtensionContract.VERSION);
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
        var registration = modules.provideCapability(capability, (player, variable) ->
            new com.apeyron.theatron.api.story.StoryValues.ValueSnapshot(
                new com.apeyron.theatron.api.story.StoryValues.BooleanValue(true), 0));
        assertTrue(coordinator.publicationSnapshot().contracts().contains(version));
        registration.close();
        assertFalse(coordinator.publicationSnapshot().contracts().contains(version));
    }

    @Test void anExtensionWhoseProviderIsMissingIsBlockedWithoutBlockingActivation() throws Exception {
        var runtime = await(coordinator.activate(1, List.of(requestDeclaring("""
            [{"plugin":"LuckPerms","versions":"5.4..<6"}]""")))).join();
        assertTrue(runtime.getActive());
        var snapshot = coordinator.installationSnapshot();
        assertEquals(1, snapshot.artifacts().size());
        var blocked = snapshot.blocked().getFirst();
        assertEquals("provider_missing", blocked.reason());
        assertEquals("LuckPerms", blocked.issues().getFirst().getPlugin());
        assertEquals("5.4..<6", blocked.issues().getFirst().getRequired());
        assertThrows(IllegalStateException.class, () -> runtime.subscribe("example:arrival", "trigger", new JsonObject(), occurrence -> Unit.INSTANCE));
        assertEquals(0, subscriptions.get());

        var publication = graphs().prepare(publicationContext(), graphResources("Skipped"));
        publication.apply(); publication.finalizePublication(); publication.afterPublish();
        assertEquals(0, subscriptions.get());
        assertEquals(java.util.Set.of("direct:component/story"), coordinator.installationSnapshot().skippedGraphs());
    }

    @Test void aDisabledProviderBlocksItsExtensionAndItsGraphsAtRuntime() throws Exception {
        var luckPerms = MockBukkit.createMockPlugin("LuckPerms", "5.4.102");
        await(coordinator.activate(1, List.of(requestDeclaring("""
            [{"plugin":"LuckPerms","versions":"5.4..<6"}]""")))).join();
        assertTrue(coordinator.installationSnapshot().blocked().isEmpty());
        var publication = graphs().prepare(publicationContext(), graphResources("Live"));
        publication.apply(); publication.finalizePublication(); publication.afterPublish();
        assertEquals(1, subscriptions.get());
        assertEquals(java.util.Set.of(), coordinator.installationSnapshot().skippedGraphs());
        server.getPluginManager().disablePlugin(luckPerms);
        assertEquals(0, subscriptions.get());
        var snapshot = coordinator.installationSnapshot();
        assertEquals("provider_missing", snapshot.blocked().getFirst().reason());
        assertEquals(java.util.Set.of("direct:component/story"), snapshot.skippedGraphs());
    }

    /** The example extension, repackaged with a manifest that declares [providers]. */
    private ArtifactRequest requestDeclaring(String providers) throws Exception {
        var source = request();
        var release = source.getAdmittedRelease().deepCopy();
        var bytes = new java.io.ByteArrayOutputStream();
        try (var output = new java.util.zip.ZipOutputStream(bytes);
             var input = new java.util.zip.ZipInputStream(Files.newInputStream(source.getPath()))) {
            for (var entry = input.getNextEntry(); entry != null; entry = input.getNextEntry()) {
                byte[] content = input.readAllBytes();
                if (entry.getName().equals("extension.json")) {
                    var manifest = JsonParser.parseString(new String(content, java.nio.charset.StandardCharsets.UTF_8)).getAsJsonObject();
                    manifest.add("providers", JsonParser.parseString(providers));
                    content = com.apeyron.theatron.extensions.standard.CanonicalJson.encode(manifest).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    release.addProperty("manifestSha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(manifest));
                }
                output.putNextEntry(new java.util.zip.ZipEntry(entry.getName()));
                output.write(content);
                output.closeEntry();
            }
        }
        release.addProperty("artifactSha256", java.util.HexFormat.of().formatHex(
            java.security.MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray())));
        var file = Files.createTempFile("theatron-provider-fixture-", ".jar");
        file.toFile().deleteOnExit();
        Files.write(file, bytes.toByteArray());
        return new ArtifactRequest(file, release);
    }

    private ArtifactRequest request() throws Exception {
        var release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).getAsJsonObject();
        return new ArtifactRequest(Path.of(System.getProperty("theatron.exampleJar")), release);
    }
    private <T> CompletableFuture<T> await(CompletableFuture<T> future) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (!future.isDone() && System.nanoTime() < deadline) {
            server.getScheduler().performOneTick();
            Thread.sleep(2);
        }
        assertTrue(future.isDone(), "Admission did not complete");
        return future;
    }

    private com.apeyron.theatron.api.runtime.RuntimeMaterializer graphs() {
        return modules.runtimeMaterializers().entries().stream()
            .filter(it -> it.ownedId().equals("extensions:graphs")).findFirst().orElseThrow().materializer();
    }
    private com.apeyron.theatron.api.runtime.RuntimeMaterializationContext publicationContext() {
        return com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.verified(
            UUID.randomUUID().toString(), "a".repeat(64), BuildIdentity.target(), "b".repeat(64), null);
    }
    private List<com.apeyron.theatron.api.runtime.RuntimeResourceView> graphResources(String message) {
        var artifact = coordinator.publicationSnapshot().artifacts().getFirst();
        return graphResources(message, artifact, false, "direct:component/story");
    }

    private List<com.apeyron.theatron.api.runtime.RuntimeResourceView> graphResources(String message, VerifiedArtifact artifact, boolean local, String key) {
        var compiled = JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["arrival","display"],"nodes":[
              {"id":"arrival","entryId":"example:arrival","revision":1,"configuration":{},"execution":[{"output":"out","node":"display","input":"in"}],"inputs":[]},
              {"id":"display","entryId":"example:display","revision":1,"configuration":{},"execution":[],"inputs":[]}]}
            """).getAsJsonObject();
        compiled.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("configuration").addProperty("message", message);
        for (var node : compiled.getAsJsonArray("nodes")) {
            for (var entry : artifact.manifest().getAsJsonArray("entries")) {
                if (entry.getAsJsonObject().get("id").equals(node.getAsJsonObject().get("entryId")))
                    node.getAsJsonObject().addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(entry));
            }
        }
        var lock = JsonParser.parseString("""
            {"protocol":1,"runtimeAbi":7,"dependencyLock":{"protocol":1,"roots":["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],"releases":[],"modules":[]},"resources":[]}
            """).getAsJsonObject();
        var dependencies = lock.getAsJsonObject("dependencyLock");
        dependencies.addProperty("target", BuildIdentity.target());
        var pin = new JsonObject();
        pin.addProperty("version", artifact.getVersion());
        pin.addProperty("artifactSha256", artifact.getArtifactSha256()); pin.addProperty("manifestSha256", artifact.getManifestSha256());
        if (local) {
            pin.addProperty("origin", "local");
            pin.addProperty("id", artifact.getId());
            dependencies.add("roots", new com.google.gson.JsonArray());
            var pins = new com.google.gson.JsonArray();
            pins.add(pin);
            lock.add("localExtensions", pins);
        } else {
            pin.addProperty("releaseId", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            pin.addProperty("extensionId", artifact.getId());
            dependencies.getAsJsonArray("releases").add(pin);
            dependencies.add("modules", artifact.manifest().getAsJsonArray("modules"));
        }
        lock.addProperty("lockSha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(lock));
        var graph = new JsonObject(); graph.addProperty("protocol", 1); graph.add("compiled", compiled);
        graph.addProperty("graphSha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(compiled));
        graph.add("lockSha256", lock.get("lockSha256"));
        return List.of(new com.apeyron.theatron.api.runtime.RuntimeResourceView("server:extension-lock", "theatron:extensions.lock", 1, lock, List.of("flow:extensions-v1"), List.of()),
            new com.apeyron.theatron.api.runtime.RuntimeResourceView(key, "theatron:flow.graph", 1, graph, List.of("flow:extensions-v1"), List.of()));
    }
    private void emitJoin() {
        List.copyOf(joins).forEach(listener -> listener.accept(UUID.randomUUID(), "Player"));
        server.getScheduler().performTicks(8);
    }

    @Test void registeredGraphMaterializerPublishesAndCompensatesRealExtensionPrograms() throws Exception {
        await(coordinator.activate(1, List.of(request()))).join();
        var resources = graphResources("First");
        var first = await(CompletableFuture.supplyAsync(() -> {
            try { return graphs().prepare(publicationContext(), resources); }
            catch (Exception failure) { throw new java.util.concurrent.CompletionException(failure); }
        })).join();
        assertEquals(0, subscriptions.get());
        first.apply(); first.publish(); emitJoin(); assertTrue(messages.isEmpty());
        first.finalizePublication(); first.afterPublish(); emitJoin(); assertEquals(List.of("First"), messages);
        var next = graphs().prepare(publicationContext(), graphResources("Next"));
        next.apply(); assertEquals(2, subscriptions.get()); emitJoin(); assertEquals(List.of("First", "First"), messages);
        next.finalizePublication(); next.compensate(publicationContext(), graphResources("First")); next.afterPublish();
        assertEquals(1, subscriptions.get()); emitJoin(); assertEquals(List.of("First", "First", "First"), messages);
        var success = graphs().prepare(publicationContext(), graphResources("Success"));
        success.apply(); success.publish(); success.finalizePublication(); success.afterPublish();
        assertEquals(1, subscriptions.get()); emitJoin(); assertEquals("Success", messages.getLast());
        var removal = graphs().prepare(publicationContext(), List.of()); removal.apply(); removal.finalizePublication(); removal.afterPublish();
        assertEquals(0, subscriptions.get());
    }

    @Test void graphMaterializerRejectsMalformedOrUnqualifiedPublicationBeforeSubscribing() throws Exception {
        await(coordinator.activate(1, List.of(request()))).join();
        var resources = graphResources("Safe");
        assertThrows(IllegalArgumentException.class, () -> graphs().prepare(publicationContext(), List.of(resources.getFirst())));
        assertThrows(IllegalArgumentException.class, () -> graphs().prepare(publicationContext(), List.of(resources.getLast())));
        assertThrows(IllegalArgumentException.class, () -> graphs().prepare(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local(), resources));
        var invalid = resources.getLast().body(); invalid.addProperty("graphSha256", "0".repeat(64));
        assertThrows(IllegalArgumentException.class, () -> graphs().prepare(publicationContext(), List.of(resources.getFirst(),
            new com.apeyron.theatron.api.runtime.RuntimeResourceView(resources.getLast().key(), resources.getLast().kind(), 1, invalid, List.of(), List.of()))));
        assertEquals(0, subscriptions.get());
        var staged = graphs().prepare(publicationContext(), resources); staged.apply();
        flowRegistration.close();
        assertThrows(IllegalStateException.class, staged::finalizePublication);
        staged.compensate(publicationContext(), List.of()); assertEquals(0, subscriptions.get());
    }
    @Test void graphPreparationWaitsForColdAdmissionWithoutSubscribing() throws Exception {
        await(coordinator.activate(1, List.of(request()))).join();
        var resources = graphResources("Restored");
        coordinator.close();
        coordinator = new ExtensionCoordinator(plugin, modules, BuildIdentity.target(), BuildIdentity.javaRelease());
        assertThrows(com.apeyron.theatron.api.runtime.RuntimePreparationDeferredException.class,
            () -> graphs().prepare(publicationContext(), resources));
        assertEquals(0, subscriptions.get());
        await(coordinator.activate(1, List.of(request()))).join();
        var restored = graphs().prepare(publicationContext(), resources);
        restored.apply(); restored.finalizePublication(); restored.afterPublish();
        emitJoin(); assertEquals(List.of("Restored"), messages);
    }

    @Test void sameInstalledCodePreservesPublishedGenerationAndModuleLossRetiresIt() throws Exception {
        var first = await(coordinator.activate(1, List.of(request()))).join();
        var publication = graphs().prepare(publicationContext(), graphResources("Retained"));
        publication.apply(); publication.finalizePublication(); publication.afterPublish();
        var second = await(coordinator.activate(2, List.of(request()))).join();
        assertSame(first, second);
        assertEquals(1, second.getGeneration());
        assertTrue(second.getActive());
        assertEquals(1, subscriptions.get()); emitJoin(); assertEquals(List.of("Retained"), messages);
        flowRegistration.close();
        assertFalse(second.getActive());
        assertEquals(0, second.getPendingJobs());
    }
    @Test void failedAdmissionAndJarSetChangeKeepCurrentGeneration() throws Exception {
        var current = await(coordinator.activate(1, List.of(request()))).join();
        var invalid = request();
        invalid.getAdmittedRelease().addProperty("artifactSha256", "0".repeat(64));
        assertTrue(await(coordinator.activate(2, List.of(invalid))).isCompletedExceptionally());
        assertTrue(current.getActive());
        assertTrue(await(coordinator.activate(3, List.of())).isCompletedExceptionally());
        assertSame(current, coordinator.current().orElseThrow());
        assertTrue(current.getActive());
    }
    @Test void missingContractPreventsActivation() throws Exception {
        audienceRegistration.close();
        assertTrue(await(coordinator.activate(1, List.of(request()))).isCompletedExceptionally());
        assertTrue(coordinator.current().isEmpty());
    }
    private CompletableFuture<RuntimeGeneration> pendingActivation(BooleanSupplier owner) throws Exception {
        // Hold verification until the completion callback is registered, so it must run on a later tick.
        var field = ExtensionCoordinator.class.getDeclaredField("io");
        field.setAccessible(true);
        var worker = (RuntimeIoExecutor) field.get(coordinator);
        var release = new CompletableFuture<Void>();
        var gate = worker.submit(release::join, () -> { throw new AssertionError("Admission queue full"); });
        try {
            var pending = coordinator.activateNext(List.of(request()), owner);
            assertFalse(pending.isDone());
            return pending;
        } finally {
            release.complete(null);
            gate.get(5, TimeUnit.SECONDS);
        }
    }

    @Test void newerRequestSupersedesPendingActivationBeforeBinding() throws Exception {
        var first = pendingActivation(() -> true);
        var second = coordinator.activate(2, List.of(request()));
        assertTrue(await(first).isCompletedExceptionally());
        assertEquals(2, await(second).join().getGeneration());
        assertTrue(coordinator.activate(2, List.of(request())).isCompletedExceptionally());
    }
    @Test void shutdownCompletesPendingRequestAndRevokesKernelService() throws Exception {
        var pending = pendingActivation(() -> true);
        coordinator.close();
        assertTrue(pending.isCompletedExceptionally());
        assertTrue(modules.findCapability(ExtensionRuntimeService.CAPABILITY).isEmpty());
    }
    @Test void shutdownClosesSubscribedModuleRegistrations() throws Exception {
        RuntimeGeneration runtime = await(coordinator.activate(1, List.of(request()))).join();
        runtime.subscribe("example:arrival", "trigger", new JsonObject(), event -> Unit.INSTANCE);
        assertEquals(1, subscriptions.get());
        coordinator.close();
        assertEquals(0, subscriptions.get());
        assertFalse(runtime.getActive());
        assertEquals(0, runtime.getOwnedResources());
    }
    @Test void callerMetadataIsDetachedBeforeBackgroundVerification() throws Exception {
        var input = request();
        var pending = coordinator.activate(1, List.of(input));
        input.getAdmittedRelease().addProperty("artifactSha256", "0".repeat(64));
        assertTrue(await(pending).join().getActive());
    }
    @Test void supersededAdmissionCannotReplaceTheActiveOfflineGeneration() throws Exception {
        var current = await(coordinator.activateNext(List.of(request()), () -> true)).join();
        var owner = new java.util.concurrent.atomic.AtomicBoolean(true);
        var pending = pendingActivation(owner::get);
        owner.set(false);
        assertTrue(await(pending).isCompletedExceptionally());
        assertTrue(current.getActive());
        assertEquals(current.getGeneration(), coordinator.installationSnapshot().generation());
        assertEquals(1, coordinator.installationSnapshot().artifacts().size());
    }

    @Test void explicitRetirementCancelsPendingAdmissionAndPreservesOnlyInertCodeEvidence() throws Exception {
        var active = await(coordinator.activateNext(List.of(request()), () -> true)).join();
        var pending = pendingActivation(() -> true);
        coordinator.retireInstallation();
        assertTrue(pending.isCompletedExceptionally());
        assertFalse(active.getActive());
        assertFalse(coordinator.installationSnapshot().active());
        assertEquals(1, coordinator.installationSnapshot().artifacts().size());
        assertTrue(await(coordinator.activateNext(List.of(request()), () -> true)).join().getActive());
    }

    private java.util.List<String> lifecycleLog() { return hookLog; }

    @Test void lifecycleHooksRunAtBootAndReloadButNeverWhenAPublicationChanges() throws Exception {
        assertEquals(List.of(), lifecycleLog());
        await(coordinator.activateNext(List.of(request()), () -> true)).join();
        assertEquals(List.of("initialize"), lifecycleLog());
        // Retirement and re-activation, as every publication change or relink does, leave the instance initialized.
        coordinator.retireInstallation();
        await(coordinator.activateNext(List.of(request()), () -> true)).join();
        coordinator.retireInstallation();
        await(coordinator.activateNext(List.of(request()), () -> true)).join();
        assertEquals(List.of("initialize"), lifecycleLog());
        // An explicit reload shuts down, and the next activation initializes again.
        coordinator.reloadInstallation();
        assertEquals(List.of("initialize", "shutdown"), lifecycleLog());
        await(coordinator.activateNext(List.of(request()), () -> true)).join();
        assertEquals(List.of("initialize", "shutdown", "initialize"), lifecycleLog());
        coordinator.close();
        assertEquals(List.of("initialize", "shutdown", "initialize", "shutdown"), lifecycleLog());
    }

    @Test void anInitiallyEmptyCodeSetDoesNotRequireRestartForTheFirstRealExtension() throws Exception {
        await(coordinator.activateNext(List.of(), () -> true)).join();
        assertTrue(await(coordinator.activateNext(List.of(request()), () -> true)).join().getActive());
        assertEquals(1, coordinator.installationSnapshot().artifacts().size());
    }

    @Test void anActivationThatCannotRetireTheOldGenerationShutsDownOnlyTheCodeSetItInitialized() throws Exception {
        var empty = await(coordinator.activateNext(List.of(), () -> true)).join();
        strandJob(empty);
        // The first real code set is initialized by this activation, then discarded with it: its hooks are balanced.
        assertTrue(await(coordinator.activateNext(List.of(request()), () -> true)).isCompletedExceptionally());
        assertEquals(List.of("initialize", "shutdown"), lifecycleLog());
        assertSame(empty, coordinator.current().orElseThrow());
        assertTrue(await(coordinator.activateNext(List.of(request()), () -> true)).isCompletedExceptionally(), "a restart is required");
        assertEquals(List.of("initialize", "shutdown"), lifecycleLog());
    }

    @Test void anActivationThatCannotRetireTheOldGenerationKeepsTheResidentCodeSetInitialized() throws Exception {
        var first = await(coordinator.activateNext(List.of(request()), () -> true)).join();
        strandJob(first);
        // A module loss retires the generation, not the code set; the same code set activates again when it returns.
        flowRegistration.close();
        assertFalse(first.getActive());
        flowRegistration = modules.provideCapability(FlowExtensionContract.CAPABILITY, flowContract);
        assertTrue(await(coordinator.activateNext(List.of(request()), () -> true)).isCompletedExceptionally());
        assertEquals(List.of("initialize"), lifecycleLog());
        coordinator.close();
        assertEquals(List.of("initialize", "shutdown"), lifecycleLog());
    }

    // ---- Local extensions (Sprint 217) ----

    private Path localFolder() throws Exception {
        return Files.createDirectories(plugin.getDataFolder().toPath().resolve("extensions/local"));
    }
    private Path scratch() throws Exception {
        return Files.createDirectories(plugin.getDataFolder().toPath().resolve("scratch"));
    }
    private List<String> localIds() {
        return coordinator.installationSnapshot().local().loaded().stream().map(it -> it.artifact().getId()).toList();
    }
    private List<String> refusals() {
        return coordinator.installationSnapshot().local().refused().stream().map(it -> it.getReason().getWireName()).toList();
    }
    /** What the running generation holds of the local set, by extension ID. */
    private java.util.Map<String, VerifiedArtifact> joined() {
        var all = new java.util.TreeMap<String, VerifiedArtifact>();
        coordinator.publicationSnapshot().local().forEach(it -> all.put(it.getId(), it));
        return all;
    }
    private void reloadLocal() throws Exception { await(coordinator.reloadLocal()).join(); }
    private void settle(java.util.function.BooleanSupplier condition) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) { server.getScheduler().performOneTick(); Thread.sleep(2); }
        assertTrue(condition.getAsBoolean(), "The condition did not settle");
    }
    /** The two contracts and the two plugins the item probe extension needs, so a second, independently built extension can load. */
    private Registration provideItemProbeRequirements() {
        var itemRead = modules.provideCapability(com.apeyron.theatron.api.content.ItemReadContract.CAPABILITY, new com.apeyron.theatron.api.content.ItemReadContract() {
            @Override public java.util.Optional<Snapshot> read(UUID player, Hand hand) { return java.util.Optional.empty(); }
            @Override public boolean cooldownReady(com.apeyron.theatron.api.content.ItemCooldownKey key) { return true; }
        });
        modules.provideCapability(com.apeyron.theatron.api.content.ItemEventsContract.CAPABILITY, (kind, item, callback) -> () -> {});
        MockBukkit.createMockPlugin("ProbeProvider", "1.5.0");
        MockBukkit.createMockPlugin("ProbeAnyVersion", "9.9");
        return itemRead;
    }

    @Test void localJarsAreNotScannedBeforeTheModulesHaveLoadedSoNoContractIsReportedMissingEarly() throws Exception {
        flowRegistration.close();
        Files.copy(LocalJars.getExample(), localFolder().resolve("example.jar"));
        server.getScheduler().performTicks(5);
        assertEquals(List.of(), localIds());
        assertEquals(List.of(), refusals());
        flowRegistration = modules.provideCapability(FlowExtensionContract.CAPABILITY, flowContract);
        coordinator.startLocal();
        settle(() -> !localIds().isEmpty());
        assertEquals(List.of("example:welcome"), localIds());
        assertEquals(List.of(), refusals());
        assertTrue(logLines.contains("INFO [Extensions] Local extensions: 1 active, 0 blocked, 0 refused"), logLines.toString());
    }

    @Test void aContractNoModuleProvidesRefusesTheLocalJarOnceTheModulesHaveLoaded() throws Exception {
        flowRegistration.close();
        Files.copy(LocalJars.getExample(), localFolder().resolve("example.jar"));
        coordinator.startLocal();
        settle(() -> !refusals().isEmpty());
        assertEquals(List.of("dependency_unresolved"), refusals());
        assertEquals("example.jar", coordinator.installationSnapshot().local().refused().getFirst().getFile());
        assertTrue(logLines.contains("INFO [Extensions] Local extensions: 0 active, 0 blocked, 1 refused"), logLines.toString());
        assertTrue(logLines.stream().anyMatch(it -> it.startsWith("WARNING [Extensions] Local example.jar refused (dependency_unresolved): ")), logLines.toString());
    }

    @Test void theWholeTheatronNamespaceAndAnythingThatIsNotAnExtensionAreRefusedWithoutHarmingBootOrTheRest() throws Exception {
        LocalJars.write(localFolder().resolve("mine.jar"), "theatron:mine");
        Files.writeString(localFolder().resolve("broken.jar"), "not a jar");
        Files.copy(LocalJars.getExample(), localFolder().resolve("example.jar"));
        coordinator.startLocal();
        settle(() -> !localIds().isEmpty());
        assertEquals(List.of("example:welcome"), localIds());
        assertEquals(java.util.Set.of("reserved_id", "verification_failed"), new java.util.HashSet<>(refusals()));
        assertTrue(logLines.stream().anyMatch(it -> it.startsWith("WARNING [Extensions] Local mine.jar refused (reserved_id): ")), logLines.toString());
        assertTrue(logLines.stream().noneMatch(it -> it.toLowerCase().contains("untrusted")), "No warning about untrusted code");
    }

    @Test void aDroppedJarRunsIsReplacedAndRemovedWithoutARestart() throws Exception {
        var jar = localFolder().resolve("example.jar");
        Files.copy(LocalJars.getExample(), jar);
        coordinator.startLocal();
        settle(() -> !localIds().isEmpty());
        assertEquals(List.of("initialize"), lifecycleLog());
        var generation = coordinator.current().orElseThrow();
        assertTrue(generation.getActive());
        generation.subscribe("example:arrival", "first", new JsonObject(), event -> Unit.INSTANCE);
        assertEquals(1, subscriptions.get());
        var firstDigest = coordinator.installationSnapshot().local().loaded().getFirst().artifact().getArtifactSha256();

        LocalJars.redescribed(jar, "Another build.");
        reloadLocal();
        assertEquals(List.of("initialize", "shutdown", "initialize"), lifecycleLog());
        assertSame(generation, coordinator.current().orElseThrow());
        assertTrue(generation.getActive());
        assertEquals(0, subscriptions.get(), "the replaced extension's subscription ended");
        assertNotEquals(firstDigest, coordinator.installationSnapshot().local().loaded().getFirst().artifact().getArtifactSha256());
        generation.subscribe("example:arrival", "second", new JsonObject(), event -> Unit.INSTANCE);
        assertEquals(1, subscriptions.get());
        assertFalse(coordinator.installationSnapshot().restartRequired());

        Files.delete(jar);
        reloadLocal();
        assertEquals(List.of("initialize", "shutdown", "initialize", "shutdown"), lifecycleLog());
        assertEquals(List.of(), localIds());
        assertEquals(0, subscriptions.get());
        assertThrows(IllegalStateException.class, () -> generation.subscribe("example:arrival", "gone", new JsonObject(), event -> Unit.INSTANCE));
        assertSame(generation, coordinator.current().orElseThrow());
    }

    @Test void anUnchangedJarKeepsRunningUntouchedAndAReplacedDependencyTakesItsDependentsWithIt() throws Exception {
        provideItemProbeRequirements();
        Files.copy(LocalJars.getItemProbe(), localFolder().resolve("item.jar"));
        LocalJars.depending(localFolder().resolve("welcome.jar"), LocalJars.getExample(), "example:item@1.0.0");
        coordinator.startLocal();
        settle(() -> localIds().size() == 2);
        assertEquals(List.of("initialize"), lifecycleLog());
        var before = joined();
        var epoch = coordinator.publicationSnapshot().localEpoch();
        assertEquals(java.util.Set.of("example:item", "example:welcome"), before.keySet());

        reloadLocal();
        assertEquals(List.of("initialize"), lifecycleLog());
        assertEquals(epoch, coordinator.publicationSnapshot().localEpoch(), "nothing changed, nothing bumped");
        assertSame(before.get("example:item"), joined().get("example:item"));
        assertSame(before.get("example:welcome"), joined().get("example:welcome"));

        // Changing only the dependent leaves its dependency alone.
        LocalJars.depending(localFolder().resolve("welcome.jar"),
            LocalJars.redescribed(scratch().resolve("welcome.jar"), "Another build."), "example:item@1.0.0");
        reloadLocal();
        assertEquals(List.of("initialize", "shutdown", "initialize"), lifecycleLog());
        assertSame(before.get("example:item"), joined().get("example:item"));
        assertNotSame(before.get("example:welcome"), joined().get("example:welcome"));
        assertTrue(coordinator.publicationSnapshot().localEpoch() > epoch);

        // Changing the dependency retires and rebuilds the dependent too, though its own jar is the same.
        LocalJars.redescribed(localFolder().resolve("item.jar"), "Another build.", LocalJars.getItemProbe());
        reloadLocal();
        assertEquals(List.of("initialize", "shutdown", "initialize", "shutdown", "initialize"), lifecycleLog());
        assertNotSame(before.get("example:item"), joined().get("example:item"));
        assertEquals(java.util.Set.of("example:item", "example:welcome"), joined().keySet());
    }

    @Test void aBlockedJarIsRebuiltOnReloadAndAProviderDisabledLaterBlocksItAgain() throws Exception {
        LocalJars.providing(localFolder().resolve("example.jar"), "LuckPerms:5.4..<6");
        coordinator.startLocal();
        settle(() -> !localIds().isEmpty());
        var blocked = coordinator.installationSnapshot().local().loaded().getFirst().blocked();
        assertEquals("provider_missing", blocked.reason());
        assertEquals("LuckPerms", blocked.issues().getFirst().getPlugin());
        assertEquals(List.of(), lifecycleLog());
        assertEquals(java.util.Set.of(), joined().keySet());
        assertTrue(logLines.stream().anyMatch(it -> it.startsWith("WARNING [Extensions] Local example.jar blocked (provider_missing): LuckPerms missing")), logLines.toString());

        var luckPerms = MockBukkit.createMockPlugin("LuckPerms", "5.4.102");
        reloadLocal();
        assertNull(coordinator.installationSnapshot().local().loaded().getFirst().blocked());
        assertEquals(List.of("initialize"), lifecycleLog());
        assertEquals(java.util.Set.of("example:welcome"), joined().keySet());

        server.getPluginManager().disablePlugin(luckPerms);
        assertEquals("provider_missing", coordinator.installationSnapshot().local().loaded().getFirst().blocked().reason());
        assertEquals(List.of("initialize", "shutdown"), lifecycleLog());
        assertEquals(java.util.Set.of(), joined().keySet());
    }

    @Test void aJarThatFailsToLoadNeverFailsFirstPartyActivationAndIsPickedUpOnceFixed() throws Exception {
        provideItemProbeRequirements();
        var first = await(coordinator.activate(1, List.of(request()))).join();
        var jar = localFolder().resolve("item.jar");
        LocalJars.brokenRuntime(jar, LocalJars.getItemProbe());
        reloadLocal();
        assertEquals(List.of("load_failed"), refusals());
        assertEquals(List.of(), localIds());
        assertTrue(first.getActive());
        assertSame(first, coordinator.current().orElseThrow());
        assertFalse(coordinator.installationSnapshot().restartRequired());
        assertEquals(1, coordinator.installationSnapshot().artifacts().size());

        Files.copy(LocalJars.getItemProbe(), jar, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        reloadLocal();
        assertEquals(List.of(), refusals());
        assertEquals(java.util.Set.of("example:item"), joined().keySet());
        assertSame(first, coordinator.current().orElseThrow());
    }

    @Test void aFirstPartyExtensionThatClaimsALocalJarsEntriesDisplacesItAndNeverFailsItsActivation() throws Exception {
        Files.copy(LocalJars.getExample(), localFolder().resolve("example.jar"));
        coordinator.startLocal();
        settle(() -> !localIds().isEmpty());
        assertEquals(List.of("initialize"), lifecycleLog());
        var claiming = LocalJars.renamed(scratch().resolve("claiming.jar"), "example:first");
        var generation = await(coordinator.activateNext(List.of(LocalJars.request(claiming)), () -> true)).join();
        assertTrue(generation.getActive());
        settle(() -> !refusals().isEmpty());
        assertEquals(List.of("reserved_id"), refusals());
        assertEquals(List.of(), localIds());
        assertEquals(java.util.Set.of(), joined().keySet());
        assertEquals(List.of("initialize", "shutdown"), lifecycleLog());
        assertSame(generation, coordinator.current().orElseThrow());
        assertTrue(generation.getActive());
        assertEquals(List.of("example:first"), coordinator.installationSnapshot().artifacts().stream().map(it -> it.id()).toList());
    }

    @Test void aPendingActivationConvergesTheLocalSetAfterIt() throws Exception {
        provideItemProbeRequirements();
        Files.copy(LocalJars.getItemProbe(), localFolder().resolve("item.jar"));
        var pending = coordinator.activate(1, List.of(request()));
        var reload = coordinator.reloadLocal();
        var generation = await(pending).join();
        await(reload).join();
        assertSame(generation, coordinator.current().orElseThrow());
        assertEquals(java.util.Set.of("example:item"), joined().keySet());
        assertEquals(1, coordinator.installationSnapshot().artifacts().size(), "the first-party set is the activated one alone");
        assertEquals(List.of("example:item"), localIds());
    }

    @Test void aLocalExtensionThatDependsOnAFirstPartyOneStopsWithItsProviderAndIsRefusedByTheReload() throws Exception {
        provideItemProbeRequirements();
        var luckPerms = MockBukkit.createMockPlugin("LuckPerms", "5.4.102");
        var firstParty = LocalJars.providing(scratch().resolve("first-party.jar"), "LuckPerms:5.4..<6");
        await(coordinator.activate(1, List.of(LocalJars.request(firstParty)))).join();
        var version = coordinator.publicationSnapshot().artifacts().getFirst().getVersion();
        LocalJars.depending(localFolder().resolve("item.jar"), LocalJars.getItemProbe(), "example:welcome@" + version);
        reloadLocal();
        assertEquals(java.util.Set.of("example:item"), joined().keySet());

        server.getPluginManager().disablePlugin(luckPerms);
        assertEquals(List.of("dependency_unresolved"), refusals());
        assertEquals(List.of(), localIds());
        assertEquals(java.util.Set.of(), joined().keySet());
        assertEquals("provider_missing", coordinator.installationSnapshot().blocked().getFirst().reason());
    }

    @Test void anUnsupportedLocalRuntimeLeavesOtherJarsRunningAtBoot() throws Exception {
        provideItemProbeRequirements();
        LocalJars.patched(localFolder().resolve("unsupported.jar"), LocalJars.getExample(), manifest -> {
            manifest.getAsJsonArray("entries").get(0).getAsJsonObject()
                .getAsJsonObject("lifecycle").addProperty("thread", "async");
            return Unit.INSTANCE;
        });
        Files.copy(LocalJars.getItemProbe(), localFolder().resolve("item.jar"));

        reloadLocal();

        assertEquals(List.of("load_failed"), refusals());
        assertEquals(Set.of("example:item"), joined().keySet());
        assertTrue(lifecycleLog().isEmpty());
    }

    @Test void revokingALocalModuleContractKeepsFirstPartyRuntimeActive() throws Exception {
        var itemRead = provideItemProbeRequirements();
        var generation = await(coordinator.activate(1, List.of(request()))).join();
        Files.copy(LocalJars.getItemProbe(), localFolder().resolve("item.jar"));
        reloadLocal();
        assertEquals(Set.of("example:item"), joined().keySet());

        itemRead.close();

        assertTrue(generation.getActive());
        assertEquals(List.of("dependency_unresolved"), refusals());
        assertTrue(joined().isEmpty());
    }

    @Test void aPublicationPreparedBeforeALocalChangeDoesNotApplyAndOneAfterItDoes() throws Exception {
        provideItemProbeRequirements();
        await(coordinator.activate(1, List.of(request()))).join();
        var stale = graphs().prepare(publicationContext(), graphResources("Raced"));
        Files.copy(LocalJars.getItemProbe(), localFolder().resolve("item.jar"));
        reloadLocal();
        assertThrows(com.apeyron.theatron.plugin.runtime.LocalExtensionsChangedException.class, stale::apply);
        stale.discard();
        var fresh = graphs().prepare(publicationContext(), graphResources("Fresh"));
        fresh.apply(); fresh.finalizePublication(); fresh.afterPublish();
        assertEquals(1, subscriptions.get());
    }

    @Test void aReloadNotifiesTheEngineSyncAndRepublishesOnlyWhatUsedRetiredEntries() throws Exception {
        provideItemProbeRequirements();
        await(coordinator.activate(1, List.of(request()))).join();
        var changes = new AtomicInteger();
        var republished = new AtomicInteger();
        coordinator.onLocalReload(republished::incrementAndGet, changes::incrementAndGet);
        var jar = localFolder().resolve("item.jar");
        Files.copy(LocalJars.getItemProbe(), jar);
        reloadLocal();
        assertEquals(1, changes.get());
        reloadLocal();
        assertEquals(2, changes.get(), "every reload notifies the sync, whose digest decides whether anything is sent");
        LocalJars.redescribed(jar, "Another build.", LocalJars.getItemProbe());
        reloadLocal();
        Files.delete(jar);
        reloadLocal();
        assertEquals(0, republished.get(), "no published graph uses a local entry");
    }

    @Test void aCallableGraphRefusesReplacementBytesBeforePublicationIsRequalified() throws Exception {
        var jar = localFolder().resolve("example.jar");
        var artifact = com.apeyron.theatron.extensions.host.ArtifactVerifier.verifyLocal(
            LocalJars.getExample(), new com.apeyron.theatron.extensions.host.HostPlatform(BuildIdentity.target(), BuildIdentity.javaRelease()));
        var key = "module:local-story";
        var resources = graphResources("Pinned", artifact, true, key);
        assertThrows(com.apeyron.theatron.api.runtime.RuntimePreparationDeferredException.class,
            () -> graphs().prepare(publicationContext(), resources));
        Files.copy(LocalJars.getExample(), jar);
        reloadLocal();
        var publication = graphs().prepare(publicationContext(), resources);
        publication.apply(); publication.finalizePublication(); publication.afterPublish();
        var flow = modules.findCapability(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY).orElseThrow();
        assertEquals("example:arrival", flow.eventEntry(key, "arrival"));

        LocalJars.redescribed(jar, "Replacement");
        reloadLocal();
        assertNull(flow.eventEntry(key, "arrival"));
        var occurrence = new com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence(UUID.randomUUID(), "out", java.util.Map.of());
        assertEquals(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED,
            flow.invoke(key, "arrival", occurrence).toCompletableFuture().join());

        var held = graphs().prepare(publicationContext(), resources);
        held.apply(); held.finalizePublication(); held.afterPublish();
        assertEquals(Set.of("example:welcome"), coordinator.installationSnapshot().skippedBy().get(key));
    }

    @Test void aMismatchedLocalPinHoldsOnlyItsGraphAndLeavesTheFirstPartyGraphRunning() throws Exception {
        await(coordinator.activate(1, List.of(request()))).join();
        provideItemProbeRequirements();
        Files.copy(LocalJars.getItemProbe(), localFolder().resolve("item.jar"));
        reloadLocal();

        var resources = graphResources("First-party remains active");
        var local = coordinator.publicationSnapshot().local().getFirst();
        var lock = resources.getFirst().body().deepCopy();
        var pin = new JsonObject();
        pin.addProperty("origin", "local"); pin.addProperty("id", local.getId()); pin.addProperty("version", local.getVersion());
        pin.addProperty("manifestSha256", "0".repeat(64)); pin.addProperty("artifactSha256", local.getArtifactSha256());
        var pins = new com.google.gson.JsonArray(); pins.add(pin); lock.add("localExtensions", pins);
        lock.remove("lockSha256");
        lock.addProperty("lockSha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(lock));

        var firstParty = resources.getLast().body().deepCopy();
        firstParty.add("lockSha256", lock.get("lockSha256"));
        var mixed = firstParty.deepCopy();
        var compiled = mixed.getAsJsonObject("compiled");
        var event = compiled.getAsJsonArray("nodes").get(0).getAsJsonObject();
        event.addProperty("entryId", "example:item.hit");
        var itemHit = local.manifest().getAsJsonArray("entries").asList().stream()
            .filter(entry -> entry.getAsJsonObject().get("id").getAsString().equals("example:item.hit")).findFirst().orElseThrow();
        event.addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(itemHit));
        mixed.addProperty("graphSha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(compiled));

        var heldKey = "direct:component/mixed";
        var publication = graphs().prepare(publicationContext(), List.of(
            new com.apeyron.theatron.api.runtime.RuntimeResourceView("server:extension-lock", "theatron:extensions.lock", 1, lock, List.of("flow:extensions-v1"), List.of()),
            new com.apeyron.theatron.api.runtime.RuntimeResourceView("direct:component/story", "theatron:flow.graph", 1, firstParty, List.of("flow:extensions-v1"), List.of()),
            new com.apeyron.theatron.api.runtime.RuntimeResourceView(heldKey, "theatron:flow.graph", 1, mixed, List.of("flow:extensions-v1"), List.of())));
        publication.apply(); publication.finalizePublication(); publication.afterPublish();
        emitJoin();
        assertEquals(List.of("First-party remains active"), messages);
        assertEquals(java.util.Map.of(heldKey, Set.of("example:item")), coordinator.installationSnapshot().skippedBy());
    }

    /** Leaves one job in [runtime] that never answers cancellation, as extension code that never yields would. */
    private static void strandJob(RuntimeGeneration runtime) throws Exception {
        var instances = runtime.getClass().getDeclaredField("instances");
        instances.setAccessible(true);
        var registry = instances.get(runtime);
        var root = registry.getClass().getDeclaredField("root");
        root.setAccessible(true);
        kotlinx.coroutines.BuildersKt.launch(
            kotlinx.coroutines.CoroutineScopeKt.CoroutineScope((kotlin.coroutines.CoroutineContext) root.get(registry)),
            kotlin.coroutines.EmptyCoroutineContext.INSTANCE, kotlinx.coroutines.CoroutineStart.UNDISPATCHED,
            (scope, continuation) -> kotlin.coroutines.intrinsics.IntrinsicsKt.getCOROUTINE_SUSPENDED());
        assertEquals(1, runtime.getPendingJobs());
    }

}
