package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.Registration;
import org.bukkit.Material;
import org.bukkit.event.Listener;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class BukkitContentMechanicPlatformTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void genericHandlerIsNoLongerAvailable() throws Exception {
        List<Listener> registered = new ArrayList<>();
        CloseFlag listenerRegistration = new CloseFlag();
        ListenerRegistry listeners = listener -> {
            registered.add(listener);
            return listenerRegistration;
        };
        BukkitContentMechanicPlatform platform = new BukkitContentMechanicPlatform(listeners, items(), new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        var plan = ContentRuntimeFixture.plan();
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
            () -> platform.prepare("theatron:generic", plan));
        assertTrue(registered.isEmpty());
    }

    @Test
    void smeltingRegistersItsListenerAndReleasesItOnClose() throws Exception {
        List<Listener> registered = new ArrayList<>();
        CloseFlag registration = new CloseFlag();
        BukkitContentMechanicPlatform platform = new BukkitContentMechanicPlatform(listener -> {
                registered.add(listener);
                return registration;
            },
            items(), new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(),
            StatefulContentFixture.IMMEDIATE);
        var handler = platform.prepare(ContentMechanicRegistry.SMELTING, StatefulContentFixture.plan(
            new ContentPlan.SmeltingCapability(ContentMechanicRegistry.SMELTING)));

        handler.apply();
        handler.close();

        assertEquals(1, registered.size());
        assertInstanceOf(BukkitSmeltingListener.class, registered.get(0));
        assertTrue(registration.closed);
    }

    @Test
    void statefulHandlersRegisterAndCloseOnlyTheirFocusedListeners() throws Exception {
        List<Listener> registered = new ArrayList<>();
        List<CloseFlag> registrations = new ArrayList<>();
        BukkitContentMechanicPlatform platform = new BukkitContentMechanicPlatform(listener -> {
                registered.add(listener);
                CloseFlag registration = new CloseFlag();
                registrations.add(registration);
                return registration;
            },
            items(),
            new StatefulContentFixture.MemoryBackpackStore(),
            new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        List<ContentMechanicRegistry.PreparedMechanicHandler> handlers = List.of(
            platform.prepare(ContentMechanicRegistry.BACKPACK, StatefulContentFixture.plan(
                new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 3))));

        for (ContentMechanicRegistry.PreparedMechanicHandler handler : handlers) handler.apply();
        for (int index = handlers.size() - 1; index >= 0; index--) handlers.get(index).close();

        assertEquals(1, registered.size());
        assertInstanceOf(BukkitBackpackMechanicListener.class, registered.get(0));
        assertTrue(registrations.stream().allMatch(registration -> registration.closed));
        // Neither retired display form (the placeable, version 1 furniture) has a deployment handler left to prepare.
        for (String retired : List.of("theatron:placeable", ContentMechanicRegistry.FURNITURE)) {
            assertEquals("unknown Bukkit mechanic handler: " + retired, org.junit.jupiter.api.Assertions.assertThrows(
                IllegalArgumentException.class, () -> platform.prepare(retired, ContentRuntimeFixture.plan())).getMessage());
        }
    }

    private static ContentItemFactory items() {
        return new ContentItemFactory() {
            @Override public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
                return new ItemStack(Material.PAPER, amount);
            }
            @Override public String itemKey(ItemStack stack) { return null; }
        };
    }

    private static final class CloseFlag implements Registration {
        private boolean closed;
        @Override public void close() { closed = true; }
    }
}
