package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.google.gson.JsonObject;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorldCatalogModuleLifecycleTest {
    @Test void actualModulePublishesBukkitWorldsAndResynchronizesWithoutAnyMapProvider(@TempDir Path directory) {
        var server = MockBukkit.mock();
        try {
            server.addSimpleWorld("world");
            var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
            when(context.dataFolder()).thenReturn(directory.toFile());
            when(context.logger()).thenReturn(Logger.getLogger("world-catalog-test"));
            Map<String, Consumer<JsonObject>> frames = new HashMap<>();
            var sent = new ArrayList<JsonObject>();
            when(context.frames().on(anyString(), any())).thenAnswer(call -> {
                frames.put(call.getArgument(0), call.getArgument(1)); return (Registration) () -> {};
            });
            var mainThread = context.mainThread();
            doAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return null; }).when(mainThread).execute(any());
            doAnswer(call -> { sent.add(((JsonObject) call.getArgument(1)).deepCopy()); return null; }).when(context).send(eq("world.catalog"), any(JsonObject.class));
            var module = new WorldModule(); module.onLoad(context); module.onEnable();
            var entityEffects = org.mockito.ArgumentCaptor.forClass(com.apeyron.theatron.api.world.WorldEntityEffectsContract.class);
            verify(context.capabilities()).provide(eq(com.apeyron.theatron.api.world.WorldEntityEffectsContract.CAPABILITY), entityEffects.capture());
            // Confirmed damage reads Paper's damage events, so the provided runtime is also the registered listener.
            verify(context.listeners()).register((org.bukkit.event.Listener) entityEffects.getValue());
            var lightning = org.mockito.ArgumentCaptor.forClass(com.apeyron.theatron.api.world.WorldLightningContract.class);
            verify(context.capabilities()).provide(eq(com.apeyron.theatron.api.world.WorldLightningContract.CAPABILITY), lightning.capture());
            var strikes = org.mockito.ArgumentCaptor.forClass(com.apeyron.theatron.api.world.WorldEntityStrikesContract.class);
            verify(context.capabilities()).provide(eq(com.apeyron.theatron.api.world.WorldEntityStrikesContract.CAPABILITY), strikes.capture());
            var filtered = org.mockito.ArgumentCaptor.forClass(com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.class);
            verify(context.capabilities()).provide(eq(com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.CAPABILITY), filtered.capture());
            var targets = org.mockito.ArgumentCaptor.forClass(com.apeyron.theatron.api.world.WorldEntityTargetsContract.class);
            verify(context.capabilities()).provide(eq(com.apeyron.theatron.api.world.WorldEntityTargetsContract.CAPABILITY), targets.capture());
            assertSame(strikes.getValue(), targets.getValue(), "the strike and the read-only query share one selection");
            var actor = server.addPlayer();
            var bolt = new com.apeyron.theatron.api.world.WorldLightningContract.Strike(
                actor.getUniqueId(), 8, 1, 0, true, "theatron:combat.lightning");
            var selection = new com.apeyron.theatron.api.world.WorldEntityTargetsContract.Selection(
                actor.getUniqueId(), new com.apeyron.theatron.api.world.EntityTargetShape.Cone(8, 60), 1);
            var strike = new com.apeyron.theatron.api.world.WorldEntityStrikesContract.Strike(
                actor.getUniqueId(), new com.apeyron.theatron.api.world.EntityTargetShape.Cone(8, 60), 1, 1, "theatron:combat.cone");
            assertEquals(java.util.List.of(), targets.getValue().select(selection));
            var potion = new com.apeyron.theatron.api.world.WorldEntityEffectsContract.Potion(
                actor.getUniqueId(), actor.getUniqueId(), "minecraft:speed", 20, 0);
            var damage = new com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damage(
                actor.getUniqueId(), actor.getUniqueId(), 1, "theatron:world.damage-entity");
            assertEquals(com.apeyron.theatron.api.world.WorldEntityEffectsContract.Result.DISPATCHED,
                entityEffects.getValue().submit(potion).getCompletion().toCompletableFuture().join());
            assertNotNull(actor.getPotionEffect(org.bukkit.potion.PotionEffectType.SPEED));
            assertEquals(1, sent.size());
            assertEquals("world", sent.getFirst().getAsJsonArray("worlds").get(0).getAsJsonObject().get("worldKey").getAsString());
            frames.get("link.ready").accept(new JsonObject()); assertEquals(2, sent.size());
            module.onDisable(); frames.get("link.ready").accept(new JsonObject()); assertEquals(2, sent.size());
            assertThrows(IllegalStateException.class, () -> entityEffects.getValue().submit(potion));
            assertThrows(IllegalStateException.class, () -> entityEffects.getValue().damage(damage));
            assertThrows(IllegalStateException.class, () -> lightning.getValue().strike(bolt));
            assertThrows(IllegalStateException.class, () -> targets.getValue().select(selection));
            assertThrows(IllegalStateException.class, () -> strikes.getValue().strike(strike));
            assertThrows(IllegalStateException.class, () -> filtered.getValue().strike(
                new com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.Request(strike, java.util.Optional.empty())));
        } finally { MockBukkit.unmock(); }
    }
}
