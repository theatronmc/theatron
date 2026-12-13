package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemContainerContract;
import com.apeyron.theatron.api.content.ItemContainerContract.Result;
import com.apeyron.theatron.api.content.ItemContainerContract.Side;
import com.apeyron.theatron.api.content.ItemContainerContract.ContainerSlot;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.UUID;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Conditional transfer against one owned session: bounds, revision, refusal rule and all-or-nothing commit. */
final class ContentContainerSessionsTest {
    private static final Predicate<ItemStack> NO_BACKPACKS = stack -> false;

    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void aMoveAppliesWhollyAndLeavesTheSourceExact() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 10));
        long revision = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);

        assertEquals(Result.APPLIED, sessions.move(new ItemContainerContract.Request(
            viewer.getUniqueId(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 5), 4, revision)));

        assertEquals(6, container.getItem(0).getAmount(), "the source keeps exactly what was not moved");
        assertEquals(4, container.getItem(5).getAmount());
    }

    @Test
    void movingAWholeStackEmptiesItsSlotRatherThanLeavingAZeroStack() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 3));
        long revision = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);

        assertEquals(Result.APPLIED, sessions.move(new ItemContainerContract.Request(
            viewer.getUniqueId(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 3, revision)));
        assertNull(container.getItem(0));
        assertEquals(3, container.getItem(1).getAmount());
    }

    @Test
    void everyRefusalCommitsNothingAtAll() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 2));
        container.setItem(1, new ItemStack(Material.DIRT, 1));
        container.setItem(2, new ItemStack(Material.STONE, 63));
        long revision = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);
        UUID id = viewer.getUniqueId();

        assertEquals(Result.STALE, sessions.move(new ItemContainerContract.Request(
            id, new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 5), 1, revision - 1)));
        assertEquals(Result.INSUFFICIENT, sessions.move(new ItemContainerContract.Request(
            id, new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 5), 3, revision)));
        assertEquals(Result.SLOT_UNAVAILABLE, sessions.move(new ItemContainerContract.Request(
            id, new ContainerSlot(Side.CONTAINER, 9), new ContainerSlot(Side.CONTAINER, 5), 1, revision)));
        assertEquals(Result.SLOT_UNAVAILABLE, sessions.move(new ItemContainerContract.Request(
            id, new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 1, revision)),
            "a different item is not a merge target");
        assertEquals(Result.LIMIT, sessions.move(new ItemContainerContract.Request(
            id, new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 2), 2, revision)),
            "a merge that would overflow the stack limit is refused rather than truncated");
        assertEquals(Result.NO_SESSION, sessions.move(new ItemContainerContract.Request(
            UUID.randomUUID(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 5), 1, revision)));

        assertEquals(2, container.getItem(0).getAmount(), "no refusal moved anything");
        assertEquals(1, container.getItem(1).getAmount());
        assertEquals(63, container.getItem(2).getAmount());
        assertNull(container.getItem(5));
        assertEquals(revision, sessions.revision(id).getAsLong(), "and no refusal moved the revision on");
    }

    @Test
    void twoHoldersOfTheSameRevisionCannotBothCommit() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 10));
        long read = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);
        var first = new ItemContainerContract.Request(
            viewer.getUniqueId(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 4, read);
        var second = new ItemContainerContract.Request(
            viewer.getUniqueId(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 2), 4, read);

        assertEquals(Result.APPLIED, sessions.move(first));
        assertEquals(Result.STALE, sessions.move(second), "the applied move advanced the revision");
        assertNull(container.getItem(2), "so the second decision, made against the old view, changed nothing");
        assertEquals(6, container.getItem(0).getAmount());
    }

    @Test
    void aNativeChangeMakesATransferDecidedBeforeItStale() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 10));
        long read = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);

        sessions.changed(viewer.getUniqueId());

        assertEquals(Result.STALE, sessions.move(new ItemContainerContract.Request(
            viewer.getUniqueId(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 1, read)));
        assertNull(container.getItem(1));
        assertEquals(Result.APPLIED, sessions.move(new ItemContainerContract.Request(
            viewer.getUniqueId(), new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 1,
            sessions.revision(viewer.getUniqueId()).getAsLong())), "a decision against the current view applies");
    }

    @Test
    void nothingTransfersUntilTheViewHasActuallyOpened() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 10));
        ContentContainerSessions.Session session = session(viewer.getUniqueId(), container, NO_BACKPACKS);
        assertTrue(sessions.open(session));

        assertTrue(sessions.revision(viewer.getUniqueId()).isEmpty(), "a reservation has no revision to present");
        for (long guess = 0; guess < 4; guess++) {
            assertEquals(Result.NO_SESSION, sessions.move(new ItemContainerContract.Request(viewer.getUniqueId(),
                new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 1, guess)),
                "an open abandoned before its view is forgotten unsaved, so nothing may enter it first");
        }

        sessions.opened(session);
        assertEquals(Result.APPLIED, sessions.move(new ItemContainerContract.Request(viewer.getUniqueId(),
            new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 1,
            sessions.revision(viewer.getUniqueId()).getAsLong())));
    }

    @Test
    void aRevisionReadInOneSessionNeverMatchesALaterOne() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        container.setItem(0, new ItemStack(Material.STONE, 10));
        long earlier = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);
        sessions.forget(viewer.getUniqueId());

        long later = openView(sessions, viewer.getUniqueId(), container, NO_BACKPACKS);

        assertTrue(later > earlier);
        assertEquals(Result.STALE, sessions.move(new ItemContainerContract.Request(viewer.getUniqueId(),
            new ContainerSlot(Side.CONTAINER, 0), new ContainerSlot(Side.CONTAINER, 1), 1, earlier)));
    }

    @Test
    void aTransferCanNeitherNestABackpackNorMoveTheLockedStack() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var viewer = MockBukkit.getMock().addPlayer();
        Inventory container = Bukkit.createInventory(null, 27);
        // The same recognition the listener hands a real session: here, anything that is a chest.
        Predicate<ItemStack> backpacks = stack -> stack.getType() == Material.CHEST;
        viewer.getInventory().setItem(3, new ItemStack(Material.CHEST));
        viewer.getInventory().setItem(5, new ItemStack(Material.STONE, 4));
        long revision = openView(sessions, viewer.getUniqueId(), container, backpacks);

        assertEquals(Result.SLOT_UNAVAILABLE, sessions.move(new ItemContainerContract.Request(viewer.getUniqueId(),
            new ContainerSlot(Side.PLAYER, 3), new ContainerSlot(Side.CONTAINER, 0), 1, revision)),
            "a backpack never enters a container");
        assertEquals(Result.SLOT_UNAVAILABLE, sessions.move(new ItemContainerContract.Request(viewer.getUniqueId(),
            new ContainerSlot(Side.PLAYER, 3), new ContainerSlot(Side.PLAYER, 4), 1, revision)),
            "and the open session's own stack stays where it opened");
        assertEquals(Material.CHEST, viewer.getInventory().getItem(3).getType());
        assertNull(container.getItem(0));
        assertNull(viewer.getInventory().getItem(4));

        assertEquals(Result.APPLIED, sessions.move(new ItemContainerContract.Request(viewer.getUniqueId(),
            new ContainerSlot(Side.PLAYER, 5), new ContainerSlot(Side.CONTAINER, 0), 4, revision)),
            "an ordinary stack still moves in");
    }

    @Test
    void twoViewersCannotBothHoldTheSameContainer() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var first = MockBukkit.getMock().addPlayer();
        var second = MockBukkit.getMock().addPlayer();
        ContentContainerSessions.Owner backpack = ContentContainerSessions.Owner.backpack(UUID.randomUUID());
        Inventory container = Bukkit.createInventory(null, 27);

        assertTrue(sessions.open(new ContentContainerSessions.Session(
            backpack, "theatron:satchel", container, first.getUniqueId(), 0, -1, NO_BACKPACKS)));
        assertFalse(sessions.open(new ContentContainerSessions.Session(
            backpack, "theatron:satchel", container, second.getUniqueId(), 0, -1, NO_BACKPACKS)),
            "there are no shared viewers");
        assertNull(sessions.of(second.getUniqueId()));
        assertEquals(first.getUniqueId(), sessions.holder(backpack));

        sessions.forget(first.getUniqueId());
        assertTrue(sessions.open(new ContentContainerSessions.Session(
            backpack, "theatron:satchel", container, second.getUniqueId(), 0, -1, NO_BACKPACKS)),
            "and the container is available again once the first viewer leaves");
    }

    @Test
    void aContainerIdIsOneContainerWhicheverOwnerPresentsItAndEachOwnerSeesOnlyItsOwnSessions() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        var first = MockBukkit.getMock().addPlayer();
        var second = MockBukkit.getMock().addPlayer();
        UUID id = UUID.randomUUID();
        Inventory container = Bukkit.createInventory(null, 27);
        ContentContainerSessions.Session furniture = new ContentContainerSessions.Session(
            ContentContainerSessions.Owner.furniture(id), "theatron:chest", container, first.getUniqueId(), 0, -1, NO_BACKPACKS);

        assertTrue(sessions.open(furniture));
        assertFalse(sessions.open(new ContentContainerSessions.Session(ContentContainerSessions.Owner.backpack(id), "theatron:satchel",
            container, second.getUniqueId(), 0, -1, NO_BACKPACKS)), "one store key is one container, whatever claims it");
        assertEquals(furniture, sessions.of(first.getUniqueId(), ContentContainerSessions.Kind.FURNITURE));
        assertNull(sessions.of(first.getUniqueId(), ContentContainerSessions.Kind.BACKPACK), "a backpack listener never sees it");

        // One session per viewer: another container is refused until its owner closed this one, never silently replaced.
        ContentContainerSessions.Owner pack = ContentContainerSessions.Owner.backpack(UUID.randomUUID());
        assertFalse(sessions.open(new ContentContainerSessions.Session(pack, "theatron:satchel", Bukkit.createInventory(null, 9),
            first.getUniqueId(), 0, -1, NO_BACKPACKS)));
        assertEquals(furniture, sessions.of(first.getUniqueId()));
        assertEquals(first.getUniqueId(), sessions.holder(ContentContainerSessions.Owner.furniture(id)));
        assertNull(sessions.holder(pack));
        sessions.forget(first.getUniqueId());
        assertTrue(sessions.open(new ContentContainerSessions.Session(pack, "theatron:satchel", Bukkit.createInventory(null, 9),
            first.getUniqueId(), 0, -1, NO_BACKPACKS)));
    }

    @Test
    void aRequestIsBoundedBeforeItEverReachesASession() {
        UUID player = UUID.randomUUID();
        ContainerSlot from = new ContainerSlot(Side.CONTAINER, 0);
        assertThrows(IllegalArgumentException.class, () -> new ContainerSlot(Side.CONTAINER, 54));
        assertThrows(IllegalArgumentException.class, () -> new ContainerSlot(Side.CONTAINER, -1));
        assertThrows(IllegalArgumentException.class,
            () -> new ItemContainerContract.Request(player, from, from, 1, 0));
        assertThrows(IllegalArgumentException.class, () -> new ItemContainerContract.Request(
            player, from, new ContainerSlot(Side.PLAYER, 1), 0, 0));
        assertThrows(IllegalArgumentException.class, () -> new ItemContainerContract.Request(
            player, from, new ContainerSlot(Side.PLAYER, 1), 65, 0));
        assertThrows(IllegalArgumentException.class, () -> new ItemContainerContract.Request(
            player, from, new ContainerSlot(Side.PLAYER, 1), 1, -1));
    }

    private static ContentContainerSessions.Session session(UUID viewer, Inventory container,
                                                            Predicate<ItemStack> backpacks) {
        return new ContentContainerSessions.Session(
            ContentContainerSessions.Owner.backpack(UUID.randomUUID()), "theatron:satchel", container, viewer, 0, -1, backpacks);
    }

    /** Reserves and opens a view the way the listener does, returning the revision a transfer presents. */
    private static long openView(ContentContainerSessions sessions, UUID viewer, Inventory container,
                                 Predicate<ItemStack> backpacks) {
        ContentContainerSessions.Session session = session(viewer, container, backpacks);
        assertTrue(sessions.open(session));
        sessions.opened(session);
        return sessions.revision(viewer).getAsLong();
    }
}
