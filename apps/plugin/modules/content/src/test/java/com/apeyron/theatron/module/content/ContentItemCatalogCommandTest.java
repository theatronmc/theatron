package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ContentProvider;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryType;
import org.bukkit.inventory.ItemStack;
import org.bukkit.permissions.PermissionAttachment;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.logging.Handler;
import java.util.logging.Level;
import java.util.logging.LogRecord;
import java.util.logging.Logger;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class ContentItemCatalogCommandTest {
    private static final String ITEM = "theatron:token";
    private static final String BROKEN = "theatron:broken";
    private static final NamespacedKey CONTENT_KEY = NamespacedKey.fromString("theatron:content_key");

    private ServerMock server;
    private Plugin plugin;
    private Set<String> keys;
    private List<ContentGrantResult> audit;
    private CommandDispatcher<CommandSourceStack> commands;
    private List<LogRecord> warnings;

    @BeforeEach
    void setUp() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronItemsCatalogue");
        keys = new HashSet<>(Set.of(ITEM));
        audit = new ArrayList<>();
        ContentProvider provider = provider();
        commands = new CommandDispatcher<>();
        warnings = new ArrayList<>();
        Logger logger = Logger.getAnonymousLogger();
        logger.setUseParentHandlers(false);
        logger.addHandler(new Handler() {
            @Override public void publish(LogRecord record) { warnings.add(record); }
            @Override public void flush() {}
            @Override public void close() {}
        });
        new ContentItemCatalogCommand(() -> provider, logger).commands().forEach(commands::register);
        server.getPluginManager().registerEvents(new ContentItemCatalogListener(
            new ContentGrantService(() -> provider, audit::add), immediate()), plugin);
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void onlyPermittedPlayersOpenTheCatalogue() throws Exception {
        PlayerMock stranger = server.addPlayer("Stranger");
        assertThrows(CommandSyntaxException.class, () -> commands.execute("inventory", source(stranger)));
        assertThrows(CommandSyntaxException.class, () -> commands.execute("inv", source(stranger)));
        assertNull(catalogue(stranger));

        PlayerMock operator = server.addPlayer("Operator");
        operator.setOp(true);
        assertEquals(1, commands.execute("inventory", source(operator)));
        assertNotNull(catalogue(operator));

        // A LuckPerms grant reaches Bukkit as a plain permission on a non-OP.
        PlayerMock granted = server.addPlayer("Granted");
        granted.addAttachment(plugin, ContentItemCatalogCommand.PERMISSION, true);
        assertEquals(1, commands.execute("inv", source(granted)));
        assertNotNull(catalogue(granted));
    }

    @Test
    void consoleIsRefusedAndAnEmptyDeploymentOpensNothing() throws Exception {
        var console = server.getConsoleSender();
        assertEquals(1, commands.execute("inventory", source(console)));
        assertContains(console.nextComponentMessage(), "Only a player");

        keys.clear();
        PlayerMock operator = operator();
        assertEquals(1, commands.execute("inventory", source(operator)));
        assertNull(catalogue(operator));
        assertContains(operator.nextComponentMessage(), "No custom items are active");
    }

    @Test
    void pagesThroughSortedKeysInPlace() throws Exception {
        keys.clear();
        IntStream.range(0, 46).forEach(index -> keys.add("theatron:item_%02d".formatted(index)));
        PlayerMock operator = operator();
        commands.execute("inventory", source(operator));
        ContentItemCatalogView view = catalogue(operator);
        var top = view.getInventory();

        assertEquals("theatron:item_00", key(top.getItem(0)));
        assertEquals("theatron:item_44", key(top.getItem(44)));
        assertNull(top.getItem(ContentItemCatalogView.PREVIOUS));
        assertEquals(Material.ARROW, top.getItem(ContentItemCatalogView.NEXT).getType());
        assertEquals(Material.BARRIER, top.getItem(ContentItemCatalogView.CLOSE).getType());

        click(operator, ContentItemCatalogView.NEXT, ClickType.LEFT);
        assertTrue(catalogue(operator) == view, "paging keeps the same view open");
        assertEquals("theatron:item_45", key(top.getItem(0)));
        assertNull(top.getItem(1));
        assertEquals(Material.ARROW, top.getItem(ContentItemCatalogView.PREVIOUS).getType());
        assertNull(top.getItem(ContentItemCatalogView.NEXT));
        assertContains(top.getItem(ContentItemCatalogView.CLOSE).lore().getFirst(), "Page 2 of 2");

        click(operator, ContentItemCatalogView.PREVIOUS, ClickType.LEFT);
        assertEquals("theatron:item_00", key(top.getItem(0)));
        assertTrue(audit.isEmpty(), "navigation grants nothing");

        click(operator, ContentItemCatalogView.CLOSE, ClickType.LEFT);
        assertNull(catalogue(operator));
    }

    @Test
    void leftAndRightClickGrantOneFreshUnitThroughTheAuditedPath() throws Exception {
        PlayerMock operator = operator();
        commands.execute("inventory", source(operator));

        assertTrue(click(operator, 0, ClickType.LEFT).isCancelled());
        assertEquals(1, count(operator));
        assertTrue(click(operator, 0, ClickType.RIGHT).isCancelled());
        assertEquals(2, count(operator));
        assertEquals(2, audit.size());
        ContentGrantResult result = audit.getFirst();
        assertEquals(ContentGrantResult.Outcome.SUCCESS, result.outcome());
        assertEquals(operator.getName(), result.sender());
        assertEquals(operator.getUniqueId(), result.targetId());
        assertEquals(ITEM, result.resourceKey());
        assertEquals(1, result.insertedAmount());
        assertContains(operator.nextActionBar(), "Received " + ITEM);
        assertEquals(ITEM, key(catalogue(operator).getInventory().getItem(0)), "the icon stays in the view");

        // An empty slot of the page grants nothing.
        click(operator, 1, ClickType.LEFT);
        assertEquals(2, audit.size());
    }

    @Test
    void aFullInventoryDropsTheUnitAtThePlayersFeet() throws Exception {
        PlayerMock operator = operator();
        for (int slot = 0; slot < operator.getInventory().getSize(); slot++) {
            operator.getInventory().setItem(slot, new ItemStack(Material.STONE, 64));
        }
        commands.execute("inventory", source(operator));
        click(operator, 0, ClickType.LEFT);

        assertEquals(1, audit.getFirst().droppedAmount());
        assertEquals(1, operator.getWorld().getEntitiesByClass(Item.class).stream()
            .filter(item -> ITEM.equals(key(item.getItemStack()))).mapToInt(item -> item.getItemStack().getAmount()).sum());
        assertContains(operator.nextActionBar(), "dropped at your feet");
    }

    @Test
    void nothingCanBeMovedInOrOutByAnyGesture() throws Exception {
        PlayerMock operator = operator();
        operator.getInventory().setItem(0, new ItemStack(Material.DIAMOND, 3));
        commands.execute("inventory", source(operator));
        var top = catalogue(operator).getInventory();
        ItemStack[] before = top.getContents().clone();
        int bottom = ContentItemCatalogView.SIZE + 27; // the player's hotbar slot 0 as a raw view slot

        List<InventoryClickEvent> gestures = List.of(
            click(operator, 0, ClickType.SHIFT_LEFT),
            click(operator, 0, ClickType.MIDDLE),
            click(operator, 0, ClickType.DOUBLE_CLICK),
            click(operator, 0, ClickType.SWAP_OFFHAND),
            call(new InventoryClickEvent(operator.getOpenInventory(), InventoryType.SlotType.CONTAINER, 0,
                ClickType.NUMBER_KEY, InventoryAction.HOTBAR_SWAP, 0)),
            click(operator, bottom, ClickType.LEFT),
            click(operator, bottom, ClickType.SHIFT_LEFT));
        gestures.forEach(event -> assertTrue(event.isCancelled(), event.getClick() + " at " + event.getRawSlot()));

        InventoryDragEvent drag = call(new InventoryDragEvent(operator.getOpenInventory(), null,
            new ItemStack(Material.DIAMOND), false, Map.of(3, new ItemStack(Material.DIAMOND))));
        assertTrue(drag.isCancelled());
        InventoryDragEvent bottomDrag = call(new InventoryDragEvent(operator.getOpenInventory(), null,
            new ItemStack(Material.DIAMOND), false, Map.of(bottom + 1, new ItemStack(Material.DIAMOND))));
        assertTrue(bottomDrag.isCancelled());

        assertTrue(audit.isEmpty(), "only a plain left or right click grants");
        assertTrue(Arrays.equals(before, top.getContents()));
        assertEquals(3, operator.getInventory().getItem(0).getAmount());
    }

    @Test
    void aRetiredKeyOrARevokedPermissionGrantsNothing() throws Exception {
        PlayerMock operator = operator();
        commands.execute("inventory", source(operator));
        keys.clear();
        click(operator, 0, ClickType.LEFT);
        assertEquals(ContentGrantResult.Outcome.UNKNOWN_OR_INACTIVE, audit.getFirst().outcome());
        assertEquals(0, count(operator));
        assertContains(operator.nextComponentMessage(), "Unknown or inactive custom item");

        keys.add(ITEM);
        PlayerMock granted = server.addPlayer("Granted");
        PermissionAttachment grant = granted.addAttachment(plugin, ContentItemCatalogCommand.PERMISSION, true);
        commands.execute("inventory", source(granted));
        grant.remove();
        click(granted, 0, ClickType.LEFT);
        assertEquals(1, audit.size(), "a revoked click never reaches the grant");
        assertEquals(0, count(granted));
        assertContains(granted.nextComponentMessage(), "no longer have access");
        assertNull(catalogue(granted));
    }

    @Test
    void closeAllClosesOnlyCatalogueViews() throws Exception {
        PlayerMock viewer = operator();
        commands.execute("inventory", source(viewer));
        PlayerMock other = server.addPlayer("Other");
        other.openInventory(server.createInventory(null, 9));

        ContentItemCatalogListener.closeAll();

        assertNull(catalogue(viewer));
        assertEquals(9, other.getOpenInventory().getTopInventory().getSize());
    }

    @Test
    void anUnbuildableItemIsLoggedAndLeavesTheRestOfThePageUsable() throws Exception {
        keys.add(BROKEN);
        PlayerMock operator = operator();
        commands.execute("inventory", source(operator));
        var top = catalogue(operator).getInventory();

        assertNull(top.getItem(0), BROKEN + " sorts first and renders as nothing");
        assertEquals(ITEM, key(top.getItem(1)));
        assertEquals(1, warnings.size());
        assertEquals(Level.WARNING, warnings.getFirst().getLevel());
        assertTrue(warnings.getFirst().getMessage().contains(BROKEN));

        click(operator, 1, ClickType.LEFT);
        assertEquals(1, count(operator));
    }

    private PlayerMock operator() {
        PlayerMock operator = server.addPlayer("Operator");
        operator.setOp(true);
        return operator;
    }

    private InventoryClickEvent click(PlayerMock player, int rawSlot, ClickType click) {
        InventoryType.SlotType type = rawSlot < ContentItemCatalogView.SIZE
            ? InventoryType.SlotType.CONTAINER : InventoryType.SlotType.QUICKBAR;
        return call(new InventoryClickEvent(player.getOpenInventory(), type, rawSlot, click, InventoryAction.PICKUP_ALL));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static ContentItemCatalogView catalogue(Player player) {
        var top = player.getOpenInventory().getTopInventory();
        return top != null && top.getHolder() instanceof ContentItemCatalogView view ? view : null;
    }

    private static CommandSourceStack source(org.bukkit.command.CommandSender sender) {
        CommandSourceStack source = mock(CommandSourceStack.class);
        when(source.getSender()).thenReturn(sender);
        return source;
    }

    private ContentProvider provider() {
        return new ContentProvider() {
            @Override public Set<String> itemKeys() { return Set.copyOf(keys); }
            @Override public ItemStack createItem(String key, int amount) {
                if (BROKEN.equals(key)) throw new IllegalStateException("unbuildable");
                ItemStack item = new ItemStack(Material.PAPER, amount);
                item.editMeta(meta -> meta.getPersistentDataContainer().set(CONTENT_KEY, PersistentDataType.STRING, key));
                return item;
            }
            @Override public String itemKey(ItemStack stack) { return key(stack); }
            @Override public String activeDeploymentId() { return "acq_catalogue"; }
        };
    }

    /** The test runs deferred main-thread work at once; the view close is otherwise next tick. */
    private static MainThread immediate() {
        return new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delayTicks, Runnable task) { task.run(); return () -> {}; }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
        };
    }

    private static String key(ItemStack stack) {
        if (stack == null || !stack.hasItemMeta()) return null;
        return stack.getItemMeta().getPersistentDataContainer().get(CONTENT_KEY, PersistentDataType.STRING);
    }

    private static int count(Player player) {
        return Arrays.stream(player.getInventory().getStorageContents())
            .filter(stack -> ITEM.equals(key(stack))).mapToInt(ItemStack::getAmount).sum();
    }

    private static void assertContains(Component message, String expected) {
        assertNotNull(message, "expected a message containing " + expected);
        String plain = PlainTextComponentSerializer.plainText().serialize(message);
        assertTrue(plain.contains(expected), plain);
    }
}
